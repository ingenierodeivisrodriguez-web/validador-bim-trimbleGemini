import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { startLiveApp } from "./liveApp";

const COORD = "coord@x.co";
const EST = "est@x.co";
let live: Awaited<ReturnType<typeof startLiveApp>>;

before(async () => {
  live = await startLiveApp({ p1: [COORD, EST], p2: [COORD] });
  await live.db.exec(`
    INSERT INTO company_licenses (id, company_name, contact_email, plan_code, max_projects, expires_at)
      VALUES ('00000000-0000-0000-0000-0000000000aa', 'X', 'x@x.co', 'EMPRESA', 5, NOW() + INTERVAL '1 year');
    INSERT INTO authorized_projects (trimble_project_id, project_name, license_id, authorized_by)
      VALUES ('p1', 'P1', '00000000-0000-0000-0000-0000000000aa', 'x'), ('p2', 'P2', '00000000-0000-0000-0000-0000000000aa', 'x');
    INSERT INTO project_disciplines (trimble_project_id, code, name, weight) VALUES ('p1', 'ESTRUCTURA', 'Mi estructura', 9);
    INSERT INTO project_user_roles (trimble_project_id, user_email, role_code, allowed_disciplines, assigned_by)
      VALUES ('p1', '${COORD}', 'COORDINADOR_BIM', '{}', 'x'), ('p2', '${COORD}', 'COORDINADOR_BIM', '{}', 'x'),
             ('p1', '${EST}', 'DISENADOR', '{ESTRUCTURA}', 'x');
  `);
});
after(() => live.stop());

const admin = (path: string, method: string, body?: unknown, email = COORD, project = "p1") =>
  live.call(`/admin/${project}${path}`, email, method, body);
const dashboard = async () => (await live.call("/dashboard/p1", COORD)).body;
const timeline = async () => (await dashboard()).milestones.map((m: any) => [m.name, m.status, m.order]);

test("solo el coordinador arma hitos, checklist y disciplinas iniciales", async () => {
  for (const [method, path] of [
    ["POST", "/disciplines/initial"], ["POST", "/milestones"], ["PATCH", "/milestones/x"], ["DELETE", "/milestones/x"],
    ["POST", "/checklist"], ["PATCH", "/checklist/x"], ["DELETE", "/checklist/x"],
  ]) assert.equal((await admin(path, method, {}, EST)).body.error.code, "FORBIDDEN", path);
});

test("la lista inicial agrega las que faltan sin tocar las existentes", async () => {
  assert.equal((await admin("", "GET")).body.missingDisciplines.length, 11);
  assert.equal((await admin("/disciplines/initial", "POST")).body.created.length, 11);
  const { disciplines, missingDisciplines } = (await admin("", "GET")).body;
  assert.deepEqual([disciplines.length, missingDisciplines], [12, []]);
  const own = disciplines.find((d: any) => d.code === "ESTRUCTURA");
  assert.deepEqual([own.name, own.weight], ["Mi estructura", 9]);
  assert.equal(disciplines.find((d: any) => d.code === "GAS").docsFolderPath, "/PDF/GAS");
  assert.deepEqual((await admin("/disciplines/initial", "POST")).body.created, []);
});

test("los ítems manuales alimentan D y M", async () => {
  const add = (body: object) => admin("/checklist", "POST", { discipline: "ESTRUCTURA", title: "Ítem", ...body });
  const design = await add({ title: " Memorias ", validationScope: "DISENO_PDF", weight: 3 });
  const model = await add({ title: "Columnas", validationScope: "MODELO_BIM", description: "Hasta cubierta" });
  assert.equal(design.status, 201);
  assert.deepEqual(
    [design.body.item.title, design.body.item.status, design.body.item.sourceType, model.body.item.weight],
    ["Memorias", "PENDIENTE", "MANUAL", 1]
  );
  await live.call(`/checklist/${design.body.item.id}`, EST, "PATCH", { status: "CUMPLE" });
  let row = (await dashboard()).disciplines.find((d: any) => d.code === "ESTRUCTURA");
  assert.deepEqual([row.percent, row.designPercent, row.modelPercent], [75, 100, 0]);

  const path = `/checklist/${model.body.item.id}`;
  const edited = await admin(path, "PATCH", { weight: 1, description: "", title: "Columnas y vigas" });
  assert.deepEqual([edited.body.item.title, edited.body.item.description, edited.body.item.validationScope], ["Columnas y vigas", "", "MODELO_BIM"]);
  assert.equal((await admin(path, "PATCH", { title: "Z" }, COORD, "p2")).status, 404); // es de otro proyecto
  assert.equal((await admin(path, "DELETE", undefined, COORD, "p2")).status, 404);
  assert.equal((await admin(path, "DELETE")).status, 200);
  row = (await dashboard()).disciplines.find((d: any) => d.code === "ESTRUCTURA");
  assert.deepEqual([row.percent, row.modelPercent], [100, null]);
});

