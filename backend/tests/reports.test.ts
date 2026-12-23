import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import ExcelJS from "exceljs";
import { Snapshot } from "../src/types/report";
import { startLiveApp } from "./liveApp";

const COORD = "coord@x.co";
const EST = "est@x.co";
const LECTOR = "lector@x.co";
const ITEM = "10000000-0000-0000-0000-000000000001";

let live: Awaited<ReturnType<typeof startLiveApp>>;

before(async () => {
  live = await startLiveApp({ p1: [COORD, EST, LECTOR], p2: [COORD] });
  await live.db.exec(`
    INSERT INTO company_licenses (id, company_name, contact_email, plan_code, max_projects, expires_at)
      VALUES ('00000000-0000-0000-0000-0000000000aa', 'X', 'x@x.co', 'EMPRESA', 5, NOW() + INTERVAL '1 year');
    INSERT INTO authorized_projects (trimble_project_id, project_name, license_id, authorized_by)
      VALUES ('p1', 'Laboratorio', '00000000-0000-0000-0000-0000000000aa', 'x'), ('p2', 'Otro', '00000000-0000-0000-0000-0000000000aa', 'x');
    INSERT INTO project_disciplines (trimble_project_id, code, name, is_critical)
      VALUES ('p1', 'EST', 'Estructura', TRUE), ('p1', 'GAS', 'Gas', FALSE);
    INSERT INTO project_user_roles (trimble_project_id, user_email, role_code, allowed_disciplines, assigned_by)
      VALUES ('p1', '${COORD}', 'COORDINADOR_BIM', '{}', 'x'), ('p2', '${COORD}', 'COORDINADOR_BIM', '{}', 'x'),
             ('p1', '${EST}', 'DISENADOR', '{EST}', 'x');
    INSERT INTO checklist_items (id, trimble_project_id, discipline, title, description, source_type, status, validation_scope)
      VALUES ('${ITEM}', 'p1', 'EST', 'Memorias', NULL, 'MANUAL', 'CUMPLE', 'DISENO_PDF'),
             ('10000000-0000-0000-0000-000000000002', 'p1', 'EST', 'Modelo', 'x', 'MANUAL', 'PENDIENTE', 'MODELO_BIM');
    INSERT INTO milestones (trimble_project_id, name, sort_order, status, gate_min_percent, due_date)
      VALUES ('p1', 'Anteproyecto', 1, 'COMPLETADO', 90, '2026-01-01'), ('p1', 'Básico', 2, 'EN_CURSO', 90, '2099-01-15');
  `);
});
after(() => live.stop());

