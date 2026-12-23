import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { MASTER, startLiveApp } from "./liveApp";

const COORD = "coord@x.co";
const EST = "est@x.co";
const LECTOR = "lector@x.co";

const box = (x = 0) => ({ min: { x, y: 0, z: 0 }, max: { x: x + 1, y: 1, z: 3 } });
const entity = (id: string, name: string, fc: string, x = 0) => ({
  id, type: "IFCCOLUMN", product: { name }, boundingBox: box(x),
  psets: [{ idx: 0, name: "Estructura", values: [fc, "Concreto"] }],
});
const filler = Array.from({ length: 1000 }, (_, i) => entity(`g${i}`, "Muro M-1", "21 MPa", i));
const VERSIONS: Record<string, any[]> = {
  v1: [...filler, entity("c14", "Columna C-14", "28 MPa"), entity("c15", "Columna C-15", "28 MPa"), entity("c16", "Columna C-16", "28 MPa")],
  v2: [...filler, entity("c14", "Columna C-14", "35 MPa"), entity("c15", "Columna C-15", "28 MPa", 0.15), entity("c17", "Columna C-17", "28 MPa"),
    { id: "nivel", type: "IFCBUILDINGSTOREY", product: { name: "Nivel 1" } }],
};
const FILES: Record<string, any> = {
  modelo: { id: "modelo", name: "ESTRUCTURA.rvt", projectId: "p1", type: "FILE" },
  plano: { id: "plano", name: "E-04.pdf", projectId: "p1", type: "FILE", size: 8 },
  sub: { id: "sub", name: "E-05.PDF", projectId: "p1", type: "FILE", size: 8 },
  enorme: { id: "enorme", name: "E-99.pdf", projectId: "p1", type: "FILE", size: 20 * 1024 * 1024 },
  nota: { id: "nota", name: "notas.docx", projectId: "p1", type: "FILE" },
  otro: { id: "otro", name: "AJENO.pdf", projectId: "p2", type: "FILE" },
};
const FOLDERS: Record<string, any[]> = {
  "f-m3d": [FILES.modelo, FILES.nota],
  "f-pdf": [FILES.plano, { id: "f-sub", name: "Detalles", type: "FOLDER" }],
  "f-sub": [FILES.sub],
};
const PATHS: Record<string, string> = { "raiz/M3D": "m3d", "m3d/EST": "f-m3d", "raiz/PDF": "pdf", "pdf/EST": "f-pdf" };
const FINDING = {
  title: "IA: Columnas vs. Despiece", description: "Falta despiece", status: "OBSERVACION",
  evidencePdfName: "E-04.pdf", evidencePdfPage: 2, linkedElementId: "c14",
};

let live: Awaited<ReturnType<typeof startLiveApp>>;
let answer: string;
let geminiStatus: number;
let geminiBody: any;
let log: string[];
let secret: string[];

