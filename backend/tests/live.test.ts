import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { startLiveApp } from "./liveApp";

let live: Awaited<ReturnType<typeof startLiveApp>>;
const call = (path: string, email: string, method = "GET", body?: unknown) =>
  // Las cabeceras antiguas intentan suplantar al coordinador: deben ignorarse
  live.call(path, email, method, body, { "x-user-email": "coord@x.co", "x-user-role": "COORDINADOR_BIM" });

before(async () => {
  live = await startLiveApp({ p1: ["lector@x.co"] });
  await live.db.exec(`
    INSERT INTO company_licenses (id, company_name, contact_email, plan_code, max_projects, starts_at, expires_at, status) VALUES
      ('00000000-0000-0000-0000-000000000001', 'Activa', 'a@a.co', 'EMPRESA', 5, NOW() - INTERVAL '2 day', NOW() + INTERVAL '1 year', 'ACTIVA'),
      ('00000000-0000-0000-0000-000000000002', 'Vencida', 'a@a.co', 'PROYECTO', 1, NOW() - INTERVAL '2 day', NOW() - INTERVAL '1 day', 'ACTIVA'),
      ('00000000-0000-0000-0000-000000000003', 'Suspendida', 'a@a.co', 'PROYECTO', 1, NOW() - INTERVAL '2 day', NOW() + INTERVAL '1 year', 'SUSPENDIDA');
    INSERT INTO authorized_projects (trimble_project_id, project_name, license_id, is_active, authorized_by) VALUES
      ('p1', 'Uno', '00000000-0000-0000-0000-000000000001', TRUE, 's'),
      ('apagado', 'Apagado', '00000000-0000-0000-0000-000000000001', FALSE, 's'),
      ('vencido', 'Vencido', '00000000-0000-0000-0000-000000000002', TRUE, 's'),
      ('suspendido', 'Suspendido', '00000000-0000-0000-0000-000000000003', TRUE, 's');
    INSERT INTO project_disciplines (trimble_project_id, code, name, is_critical) VALUES
      ('p1', 'GEOTECNIA', 'Geotecnia', TRUE), ('p1', 'GAS', 'Gas', FALSE), ('vencido', 'GAS', 'Gas', FALSE);
    INSERT INTO checklist_items (id, trimble_project_id, discipline, title, source_type, status, validation_scope) VALUES
      ('10000000-0000-0000-0000-000000000001', 'p1', 'GEOTECNIA', 'Suelos', 'MANUAL', 'PENDIENTE', 'DISENO_PDF'),
      ('10000000-0000-0000-0000-000000000002', 'p1', 'GAS', 'Red', 'MANUAL', 'CUMPLE', 'MODELO_BIM'),
      ('10000000-0000-0000-0000-000000000003', 'vencido', 'GAS', 'Red', 'MANUAL', 'PENDIENTE', NULL);
    INSERT INTO milestones (id, trimble_project_id, name, sort_order, status, gate_min_percent, due_date) VALUES
      ('20000000-0000-0000-0000-000000000001', 'p1', 'Básico', 1, 'EN_CURSO', 90, '2027-01-15');
    INSERT INTO project_user_roles (trimble_project_id, user_email, role_code, allowed_disciplines, assigned_by) VALUES
      ('p1', 'coord@x.co', 'COORDINADOR_BIM', '{}', 's'), ('p1', 'geo@x.co', 'DISENADOR', '{GEOTECNIA}', 's');
  `);
});
after(() => live.stop());

const GEO = "/checklist/10000000-0000-0000-0000-000000000001";
const GAS = "/checklist/10000000-0000-0000-0000-000000000002";
const APPROVE = "/milestones/20000000-0000-0000-0000-000000000001/approve";

