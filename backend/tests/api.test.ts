import assert from "node:assert/strict";
import { AddressInfo } from "node:net";
import { Server } from "node:http";
import { after, before, test } from "node:test";
import express from "express";

process.env.VERCEL = "1";
process.env.DEMO_MODE = "true";
process.env.SUPER_ADMIN_EMAILS = "dueno@app.co";

let server: Server;
let base: string;

before(async () => {
  const { default: app } = await import("../src/index");
  const { asyncHandler, errorHandler } = await import("../src/middleware/errorHandler");
  const root = express();
  root.get("/falla", asyncHandler(async () => {
    throw new Error("clave=secreta");
  }), errorHandler);
  root.use(app);
  server = root.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

async function call(path: string, init: RequestInit = {}) {
  const res = await fetch(base + path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init.headers },
  });
  return { status: res.status, body: (await res.json()) as any };
}
const as = (role: string) => ({ "x-user-role": role });

test("DEMO_MODE sigue respondiendo tablero, cambios, admin, IA e informes", async () => {
  const dashboard = await call("/api/dashboard/p1");
  assert.equal(dashboard.status, 200);
  assert.equal(dashboard.body.disciplines.length, 12);
  assert.equal(dashboard.body.disciplines.filter((d: any) => d.isCritical).length, 4);
  assert.ok(dashboard.body.disciplines.every((d: any) => d.percent !== null));
  assert.equal(typeof dashboard.body.gapPercent, "number");
  assert.equal((await call("/api/compare-versions/p1")).body.changes.length, 4);
  assert.equal((await call("/api/admin/p1")).body.roles.length, 4);
  assert.equal((await call("/api/admin/p1/test-master-connection")).body.ok, true);
  assert.equal((await call("/api/ai-crosscheck/p1", { method: "POST", body: '{"discipline":"GAS"}' })).body.findings.length, 2);
  for (const type of ["pdf", "excel"]) {
    const res = await fetch(`${base}/api/reports/p1/${type}`);
    assert.equal(res.status, 200);
    assert.ok((await res.arrayBuffer()).byteLength > 500);
  }
});

test("DEMO_MODE trae cinco cortes de ejemplo y guarda uno nuevo", async () => {
  const list = async () => (await call("/api/report-snapshots/p1")).body.snapshots;
  const cuts = await list();
  assert.equal(cuts.length, 5);
  assert.equal(cuts[0].cutDate, "2026-12-15");
  assert.equal(cuts[0].disciplines.length, 12);
  assert.ok(cuts.every((c: any, i: number) => i === 0 || c.globalPercent < cuts[i - 1].globalPercent));
  assert.ok(cuts.every((c: any) => c.gapPercent > 0));
  const compared = await call("/api/report-snapshots/p1/compare");
  assert.equal(compared.body.weeks, 4);
  assert.ok(compared.body.global.model.pacePerWeek > 0);
  const save = (body: unknown) => call("/api/report-snapshots/p1", { method: "POST", body: JSON.stringify(body) });
  assert.equal((await save({ label: "Prueba" })).status, 201);
  assert.equal((await save({})).body.error.code, "SNAPSHOT_EXISTS");
  assert.equal((await list()).length, 6);
  assert.equal((await fetch(`${base}/api/reports/p1/pdf?snapshotId=corte-1&sections=resumen,historico`)).status, 200);
});

test("los errores salen como { error: { code, message } }", async () => {
  const cases: Array<[string, RequestInit, number, string]> = [
    ["/api/no-existe", {}, 404, "NOT_FOUND"],
    ["/api/checklist/chk-1", { method: "PATCH", body: "{mal" }, 400, "INVALID_JSON"],
    ["/api/checklist/chk-1", { method: "PATCH", body: '{"status":"X"}' }, 400, "VALIDATION_ERROR"],
    ["/api/checklist/chk-1", { method: "PATCH", headers: as("LECTOR_GERENCIA"), body: '{"status":"CUMPLE"}' }, 403, "FORBIDDEN"],
    ["/api/milestones/ms-3/approve", { method: "POST", headers: as("COORDINADOR_BIM") }, 409, "GATE_BLOCKED"],
  ];
  for (const [path, init, status, code] of cases) {
    const res = await call(path, init);
    assert.equal(res.status, status, path);
    assert.equal(res.body.error.code, code);
    assert.equal(typeof res.body.error.message, "string");
  }
});

test("un error inesperado no muestra su causa al usuario", async (t) => {
  t.mock.method(console, "error", () => undefined);
  const res = await call("/falla");
  assert.equal(res.status, 500);
  assert.deepEqual(res.body, {
    error: { code: "INTERNAL_ERROR", message: "Error interno del servidor." },
  });
});