function remote({ url, email, init }: { url: URL; email: string; init: any }): Response | undefined {
  if (url.host === "generativelanguage.googleapis.com") {
    geminiBody = JSON.parse(init.body);
    log.push(url.pathname);
    return geminiStatus === 200
      ? Response.json({ candidates: [{ content: { role: "model", parts: [{ text: answer }] } }] })
      : new Response('{"error":{"message":"detalle interno"}}', { status: geminiStatus });
  }
  if (url.host.startsWith("subida.")) {
    assert.equal(init.headers, undefined);
    return new Response("%PDF-1.7");
  }
  if (url.host === "model-api21.connect.trimble.com") {
    assert.equal(email, MASTER);
    const list = url.pathname.endsWith("/psetdefs")
      ? [{ idx: 0, name: "Estructura", props: [{ name: "Resistencia f'c" }, { name: "Material" }] }]
      : VERSIONS[url.searchParams.get("versionId") ?? "v2"];
    const offset = Number(url.searchParams.get("offset"));
    return Response.json({ items: list.slice(offset, offset + 1000), offset, total: list.length });
  }
  if (!url.host.startsWith("app21.")) return undefined;
  const path = url.pathname.replace("/tc/api/2.0", "");
  if (path === "/projects/p1") {
    return [COORD, EST, LECTOR, MASTER].includes(email) ? Response.json({ rootId: "raiz" }) : new Response("", { status: 404 });
  }
  if (path === "/folders/raiz") return Response.json({ id: "raiz", versionId: "raiz" });
  const item = /^\/folders\/(.+)\/item$/.exec(path);
  if (item) {
    const id = PATHS[`${item[1]}/${url.searchParams.get("name")}`];
    return id ? Response.json({ id }) : new Response("", { status: 404 });
  }
  const items = /^\/folders\/(.+)\/items$/.exec(path);
  if (items) {
    assert.equal(email, MASTER);
    return Response.json(FOLDERS[items[1]]);
  }
  if (path === "/files/modelo/versions") {
    return Response.json([{ versionId: "v2", revision: 2 }, { versionId: "v1", revision: 1 }]);
  }
  if (/^\/files\/[^/]+\/versions$/.test(path)) return Response.json([{ versionId: "u", revision: 1 }]);
  if (/downloadurl$/.test(path)) {
    log.push(`descarga ${path.split("/")[3]} ${email}`);
    return Response.json({ url: "https://subida.trimble.com/x" });
  }
  const file = /^\/files\/([^/]+)$/.exec(path);
  if (file) {
    secret.push(email);
    // "privado" existe, pero solo lo ve la cuenta maestra
    if (file[1] === "privado") return new Response("", { status: 404 });
    return FILES[file[1]] ? Response.json(FILES[file[1]]) : new Response("", { status: 404 });
  }
  return undefined;
}

before(async () => {
  live = await startLiveApp({ p1: [COORD, EST, LECTOR, MASTER] }, {
    TRIMBLE_CLIENT_ID: "id", TRIMBLE_CLIENT_SECRET: "s", TRIMBLE_TECH_ACCOUNT_REFRESH_TOKEN: "r1", GEMINI_API_KEY: "clave",
  }, remote);
  await live.db.exec(`
    INSERT INTO company_licenses (id, company_name, contact_email, plan_code, max_projects, expires_at)
      VALUES ('00000000-0000-0000-0000-0000000000aa', 'X', 'x@x.co', 'PROYECTO', 1, NOW() + INTERVAL '1 year');
    INSERT INTO authorized_projects (trimble_project_id, project_name, license_id, authorized_by)
      VALUES ('p1', 'P1', '00000000-0000-0000-0000-0000000000aa', 'x');
    INSERT INTO project_disciplines (trimble_project_id, code, name)
      VALUES ('p1', 'EST', 'Estructura'), ('p1', 'GAS', 'Gas'), ('p1', 'VEN', 'Ventilación');
    INSERT INTO project_user_roles (trimble_project_id, user_email, role_code, allowed_disciplines, assigned_by)
      VALUES ('p1', '${COORD}', 'COORDINADOR_BIM', '{}', 'x'), ('p1', '${EST}', 'DISENADOR', '{EST}', 'x'),
             ('p1', '${LECTOR}', 'LECTOR_GERENCIA', '{}', 'x');
    INSERT INTO ai_folder_rules (trimble_project_id, discipline, model_folder_path, docs_folder_path, ai_enabled)
      VALUES ('p1', 'EST', '/M3D/EST', '/PDF/EST', TRUE), ('p1', 'GAS', '/M3D/GAS', '/PDF/GAS', TRUE),
             ('p1', 'VEN', '/M3D/VEN', '/PDF/VEN', FALSE);
  `);
});
after(() => live.stop());
beforeEach(() => {
  answer = JSON.stringify([FINDING]);
  geminiStatus = 200;
  geminiBody = null;
  log = [];
  secret = [];
});

const check = (body: unknown, email = EST) => live.call("/ai-crosscheck/p1", email, "POST", body);
const sentText = () => geminiBody.contents.flatMap((c: any) => c.parts ?? [c]).map((p: any) => p.text ?? "").join("");
const sentPdfs = () => geminiBody.contents.flatMap((c: any) => c.parts ?? [c]).filter((p: any) => p.inlineData).length;