test("403 LICENSE_INACTIVE en proyecto sin licencia, apagado, vencido o suspendido", async () => {
  for (const [project, reason] of [
    ["ajeno", "PROJECT_NOT_AUTHORIZED"], ["apagado", "PROJECT_NOT_AUTHORIZED"],
    ["vencido", "LICENSE_EXPIRED"], ["suspendido", "LICENSE_NOT_ACTIVE"],
  ]) {
    for (const path of ["dashboard", "compare-versions", "admin"]) {
      const res = await call(`/${path}/${project}`, "coord@x.co");
      assert.deepEqual([res.status, res.body.error.code, res.body.error.details.reason], [403, "LICENSE_INACTIVE", reason]);
    }
  }
  const item = await call("/checklist/10000000-0000-0000-0000-000000000003", "coord@x.co", "PATCH", { status: "CUMPLE" });
  assert.equal(item.body.error.code, "LICENSE_INACTIVE");
});

test("el rol sale de la base de datos, no de la cabecera, y respeta las disciplinas", async () => {
  assert.equal((await call(GEO, "nadie@x.co", "PATCH", { status: "CUMPLE" })).status, 403);
  assert.equal((await call(GAS, "geo@x.co", "PATCH", { status: "PENDIENTE" })).status, 403);
  assert.equal((await call(APPROVE, "geo@x.co", "POST")).body.error.code, "FORBIDDEN");
  assert.equal((await call("/dashboard/p1", "geo@x.co")).body.role, "DISENADOR");
  assert.equal((await call("/dashboard/p1", "lector@x.co")).body.role, "LECTOR_GERENCIA");
});

test("el hito se bloquea con 409 y se aprueba cuando la crítica cumple", async () => {
  const blocked = await call(APPROVE, "coord@x.co", "POST");
  assert.deepEqual([blocked.status, blocked.body.error.code], [409, "GATE_BLOCKED"]);
  assert.equal(blocked.body.error.details.criticalDisciplines[0].code, "GEOTECNIA");

  assert.equal((await call(GEO, "GEO@x.co", "PATCH", { status: "CUMPLE" })).status, 200);
  const ok = await call(APPROVE, "coord@x.co", "POST");
  assert.equal(ok.status, 200);
  assert.deepEqual([ok.body.approved.status, ok.body.approved.dueDate], ["COMPLETADO", "2027-01-15"]);
  const audit = await live.db.query<any>("SELECT user_email, action FROM audit_logs");
  assert.deepEqual(audit.rows, [{ user_email: "coord@x.co", action: "APROBAR_HITO" }]);
});

test("un diseñador se asigna con disciplinas que existan en el proyecto", async () => {
  const assign = (allowed_disciplines: string[]) =>
    call("/admin/p1/roles", "coord@x.co", "POST", { user_email: "Gas@x.co", role_code: "DISENADOR", allowed_disciplines });
  assert.equal((await assign([])).status, 400);
  assert.equal((await assign(["NO_EXISTE"])).status, 400);
  assert.deepEqual((await assign(["GAS"])).body.saved.allowed_disciplines, ["GAS"]);
  assert.equal((await call(GAS, "gas@x.co", "PATCH", { status: "CUMPLE" })).status, 200);
});

test("un identificador mal escrito responde 400", async () => {
  assert.equal((await call("/checklist/no-uuid", "coord@x.co", "PATCH", { status: "CUMPLE" })).status, 400);
});

test("sin token, con token falso o sin pertenecer al proyecto no se entra", async () => {
  const spoof = { "x-user-email": "coord@x.co", "x-user-role": "COORDINADOR_BIM" };
  assert.equal((await live.call("/dashboard/p1", null, "GET", undefined, spoof)).body.error.code, "UNAUTHENTICATED");
  const bad = await live.call("/dashboard/p1", null, "GET", undefined, { ...spoof, Authorization: "Bearer falso" });
  assert.equal(bad.status, 401);
  for (const path of ["/dashboard/p1", "/compare-versions/p1", "/admin/p1", "/reports/p1/pdf"]) {
    assert.equal((await call(path, "extrano@x.co")).body.error?.code, "FORBIDDEN", path);
  }
});
