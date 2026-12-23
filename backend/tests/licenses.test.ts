import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";
import { startLiveApp } from "./liveApp";

const SA = "dueno@app.co";
const ANA = "ana@x.co";
const EVENTS_SECRET = "test_events_x";
const sha = (t: string) => createHash("sha256").update(t).digest("hex");
let live: Awaited<ReturnType<typeof startLiveApp>>;

before(async () => {
  live = await startLiveApp(
    { torre: [ANA], clinica: [ANA], malo: [ANA], rechazo: [ANA] },
    {
      SUPER_ADMIN_EMAILS: ` ${SA.toUpperCase()} , otro@app.co`,
      LICENSE_PRICE_PROYECTO_COP: "5000000",
      LICENSE_PRICE_EMPRESA_PER_PROJECT_COP: "4000000",
      WOMPI_PUBLIC_KEY: "pub_test_x",
      WOMPI_INTEGRITY_SECRET: "test_integrity_x",
      WOMPI_EVENTS_SECRET: EVENTS_SECRET,
    }
  );
});
after(() => live.stop());

const ask = (projectId: string, extra = {}) =>
  live.call("/licenses/requests", ANA, "POST", {
    projectId, projectName: projectId, companyName: "Constructora X", planCode: "PROYECTO", paymentMethod: "WOMPI", ...extra,
  });

function event(reference: string, amount: number, status = "APPROVED", id = `tx-${reference}`, secret = EVENTS_SECRET) {
  const timestamp = 1797000000;
  return {
    event: "transaction.updated",
    data: { transaction: { id, reference, status, amount_in_cents: amount, currency: "COP" } },
    environment: "test",
    signature: {
      properties: ["transaction.id", "transaction.status", "transaction.amount_in_cents"],
      checksum: sha(`${id}${status}${amount}${timestamp}${secret}`).toUpperCase(),
    },
    timestamp,
  };
}
const wompi = (body: unknown) => live.call("/webhooks/wompi", null, "POST", body);
const requestOf = async (id: string) =>
  (await live.call("/super-admin/requests", SA)).body.requests.find((r: any) => r.id === id);

test("solo SUPER_ADMIN_EMAILS entra al Super Admin", async () => {
  for (const [method, path] of [
    ["GET", "overview"], ["GET", "requests"], ["GET", "licenses"], ["GET", "projects"],
    ["POST", "licenses"], ["POST", "projects"], ["PATCH", "licenses/x"], ["PATCH", "projects/x"],
    ["POST", "requests/x/approve"], ["POST", "requests/x/reject"],
  ]) {
    const body = method === "GET" ? undefined : {};
    assert.equal((await live.call(`/super-admin/${path}`, ANA, method, body, { "x-user-email": SA })).status, 403, path);
    assert.equal((await live.call(`/super-admin/${path}`, null, method, body)).status, 401, path);
  }
  assert.equal((await live.call("/super-admin/overview", SA)).status, 200);
});

test("pago Wompi: checkout firmado, y el evento habilita el proyecto por 12 meses", async () => {
  assert.equal((await live.call("/licenses/status/torre", ANA)).body.active, false);
  const { status, body } = await ask("torre", { amountInCents: 1 });
  assert.equal(status, 201);
  assert.equal(body.request.amountInCents, 500_000_000);
  const url = new URL(body.checkoutUrl);
  const reference = url.searchParams.get("reference")!;
  assert.equal(url.origin + url.pathname, "https://checkout.wompi.co/p/");
  assert.ok(body.checkoutUrl.includes("signature:integrity="));
  assert.equal(url.searchParams.get("signature:integrity"), sha(`${reference}500000000COPtest_integrity_x`));

  assert.equal((await wompi(event(reference, 500_000_000, "DECLINED", "tx-a"))).status, 200);
  assert.equal((await requestOf(body.request.id)).paymentStatus, "FALLIDO");
  assert.equal((await wompi(event(reference, 500_000_000))).status, 200);
  assert.equal((await wompi(event(reference, 500_000_000))).status, 200); // reintento de Wompi

  assert.equal((await requestOf(body.request.id)).status, "APROBADA");
  const licenses = (await live.call("/super-admin/licenses", SA)).body.licenses;
  assert.equal(licenses.length, 1);
  assert.deepEqual([licenses[0].usedProjects, licenses[0].maxProjects, licenses[0].status], [1, 1, "ACTIVA"]);
  const days = (Date.parse(licenses[0].expiresAt) - Date.now()) / 86_400_000;
  assert.ok(days > 364 && days < 367);
  assert.equal((await live.call("/licenses/status/torre", ANA)).body.active, true);
  assert.equal((await live.call("/dashboard/torre", ANA)).body.role, "COORDINADOR_BIM");
});

test("un evento falso o con otro monto no habilita nada", async () => {
  const { body } = await ask("malo");
  const reference = body.request.paymentReference;
  assert.equal((await wompi(event(reference, 500_000_000, "APPROVED", "tx-f", "otro"))).body.error.code, "INVALID_SIGNATURE");
  const altered = event(reference, 100);
  altered.data.transaction.amount_in_cents = 500_000_000;
  assert.equal((await wompi(altered)).status, 401);
  const unsignedFields = event(reference, 500_000_000);
  unsignedFields.signature = { properties: [], checksum: sha(`${unsignedFields.timestamp}${EVENTS_SECRET}`) };
  assert.equal((await wompi(unsignedFields)).status, 401);
  assert.equal((await wompi({})).status, 401);
  assert.equal((await wompi(event(reference, 100))).status, 200);
  assert.equal((await wompi(event("de-otra-app", 100))).status, 200);
  assert.equal((await live.call("/licenses/status/malo", ANA)).body.reason, "PROJECT_NOT_AUTHORIZED");
});