test("sin elegir archivos usa las carpetas de la disciplina con la cuenta maestra", async () => {
  const res = await check({ discipline: "EST" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.analyzed.models, [{ id: "modelo", name: "ESTRUCTURA.rvt", elements: 1003 }]);
  assert.deepEqual(res.body.analyzed.pdfs.map((p: any) => p.name), ["E-04.pdf", "E-05.PDF"]);
  assert.deepEqual(res.body.warnings, []);
  assert.equal(res.body.findings[0].linkedElementId, "c14");
  assert.equal(res.body.findings[0].evidencePdfPage, 2);
  assert.equal(sentPdfs(), 2);
  assert.match(sentText(), /"nombre":"Muro M-1","cantidad":1000/);
  assert.ok(log.includes(`descarga plano ${MASTER}`));
  assert.ok(log.some((l) => l.includes("gemini-3.5-flash-lite")));
  const saved = await live.db.query<any>("SELECT count(*)::int AS n FROM checklist_items");
  assert.equal(saved.rows[0].n, 0); // la IA propone: nada entra solo al checklist
});

test("con archivos elegidos analiza solo esos, y los comprueba con el token del usuario", async () => {
  const res = await check({ discipline: "EST", modelIds: ["modelo"], pdfFileIds: ["sub"] });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.analyzed.pdfs, [{ id: "sub", name: "E-05.PDF" }]);
  assert.equal(sentPdfs(), 1);
  assert.deepEqual([...new Set(secret)], [EST]);
  // E-04.pdf no se envió: la cita se descarta
  assert.equal(res.body.findings[0].evidencePdfName, undefined);
});

test("rechaza archivos ajenos, tipos equivocados, permisos y listas inválidas", async () => {
  const cases: Array<[unknown, string, number, string]> = [
    [{ discipline: "EST", pdfFileIds: ["otro"] }, EST, 404, "FILE_NOT_FOUND"],
    [{ discipline: "EST", pdfFileIds: ["privado"] }, EST, 404, "FILE_NOT_FOUND"],
    [{ discipline: "EST", pdfFileIds: ["nota"] }, EST, 400, "VALIDATION_ERROR"],
    [{ discipline: "EST", modelIds: "modelo" }, EST, 400, "VALIDATION_ERROR"],
    [{ discipline: "EST", modelIds: ["a", "b", "c", "d", "e", "f"] }, EST, 400, "VALIDATION_ERROR"],
    [{ discipline: "NO" }, COORD, 400, "VALIDATION_ERROR"],
    [{ discipline: "GAS" }, EST, 403, "FORBIDDEN"],
    [{ discipline: "EST" }, LECTOR, 403, "FORBIDDEN"],
    [{ discipline: "GAS" }, COORD, 409, "FOLDER_NOT_FOUND"],
    [{ discipline: "VEN" }, COORD, 409, "AI_DISABLED"],
    [{ discipline: "EST", pdfFileIds: ["enorme"] }, EST, 413, "PDF_TOO_LARGE"],
  ];
  for (const [body, email, status, code] of cases) {
    const res = await check(body, email);
    assert.equal(res.status, status, JSON.stringify([body, res.body]));
    assert.equal(res.body.error.code, code);
  }
  assert.equal(geminiBody, null);
});

test("avisa si un PDF quedó por fuera", async () => {
  const res = await check({ discipline: "EST", pdfFileIds: ["plano", "enorme"] });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.analyzed.pdfs.map((p: any) => p.id), ["plano"]);
  assert.match(res.body.warnings[0], /E-99\.pdf/);
});

test("descarta lo que la IA inventa y no filtra sus errores", async () => {
  answer = "```json\n" + JSON.stringify([
    { ...FINDING, evidencePdfName: "INVENTADO.pdf", linkedElementId: "zzz" },
    { ...FINDING, status: "OTRO" }, { status: "CUMPLE" }, null,
  ]) + "\n```";
  const res = await check({ discipline: "EST" });
  assert.equal(res.body.findings.length, 1);
  assert.equal(res.body.findings[0].evidencePdfName, undefined);
  assert.equal(res.body.findings[0].evidencePdfPage, undefined);
  assert.equal(res.body.findings[0].linkedElementId, undefined);

  answer = "no puedo";
  assert.equal((await check({ discipline: "EST" })).body.error.code, "AI_INVALID_RESPONSE");
  geminiStatus = 400;
  const failed = await check({ discipline: "EST" });
  assert.equal(failed.status, 502);
  assert.doesNotMatch(JSON.stringify(failed.body), /interno|clave/);
});

