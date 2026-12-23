import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { startLiveApp } from "./liveApp";

const COORD = "coord@x.co";
const EST = "est@x.co";
const ITEM = "00000000-0000-0000-0000-000000000001";
const PLAIN = "00000000-0000-0000-0000-000000000002";
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

let live: Awaited<ReturnType<typeof startLiveApp>>;
let todos: any[] = [];
let attachments: string[] = [];
let uploads: Array<{ name: string; bytes: number }> = [];
let folders: Record<string, string> = {};
let uploadFails = false;

/** Responde como la referencia oficial de Trimble: /M3D y /PDF cuelgan de la raíz. */
function trimble({ url, method, init }: { url: URL; method: string; init: any }): Response | undefined {
  if (url.host.startsWith("subida.")) {
    assert.equal(init.headers, undefined); // la URL firmada no recibe el token
    uploads[uploads.length - 1].bytes = init.body.size;
    return new Response("", { status: 200 });
  }
  if (!url.host.startsWith("app21.")) return undefined;
  const path = url.pathname.replace("/tc/api/2.0", "");
  const body = init.body ? JSON.parse(init.body) : null;
  if (path === "/projects/p1") return Response.json({ rootId: "raiz" });
  if (path === "/projects/p1/users") {
    const page = init.headers.Range === "items=0-99";
    return Response.json(page
      ? Array.from({ length: 100 }, (_, i) => ({ id: `u${i}`, email: `u${i}@x.co` }))
      : [{ id: "u-est", email: "Est@x.co", status: "ACTIVE" }]);
  }
  if (path === "/folders/raiz") return Response.json({ id: "raiz", versionId: "raiz-v" });
  const item = /^\/folders\/(.+)\/item$/.exec(path);
  if (item) {
    const id = folders[`${item[1]}/${url.searchParams.get("name")}/${url.searchParams.get("type")}`];
    return id ? Response.json({ id }) : new Response("", { status: 404 });
  }
  if (path === "/folders" && method === "POST") {
    assert.equal(body.parentId, "raiz-v");
    folders[`raiz/${body.name}/FOLDER`] = "evidencias";
    return Response.json({ id: "evidencias" }, { status: 201 });
  }
  if (path === "/files/fs/upload" && method === "POST") {
    if (uploadFails) return new Response("detalle interno", { status: 500 });
    assert.equal(url.searchParams.get("parentId"), "evidencias");
    uploads.push({ name: body.name, bytes: 0 });
    return Response.json({ uploadId: "s1", contents: [{ url: "https://subida.trimble.com/x" }] });
  }
  if (path === "/files/fs/upload") return Response.json({ status: "DONE", fileId: "captura" });
  if (path === "/todos" && method === "POST") {
    todos.push({ ...body, token: init.headers.Authorization });
    return Response.json({ id: `todo-${todos.length}` }, { status: 201 });
  }
  if (/^\/todos\/.+\/attachments$/.test(path)) {
    if (!Array.isArray(body)) return new Response("INVALID_JSON", { status: 400 });
    attachments.push(...body.map((a: any) => `${a.type}:${a.id}`));
    return Response.json(body);
  }
  return undefined;
}

before(async () => {
  live = await startLiveApp({ p1: [COORD, EST] }, {}, trimble);
  await live.db.exec(`
    INSERT INTO company_licenses (id, company_name, contact_email, plan_code, max_projects, expires_at)
      VALUES ('00000000-0000-0000-0000-0000000000aa', 'X', 'x@x.co', 'PROYECTO', 1, NOW() + INTERVAL '1 year');
    INSERT INTO authorized_projects (trimble_project_id, project_name, license_id, authorized_by)
      VALUES ('p1', 'P1', '00000000-0000-0000-0000-0000000000aa', 'x');
    INSERT INTO project_disciplines (trimble_project_id, code, name) VALUES ('p1', 'EST', 'Estructura'), ('p1', 'GAS', 'Gas');
    INSERT INTO project_user_roles (trimble_project_id, user_email, role_code, allowed_disciplines, assigned_by)
      VALUES ('p1', 'Coord@x.co', 'COORDINADOR_BIM', '{}', 'x'), ('p1', '${EST}', 'DISENADOR', '{EST}', 'x');
    INSERT INTO ai_folder_rules (trimble_project_id, discipline, model_folder_path, docs_folder_path, docs_folder_id)
      VALUES ('p1', 'EST', '/M3D/EST', '/PDF/EST', 'viejo');
    INSERT INTO checklist_items (id, trimble_project_id, discipline, title, description, source_type, status, evidence_pdf_name, evidence_pdf_page, linked_element_id)
      VALUES ('${ITEM}', 'p1', 'EST', 'Columnas C-12', 'Falta despiece', 'IA_CRUCE', 'OBSERVACION', 'E-04.pdf', 2, '#401292'),
             ('${PLAIN}', 'p1', 'EST', 'Memorias', NULL, 'MANUAL', 'PENDIENTE', NULL, NULL, NULL);
  `);
});
after(() => live.stop());