test("renovar suma 12 meses a la misma licencia", async () => {
  const before = (await live.call("/super-admin/licenses", SA)).body.licenses[0];
  const { body } = await ask("torre");
  await wompi(event(body.request.paymentReference, 500_000_000));
  const licenses = (await live.call("/super-admin/licenses", SA)).body.licenses;
  assert.equal(licenses.length, 1);
  assert.equal(new Date(licenses[0].expiresAt).getUTCFullYear(), new Date(before.expiresAt).getUTCFullYear() + 1);
});

test("pago manual: queda por verificar hasta que el Super Admin aprueba", async () => {
  const { body } = await ask("clinica", { paymentMethod: "MANUAL", planCode: "EMPRESA", requestedProjects: 5, notes: "Transferencia 123" });
  assert.equal(body.checkoutUrl, null);
  assert.deepEqual([body.request.paymentStatus, body.request.amountInCents], ["POR_VERIFICAR", 2_000_000_000]);
  assert.equal((await live.call("/licenses/status/clinica", ANA)).body.active, false);
  const approved = await live.call(`/super-admin/requests/${body.request.id}/approve`, SA, "POST", {});
  assert.deepEqual([approved.body.request.status, approved.body.request.reviewedBy], ["APROBADA", SA]);
  assert.equal((await live.call("/licenses/status/clinica", ANA)).body.active, true);
  assert.equal((await live.call(`/super-admin/requests/${body.request.id}/reject`, SA, "POST", {})).status, 409);
  assert.equal((await ask("clinica", { planCode: "EMPRESA", requestedProjects: 5 })).status, 201);
});

test("un pago que llega tras el rechazo queda registrado, sin habilitar", async () => {
  const { body } = await ask("rechazo");
  await live.call(`/super-admin/requests/${body.request.id}/reject`, SA, "POST", { notes: "Datos incompletos" });
  await wompi(event(body.request.paymentReference, 500_000_000));
  const request = await requestOf(body.request.id);
  assert.deepEqual([request.status, request.paymentStatus, request.notes], ["RECHAZADA", "PAGADO", "Datos incompletos"]);
  assert.equal((await live.call("/licenses/status/rechazo", ANA)).status, 200);
  assert.equal((await live.call("/licenses/status/rechazo", ANA)).body.active, false);
});

test("solicitudes inválidas o de un proyecto ajeno", async () => {
  for (const extra of [
    { planCode: "GRATIS" }, { requestedProjects: 2 }, { planCode: "EMPRESA", requestedProjects: 4 },
    { planCode: "EMPRESA", requestedProjects: 11 }, { planCode: "EMPRESA", requestedProjects: "5" },
    { paymentMethod: "EFECTIVO" }, { companyName: " " },
  ]) assert.equal((await ask("torre", extra)).status, 400, JSON.stringify(extra));
  assert.equal((await ask("ajeno")).status, 403);
});

test("cupo de proyectos, suspensión y coordinador inicial", async () => {
  const post = (path: string, body: unknown) => live.call(`/super-admin/${path}`, SA, "POST", body);
  const patch = (path: string, body: unknown) => live.call(`/super-admin/${path}`, SA, "PATCH", body);
  const { license } = (await post("licenses", { companyName: "Andina", contactEmail: "a@a.co", planCode: "EMPRESA", maxProjects: 6 })).body;
  const enable = (n: number, extra = {}) =>
    post("projects", { trimbleProjectId: `a${n}`, projectName: `A${n}`, licenseId: license.id, ...extra });
  const first = await enable(1, { coordinatorEmail: "Jefe@a.co" });
  assert.deepEqual([first.status, first.body.project.coordinatorEmail, first.body.project.userCount], [201, "jefe@a.co", 1]);
  assert.equal((await enable(1)).body.error.code, "PROJECT_ALREADY_AUTHORIZED");
  for (let n = 2; n <= 6; n++) assert.equal((await enable(n)).status, 201);
  const full = await enable(7);
  assert.deepEqual([full.status, full.body.error.code], [409, "LICENSE_QUOTA_EXCEEDED"]);
  assert.equal((await patch(`licenses/${license.id}`, { maxProjects: 5 })).status, 409);

  assert.equal((await live.call("/dashboard/a1", "jefe@a.co")).status, 200);
  assert.equal((await patch(`projects/${first.body.project.id}`, { isActive: false })).status, 200);
  assert.equal((await live.call("/dashboard/a1", "jefe@a.co")).status, 403);
  assert.equal((await enable(7)).status, 201);
  assert.equal((await patch(`projects/${first.body.project.id}`, { isActive: true })).body.error.code, "LICENSE_QUOTA_EXCEEDED");

  assert.equal((await patch(`licenses/${license.id}`, { status: "SUSPENDIDA" })).body.license.status, "SUSPENDIDA");
  assert.equal((await live.call("/licenses/status/a2", SA)).status, 403); // ser Super Admin no lo hace miembro
  assert.equal((await patch(`licenses/${license.id}`, { expiresAt: "2020-01-01" })).status, 400);
  assert.equal((await patch(`licenses/${license.id}`, {})).status, 400);

  const audit = await live.db.query<any>(`SELECT DISTINCT user_email FROM audit_logs WHERE action = 'PROYECTO_HABILITADO'`);
  assert.deepEqual(audit.rows, [{ user_email: SA }]);
});