test("lista los archivos de las carpetas para elegirlos", async () => {
  const res = await live.call("/ai-crosscheck/p1/files?discipline=EST", LECTOR);
  assert.deepEqual(res.body, {
    models: [{ id: "modelo", name: "ESTRUCTURA.rvt" }],
    pdfs: [{ id: "plano", name: "E-04.pdf" }, { id: "sub", name: "E-05.PDF" }],
  });
});

test("un hallazgo aprobado entra al checklist", async () => {
  const approve = (body: unknown, email = EST) => live.call("/ai-crosscheck/p1/findings", email, "POST", body);
  assert.equal((await approve({ discipline: "EST", ...FINDING }, LECTOR)).status, 403);
  assert.equal((await approve({ discipline: "EST", ...FINDING, title: "" })).status, 400);
  const res = await approve({ discipline: "EST", ...FINDING });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.item.sourceType, "IA_CRUCE");
  assert.equal(res.body.item.linkedElementId, "c14");
});

test("comparar versiones guarda los cambios con sus propiedades", async () => {
  const compare = (body: unknown, email = COORD) => live.call("/compare-versions/p1", email, "POST", body);
  const res = await compare({ modelId: "modelo", discipline: "EST" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.fromVersion, res.body.toVersion], ["Rev. 01", "Rev. 02"]);
  const by = Object.fromEntries(res.body.changes.map((c: any) => [c.elementId, c]));
  assert.deepEqual(Object.keys(by).sort(), ["c14", "c15", "c16", "c17"]);
  assert.deepEqual(["c14", "c15", "c16", "c17"].map((id) => by[id].changeType), ["PARAMETRO", "MODIFICADO", "ELIMINADO", "AGREGADO"]);
  assert.deepEqual([by.c14.previousValue, by.c14.newValue, by.c14.modelName], ["28 MPa", "35 MPa", "ESTRUCTURA.rvt"]);
  assert.deepEqual(by.c14.properties, [
    { group: "Estructura", name: "Resistencia f'c", previous: "28 MPa", current: "35 MPa" },
    { group: "Estructura", name: "Material", previous: "Concreto", current: "Concreto" },
  ]);
  assert.equal(by.c16.properties[0].current, null);

  // Repetir la comparación no duplica ni pierde lo revalidado
  await live.db.query("UPDATE model_changes SET revalidated = TRUE WHERE element_id = 'c14'");
  const again = await compare({ modelId: "modelo" });
  assert.equal(again.body.changes.length, 4);
  assert.equal(again.body.changes.find((c: any) => c.elementId === "c14").revalidated, true);
  assert.equal((await live.call("/compare-versions/p1", LECTOR)).body.changes.length, 4);

  assert.equal((await compare({ modelId: "modelo" }, EST)).status, 403);
  assert.equal((await compare({ modelId: "modelo", fromVersionId: "v2", toVersionId: "v1" })).status, 400);
  assert.equal((await compare({ modelId: "plano" })).status, 400);
});

test("agrupa elementos iguales y usa el servidor de modelos de la región", async () => {
  const { summarizeElements } = await import("../src/services/geminiCrossCheck");
  const { modelApiHost } = await import("../src/services/trimbleModels");
  const e = (elementId: string) => ({ elementId, category: "C", name: "N", bounds: [], properties: [] });
  assert.deepEqual(summarizeElements([e("1"), e(""), e("2")]).groups, [{ categoria: "C", nombre: "N", cantidad: 3, ids: ["1", "2"] }]);
  assert.equal(modelApiHost("https://app.connect.trimble.com/tc/api/2.0"), "https://model-api11.connect.trimble.com");
  assert.equal(modelApiHost("https://app31.connect.trimble.com/tc/api/2.0"), "https://model-api31.connect.trimble.com");
});

test("un plano solo se abre si el usuario puede verlo y es un PDF", async () => {
  const url = (id: string, email = LECTOR) => live.call(`/ai-crosscheck/p1/files/${id}/url`, email);
  const ok = await url("plano");
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.match(ok.body.url, /^https?:/);
  assert.equal((await url("modelo")).status, 400);
  assert.equal((await url("no-existe")).status, 404);
});