test("los hitos se ordenan por fecha y al aprobar uno sigue el próximo", async () => {
  await admin("/disciplines/ESTRUCTURA", "PATCH", { isCritical: true });
  for (const d of ["ARQUITECTURA", "HIDROSANITARIA", "ELECTRICA"]) await admin(`/disciplines/${d}`, "PATCH", { isCritical: false });
  const add = async (name: string, dueDate: string) =>
    (await admin("/milestones", "POST", { name, dueDate, gateMinPercent: 80 })).body.milestone;
  const final = await add("Final", "2027-06-30");
  assert.equal(final.status, "EN_CURSO");
  const basic = await add("Básico", "2027-02-28");
  assert.deepEqual([basic.status, basic.dueDate, basic.order], ["EN_CURSO", "2027-02-28", 1]);
  assert.deepEqual(await timeline(), [["Básico", "EN_CURSO", 1], ["Final", "PENDIENTE", 2]]);

  await admin(`/milestones/${final.id}`, "PATCH", { dueDate: "2027-01-31" });
  assert.deepEqual(await timeline(), [["Final", "EN_CURSO", 1], ["Básico", "PENDIENTE", 2]]);
  await admin(`/milestones/${final.id}`, "PATCH", { dueDate: "2027-06-30", name: "Entrega" });

  assert.equal((await live.call(`/milestones/${basic.id}/approve`, COORD, "POST")).status, 200);
  assert.deepEqual(await timeline(), [["Básico", "COMPLETADO", 1], ["Entrega", "EN_CURSO", 2]]);
  assert.equal((await admin(`/milestones/${basic.id}`, "PATCH", { name: "X" })).body.error.code, "MILESTONE_COMPLETED");
  assert.equal((await admin(`/milestones/${basic.id}`, "DELETE")).body.error.code, "MILESTONE_COMPLETED");
  assert.equal((await admin(`/milestones/${final.id}`, "DELETE", undefined, COORD, "p2")).status, 404);
  assert.equal((await admin(`/milestones/${final.id}`, "DELETE")).status, 200);
  assert.deepEqual(await timeline(), [["Básico", "COMPLETADO", 1]]);
});

test("datos inválidos de hitos e ítems", async () => {
  const milestone = { name: "H", dueDate: "2027-01-31", gateMinPercent: 90 };
  for (const change of [
    { name: " " }, { name: undefined }, { dueDate: "2027-02-30" }, { dueDate: "31-01-2027" }, { gateMinPercent: 0 },
    { gateMinPercent: 101 }, { gateMinPercent: "90" }, { gateMinPercent: 90.5 },
  ]) assert.equal((await admin("/milestones", "POST", { ...milestone, ...change })).status, 400, JSON.stringify(change));
  const item = { discipline: "GAS", title: "T", validationScope: "DISENO_PDF" };
  for (const change of [
    { discipline: "NO_EXISTE" }, { discipline: undefined }, { title: "" }, { title: "x".repeat(201) }, { validationScope: "OTRO" },
    { validationScope: undefined }, { weight: 1.5 }, { description: 3 },
  ]) assert.equal((await admin("/checklist", "POST", { ...item, ...change })).status, 400, JSON.stringify(change));
  assert.equal((await admin("/milestones/x", "PATCH", {})).status, 400);
  assert.equal((await admin("/milestones/x", "PATCH", { name: "Y" })).status, 404);
  assert.equal((await admin("/checklist/x", "PATCH", { title: "Y" })).status, 404);
});