const admin = (path: string, method: string, body?: unknown, email = COORD) => live.call(`/admin/p1${path}`, email, method, body);
const todo = (id: string, body: unknown, email = EST) => live.call(`/checklist/${id}/todo`, email, "POST", body);
const linkOf = async (id: string) =>
  (await live.db.query<any>("SELECT linked_todo_id FROM checklist_items WHERE id = $1", [id])).rows[0].linked_todo_id;

test("solo el coordinador administra disciplinas y roles", async () => {
  for (const [method, path] of [
    ["POST", "/disciplines"], ["PATCH", "/disciplines/EST"], ["DELETE", "/disciplines/EST"], ["POST", "/roles"], ["PATCH", "/roles/x"],
  ]) assert.equal((await admin(path, method, {}, EST)).body.error.code, "FORBIDDEN", path);
});

test("crear, editar y borrar disciplinas con sus carpetas", async () => {
  const created = await admin("/disciplines", "POST", { code: " hvac ", name: "Climatización", weight: 2, isCritical: true });
  assert.deepEqual([created.status, created.body.discipline], [201, {
    code: "HVAC", name: "Climatización", weight: 2, isCritical: true, isActive: true,
    modelFolderPath: "/M3D/HVAC", docsFolderPath: "/PDF/HVAC", aiEnabled: true,
  }]);
  assert.equal((await admin("/disciplines", "POST", { code: "HVAC", name: "Otra" })).body.error.code, "DISCIPLINE_EXISTS");

  const edited = await admin("/disciplines/EST", "PATCH", { docsFolderPath: "/PDF/Estructura/", aiEnabled: false });
  assert.deepEqual(
    [edited.body.discipline.docsFolderPath, edited.body.discipline.modelFolderPath, edited.body.discipline.aiEnabled, edited.body.discipline.name],
    ["/PDF/Estructura", "/M3D/EST", false, "Estructura"]
  );
  const rule = await live.db.query<any>("SELECT docs_folder_id FROM ai_folder_rules WHERE discipline = 'EST'");
  assert.equal(rule.rows[0].docs_folder_id, null);

  assert.equal((await admin("/disciplines/EST", "DELETE")).body.error.code, "DISCIPLINE_IN_USE");
  assert.equal((await admin("/disciplines/HVAC", "DELETE")).status, 200);
  assert.equal((await admin("/disciplines/HVAC", "DELETE")).status, 404);
  assert.equal((await admin("/disciplines/HVAC", "PATCH", { weight: 1 })).status, 404);

  await admin("/disciplines/GAS", "PATCH", { isActive: false });
  assert.deepEqual((await live.call("/dashboard/p1", COORD)).body.disciplines.map((d: any) => d.code), ["EST"]);
  assert.equal((await admin("", "GET")).body.disciplines.length, 2);
});

test("datos de disciplina inválidos", async () => {
  for (const body of [
    { name: "Sin código" }, { code: "Ñ1", name: "X" }, { code: "OK" }, { code: "OK", name: "X", weight: 0 },
    { code: "OK", name: "X", weight: "2" }, { code: "OK", name: "X", modelFolderPath: "M3D/OK" },
    { code: "OK", name: "X", docsFolderPath: "/PDF/../privado" }, { code: "OK", name: "X", docsFolderPath: "/" },
    { code: "OK", name: "X", isCritical: "si" },
  ]) assert.equal((await admin("/disciplines", "POST", body)).status, 400, JSON.stringify(body));
  assert.equal((await admin("/disciplines/EST", "PATCH", {})).status, 400);
});