const save = (body: unknown = {}, email = COORD) => live.call("/report-snapshots/p1", email, "POST", body);
const list = async () => (await live.call("/report-snapshots/p1", LECTOR)).body;
const workbook = async (path: string) => {
  const res = await live.download(path, LECTOR);
  assert.equal(res.status, 200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(res.bytes as any);
  return wb;
};

test("solo el coordinador guarda cortes, uno por día, y nada se pisa sin confirmar", async () => {
  assert.equal((await save({}, EST)).status, 403);
  assert.equal((await save({}, LECTOR)).status, 403);
  assert.equal((await save({ label: "x".repeat(121) })).status, 400);
  assert.equal((await live.call("/report-snapshots/p1/compare", LECTOR)).body.error.code, "NOT_ENOUGH_SNAPSHOTS");

  const first = await save({ label: "Corte inicial" });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const { snapshot } = first.body;
  assert.deepEqual(
    [snapshot.label, snapshot.globalPercent, snapshot.designPercent, snapshot.modelPercent, snapshot.gapPercent],
    ["Corte inicial", 50, 100, 0, 100]
  );
  assert.deepEqual(snapshot.goal, { name: "Básico", date: "2099-01-15", minPercent: 90 });
  // Gas no tiene ítems: queda vacío, no en 0 %
  assert.equal(snapshot.disciplines.find((d: any) => d.code === "GAS").percent, null);

  assert.equal((await save()).body.error.code, "SNAPSHOT_EXISTS");
  assert.equal((await list()).snapshots[0].label, "Corte inicial");
  const replaced = await save({ replace: true });
  assert.equal(replaced.status, 201);
  const after = await list();
  assert.equal(after.snapshots.length, 1);
  assert.match(after.snapshots[0].label, /^Informe \d\d-\d\d-\d{4}$/);
  assert.equal((await live.call("/report-snapshots/p2", COORD)).body.snapshots.length, 0);
});

test("el corte conserva su informe aunque el checklist cambie después", async () => {
  const id = (await list()).snapshots[0].id;
  await live.db.query("UPDATE checklist_items SET status = 'PENDIENTE' WHERE id = $1", [ITEM]);
  const percentIn = async (path: string) => {
    const sheet = (await workbook(path)).getWorksheet("Disciplinas")!;
    return sheet.getRow(2).getCell(4).value;
  };
  assert.equal(await percentIn("/reports/p1/excel"), 0);
  assert.equal(await percentIn(`/reports/p1/excel?snapshotId=${id}`), 50);
  assert.equal((await live.download(`/reports/p2/excel?snapshotId=${id}`, COORD)).status, 404);
  assert.equal((await live.download("/reports/p1/pdf?snapshotId=no-es-un-id", LECTOR)).status, 404);
});

test("las secciones elegidas son las que salen", async () => {
  const names = async (query: string) => (await workbook(`/reports/p1/excel${query}`)).worksheets.map((w) => w.name);
  assert.deepEqual(await names("?sections=resumen,hitos"), ["Resumen Ejecutivo", "Hitos y Candados"]);
  assert.deepEqual(await names(""), [
    "Resumen Ejecutivo", "Disciplinas", "Checklist & IA", "Cambios de versión", "Hitos y Candados", "Histórico de cortes",
  ]);
  for (const bad of ["", "OTRA", "RESUMEN,OTRA"]) {
    assert.equal((await live.download(`/reports/p1/pdf?sections=${bad}`, LECTOR)).status, 400);
  }
  const all = await live.download("/reports/p1/pdf", LECTOR);
  const one = await live.download("/reports/p1/pdf?sections=HITOS", LECTOR);
  assert.equal(all.bytes.subarray(0, 5).toString(), "%PDF-");
  assert.ok(all.bytes.length > one.bytes.length);
  assert.equal((await live.download("/reports/p1/pdf", "nadie@x.co")).status, 403);
});

test("ritmo semanal: logrado, requerido y estado", async () => {
  const { compareSnapshots, currentGoal, today } = await import("../src/services/reportSnapshots");
  const cut = (id: string, cutDate: string, models: Record<string, number | null>, goalDate = "2027-01-26"): Snapshot => ({
    id, label: id, cutDate, globalPercent: 50, designPercent: 60, modelPercent: 40, gapPercent: 20, createdBy: "x",
    goal: { name: "Básico", date: goalDate, minPercent: 90 },
    disciplines: Object.entries(models).map(([code, modelPercent]) => ({
      code, name: code, percent: modelPercent, designPercent: null, modelPercent, gapPercent: null,
    })),
  });
  const before = cut("a", "2026-11-17", { CUMPLE: 50, AJUSTE: 50, BAJO: 50, LOGRADA: 80, SIN: null, RETIRADA: 10 });
  const now = cut("b", "2026-12-15", { CUMPLE: 70, AJUSTE: 60, BAJO: 51, LOGRADA: 95, SIN: 20, NUEVA: 5 });
  // 4 semanas entre cortes y 6 hasta la meta, sin importar el orden en que se elijan
  const result = compareSnapshots(now, before);
  assert.deepEqual(result, compareSnapshots(before, now));
  assert.equal(result.weeks, 4);
  const model = Object.fromEntries(result.disciplines.map((d) => [d.code, d.model]));
  assert.deepEqual(model.CUMPLE, { previous: 50, current: 70, change: 20, pacePerWeek: 5, requiredPerWeek: 3.3, status: "CUMPLE" });
  assert.deepEqual([model.AJUSTE.pacePerWeek, model.AJUSTE.requiredPerWeek, model.AJUSTE.status], [2.5, 5, "AJUSTE"]);
  assert.equal(model.BAJO.status, "BAJO");
  assert.deepEqual([model.LOGRADA.status, model.LOGRADA.requiredPerWeek], ["LOGRADA", null]);
  assert.deepEqual([model.SIN.change, model.SIN.status], [null, null]);
  assert.equal(model.RETIRADA.current, null);
  assert.equal(compareSnapshots(before, cut("c", "2026-12-15", { CUMPLE: 70 }, "2026-12-01")).disciplines[0].model.status, "VENCIDA");

  assert.equal(currentGoal([]), null);
  assert.equal(today(new Date("2026-12-24T03:00:00Z")), "2026-12-23");
});