test("DEMO_MODE trae licencias de ejemplo y simula la compra sin cobrar", async () => {
  const owner = { "x-user-email": "dueno@app.co" };
  assert.equal((await call("/api/super-admin/overview")).status, 403);
  const overview = await call("/api/super-admin/overview", { headers: owner });
  assert.deepEqual([overview.body.enabledProjects, overview.body.companyPlans, overview.body.projectPlans], [3, 1, 1]);

  const body = JSON.stringify({
    projectId: "nuevo", projectName: "Nuevo", companyName: "X", planCode: "PROYECTO", paymentMethod: "WOMPI",
  });
  const created = await call("/api/licenses/requests", { method: "POST", body, headers: { "x-user-email": "ana@x.co" } });
  assert.deepEqual([created.status, created.body.checkoutUrl], [201, null]);
  const approve = `/api/super-admin/requests/${created.body.request.id}/approve`;
  assert.equal((await call(approve, { method: "POST", headers: owner })).body.request.status, "APROBADA");
  const { projects } = (await call("/api/super-admin/projects", { headers: owner })).body;
  assert.ok(projects.some((p: any) => p.trimbleProjectId === "nuevo" && p.planCode === "PROYECTO"));
});

test("DEMO_MODE: el coordinador administra disciplinas y el To-Do se simula", async () => {
  const post = (path: string, body: unknown, role = "COORDINADOR_BIM", method = "POST") =>
    call(path, { method, headers: as(role), body: JSON.stringify(body) });
  const created = await post("/api/admin/p1/disciplines", { code: "ACUSTICA", name: "Acústica" });
  assert.deepEqual([created.status, created.body.discipline.modelFolderPath], [201, "/M3D/ACUSTICA"]);
  assert.equal((await call("/api/dashboard/p1")).body.disciplines.length, 13);
  await post("/api/admin/p1/disciplines/ACUSTICA", { isActive: false }, undefined, "PATCH");
  assert.equal((await call("/api/dashboard/p1")).body.disciplines.length, 12);
  assert.equal((await post("/api/admin/p1/disciplines/ACUSTICA", {}, undefined, "DELETE")).status, 200);
  assert.equal((await post("/api/admin/p1/disciplines/GAS", {}, undefined, "DELETE")).body.error.code, "DISCIPLINE_IN_USE");
  const last = await post("/api/admin/p1/roles/r-1", { is_active: false }, undefined, "PATCH");
  assert.equal(last.body.error.code, "LAST_COORDINATOR");

  assert.equal((await post("/api/checklist/chk-3/todo", {}, "LECTOR_GERENCIA")).status, 403);
  const todo = await post("/api/checklist/chk-3/todo", {});
  assert.deepEqual([todo.status, todo.body.simulated, todo.body.linked, todo.body.evidence.pdfAttached], [201, true, true, true]);
  assert.equal((await post("/api/checklist/chk-3/todo", {})).body.error.code, "TODO_ALREADY_LINKED");
});

test("DEMO_MODE: el coordinador agrega, edita y borra hitos e ítems", async () => {
  const send = (method: string, path: string, body: unknown = {}) =>
    call(`/api/admin/p1${path}`, { method, headers: as("COORDINADOR_BIM"), body: JSON.stringify(body) });
  const before = (await call("/api/dashboard/p1")).body;
  const milestone = await send("POST", "/milestones", { name: "Licencia", gateMinPercent: 95, dueDate: "2027-02-10" });
  const item = await send("POST", "/checklist", { discipline: "GAS", title: "Reguladores", validationScope: "MODELO_BIM" });
  assert.deepEqual([milestone.status, item.status], [201, 201]);
  const added = (await call("/api/dashboard/p1")).body;
  assert.deepEqual(added.milestones.map((m: any) => m.name), ["Anteproyecto", "Diseño Básico", "Licencia", "Diseño Ejecutivo", "Aprobación Final"]);
  assert.equal(added.checklist.length, before.checklist.length + 1);
  assert.equal((await send("PATCH", `/checklist/${item.body.item.id}`, { weight: 4 })).body.item.weight, 4);
  assert.equal((await send("DELETE", `/checklist/${item.body.item.id}`)).status, 200);
  assert.equal((await send("DELETE", `/milestones/${milestone.body.milestone.id}`)).status, 200);
  assert.deepEqual((await call("/api/dashboard/p1")).body.milestones, before.milestones);
  assert.deepEqual((await send("POST", "/disciplines/initial")).body.created, []);
});