test("roles: editar disciplinas, cortar el acceso y conservar un coordinador", async () => {
  const added = await admin("/roles", "POST", { user_email: "Nuevo@x.co", role_code: "DISENADOR", allowed_disciplines: ["EST", "EST"] });
  assert.deepEqual([added.body.saved.user_email, added.body.saved.allowed_disciplines], ["nuevo@x.co", ["EST"]]);
  const path = `/roles/${added.body.saved.id}`;
  assert.deepEqual((await admin(path, "PATCH", { allowed_disciplines: ["GAS"] })).body.saved.allowed_disciplines, ["GAS"]);
  assert.equal((await admin(path, "PATCH", { allowed_disciplines: [] })).status, 400);
  assert.equal((await admin(path, "PATCH", { is_active: false })).body.saved.is_active, false);
  assert.equal((await live.call("/dashboard/p1", "nuevo@x.co")).body.error.code, "ACCESS_DISABLED");
  assert.equal((await admin("/roles/otro", "PATCH", { is_active: false })).status, 404);

  const roles = (await admin("", "GET")).body.roles;
  const me = roles.find((r: any) => r.role_code === "COORDINADOR_BIM");
  assert.equal((await admin(`/roles/${me.id}`, "PATCH", { is_active: false })).body.error.code, "LAST_COORDINATOR");
  assert.equal((await admin("/roles", "POST", { user_email: COORD, role_code: "LECTOR_GERENCIA" })).body.error.code, "LAST_COORDINATOR");
  await admin("/roles", "POST", { user_email: COORD, role_code: "COORDINADOR_BIM" });
  assert.equal((await admin("", "GET")).body.roles.length, roles.length); // no duplica por mayúsculas
});

test("To-Do vinculado con captura 3D y PDF, a nombre del usuario", async () => {
  folders = { "raiz/PDF/FOLDER": "pdf", "pdf/Estructura/FOLDER": "pdf-est", "pdf-est/E-04.pdf/FILE": "plano" };
  const { status, body } = await todo(ITEM, {
    title: "Desplece incompleto", priority: "HIGH", dueDate: "2027-01-20", assigneeEmail: "EST@x.co",
    linkChecklist: true, attachEvidence: true, snapshotDataUrl: PNG,
  });
  assert.equal(status, 201);
  assert.deepEqual(body, {
    todoId: "todo-1", simulated: false, linked: true, evidence: { snapshotAttached: true, pdfAttached: true, warnings: [] },
  });
  const { description, ...sent } = todos[0];
  assert.deepEqual(sent, {
    projectId: "p1", title: "Desplece incompleto", type: "Issue", priority: "HIGH", dueDate: "2027-01-20T17:00:00+0000",
    assignees: [{ id: "u-est", type: "USER" }], token: `Bearer t:${EST}`,
  });
  assert.match(description, /Falta despiece[\s\S]*#401292[\s\S]*E-04\.pdf \(pág\. 2\)/);
  assert.deepEqual(attachments, ["FILE:captura", "FILE:plano"]);
  assert.deepEqual([uploads[0].name, uploads[0].bytes > 50], ["Evidencia-todo-1.png", true]);
  assert.equal(await linkOf(ITEM), "todo-1");

  assert.equal((await todo(ITEM, {})).body.error.details.todoId, "todo-1");
  assert.equal(todos.length, 1);
});

test("sin las casillas no vincula ni adjunta nada", async () => {
  attachments = [];
  const { status, body } = await todo(ITEM, { linkChecklist: false, attachEvidence: false, snapshotDataUrl: PNG });
  assert.deepEqual([status, body.linked, body.evidence], [201, false, null]);
  assert.deepEqual(attachments, []);
  assert.equal(await linkOf(ITEM), "todo-1");
});

test("si falla la evidencia, el To-Do queda creado y se avisa", async () => {
  uploadFails = true;
  folders = {};
  const { status, body } = await todo(ITEM, { replaceLink: true, snapshotDataUrl: PNG });
  uploadFails = false;
  assert.equal(status, 201);
  assert.deepEqual([body.evidence.snapshotAttached, body.evidence.pdfAttached, body.evidence.warnings.length], [false, false, 2]);
  assert.doesNotMatch(JSON.stringify(body), /detalle interno/);
  assert.equal(await linkOf(ITEM), body.todoId);
});

test("To-Do inválido o sin permiso no crea nada en Trimble", async () => {
  const count = todos.length;
  for (const body of [
    { priority: "ALTA" }, { dueDate: "20/01/2027" }, { dueDate: "2027-02-30" }, { title: " " }, { linkChecklist: "si" },
    { snapshotDataUrl: "data:image/png;base64,SGVsbG8=" }, { snapshotDataUrl: "https://x.co/a.png" }, { assigneeEmail: "extrano@x.co" },
  ]) assert.equal((await todo(PLAIN, body)).status, 400, JSON.stringify(body));
  assert.equal((await todo(PLAIN, {}, "nuevo@x.co")).status, 403);
  assert.equal((await todo("00000000-0000-0000-0000-000000000009", {})).status, 404);
  assert.equal(todos.length, count);
});
