import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { startLiveApp, MASTER } from "./liveApp";

const COORD = "coord@x.co";
const LECTOR = "lector@x.co";
const SECRET = "clave-de-prueba-larga-0001";
const PASSWORD = "abcdefghijklmnop";
const HOOK = "https://chat.example.com/hook?key=privada";

let live: Awaited<ReturnType<typeof startLiveApp>>;
let mails: any[] = [];
let hooks: Array<{ url: string; body: any }> = [];
let todos: any[] = [];
let mailError: ((to: string) => unknown) | null = null;
let hookStatus = 200;

before(async () => {
  const members = { p1: [COORD, LECTOR, MASTER], p2: [COORD, MASTER], p3: [COORD, MASTER] };
  live = await startLiveApp(
    members,
    { TRIMBLE_CLIENT_ID: "c", TRIMBLE_CLIENT_SECRET: "s", TRIMBLE_TECH_ACCOUNT_REFRESH_TOKEN: "r1", CRON_SECRET: SECRET, GMAIL_USER: "app@x.co", GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop" },
    ({ url, method, email, init }) => {
      if (method === "GET" && url.pathname.endsWith("/projects/p1/users")) {
        return Response.json([COORD, LECTOR].map((e) => ({ id: `id-${e}`, email: e, status: "ACTIVE" })));
      }
      if (method === "POST" && url.pathname.endsWith("/todos")) {
        todos.push({ email, host: url.host, ...JSON.parse(init.body) });
        return Response.json({ id: `todo-${todos.length}` });
      }
      return undefined;
    }
  );
  const { setMailSender } = await import("../src/services/gmailMailer");
  const { setWebhookPost } = await import("../src/services/webhookSender");
  setMailSender(async (mail) => {
    const error = mailError?.(mail.to);
    if (error) throw error;
    mails.push(mail);
  });
  setWebhookPost(async (url, body) => {
    hooks.push({ url, body: JSON.parse(body) });
    return hookStatus;
  });
  await live.db.exec(`
    INSERT INTO company_licenses (id, company_name, contact_email, plan_code, max_projects, starts_at, expires_at) VALUES
      ('00000000-0000-0000-0000-0000000000aa', 'X', 'x@x.co', 'EMPRESA', 5, NOW() - INTERVAL '1 year', NOW() + INTERVAL '1 year'),
      ('00000000-0000-0000-0000-0000000000bb', 'Y', 'y@x.co', 'EMPRESA', 5, NOW() - INTERVAL '2 years', NOW() - INTERVAL '1 day');
    INSERT INTO authorized_projects (trimble_project_id, project_name, license_id, authorized_by) VALUES
      ('p1', 'Torre <1>', '00000000-0000-0000-0000-0000000000aa', 'x'), ('p2', 'Vencido', '00000000-0000-0000-0000-0000000000bb', 'x'),
      ('p3', 'Otro', '00000000-0000-0000-0000-0000000000aa', 'x');
    INSERT INTO project_disciplines (trimble_project_id, code, name) VALUES ('p1', 'EST', 'Estructura');
    INSERT INTO project_user_roles (trimble_project_id, user_email, role_code, allowed_disciplines, assigned_by)
      SELECT p, '${COORD}', 'COORDINADOR_BIM', '{}', 'x' FROM unnest(ARRAY['p1','p2','p3']) p;
    INSERT INTO checklist_items (id, trimble_project_id, discipline, title, description, source_type, status) VALUES
      ('10000000-0000-0000-0000-000000000001', 'p1', 'EST', 'Viga <V-1> sin apoyo', 'x', 'MANUAL', 'OBSERVACION');
  `);
});
after(() => live.stop());
beforeEach(async () => {
  mails = []; hooks = []; todos = []; mailError = null; hookStatus = 200;
  await live.db.exec("DELETE FROM notification_logs; DELETE FROM notification_rules;");
});

const base = { name: "Hallazgos", channel: "GMAIL", eventType: "HALLAZGOS_ABIERTOS", recipients: [COORD] };
const create = (body: unknown = {}, email = COORD, project = "p1") =>
  live.call(`/notifications/${project}/rules`, email, "POST", { ...base, ...(body as object) });
const cron = (auth: string | null = `Bearer ${SECRET}`) =>
  live.call("/notifications/dispatch-cron", null, "GET", undefined, auth ? { Authorization: auth } : {});
const nextDay = () => live.db.exec("UPDATE notification_rules SET last_run_at = last_run_at - INTERVAL '1 day'");
const logs = async () => (await live.call("/notifications/p1", COORD)).body.logs;

test("solo el coordinador administra reglas y solo escribe a miembros del proyecto", async () => {
  assert.equal((await create({}, LECTOR)).status, 403);
  assert.equal((await live.call("/notifications/p1", LECTOR)).status, 403);
  assert.equal((await create({ recipients: ["ajeno@y.co"] })).body.error.code, "NOT_A_MEMBER");
  for (const bad of [
    { name: " " }, { channel: "SMS" }, { eventType: "OTRO" }, { recipients: [] }, { recipients: ["a@x.co\nBcc: z@z.co"] },
    { weekdays: [] }, { weekdays: [8] }, { conditions: { daysBefore: -1 } }, { conditions: { disciplines: ["NOEXISTE"] } },
    { channel: "WEBHOOK", webhookUrl: "http://chat.example.com/x" },
  ]) {
    const res = await create(bad);
    assert.equal(res.status, 400, JSON.stringify(bad));
  }

  const { rule } = (await create()).body;
  const path = `/notifications/p1/rules/${rule.id}`;
  const paused = await live.call(path, COORD, "PATCH", { isActive: false });
  assert.deepEqual([paused.body.rule.isActive, paused.body.rule.name, paused.body.rule.recipients], [false, "Hallazgos", [COORD]]);
  assert.equal((await live.call(`/notifications/p3/rules/${rule.id}`, COORD, "DELETE")).status, 404);
  assert.equal((await live.call(path, COORD, "DELETE")).status, 200);
  assert.equal((await live.call("/notifications/p1", COORD)).body.rules.length, 0);
});

test("la tarea automática exige su clave", async () => {
  await create();
  for (const auth of [null, "Bearer otra", SECRET, `Bearer t:${COORD}`]) assert.equal((await cron(auth)).status, 401);
  assert.equal(mails.length, 0);
});

test("avisa una vez, no repite lo que no cambió y vuelve a avisar si cambia", async () => {
  await create({ recipients: [COORD, LECTOR] });
  const first = await cron();
  assert.deepEqual([first.status, first.body.reviewed, first.body.sent, first.body.failed], [200, 1, 2, 0], JSON.stringify(first.body));
  assert.deepEqual(mails.map((m) => m.to), [COORD, LECTOR]);
  assert.match(mails[0].subject, /Torre <1>: 1 hallazgo abierto/);
  assert.ok(mails[0].html.includes("Viga &lt;V-1&gt; sin apoyo") && !mails[0].html.includes("<V-1>"));

  assert.equal((await cron()).body.reviewed, 0);
  await nextDay();
  assert.deepEqual((({ sent, unchanged }) => [sent, unchanged])((await cron()).body), [0, 2]);

  await live.db.exec(`INSERT INTO checklist_items (trimble_project_id, discipline, title, description, source_type, status)
    VALUES ('p1', 'EST', 'Otra', 'x', 'MANUAL', 'OBSERVACION')`);
  await nextDay();
  assert.equal((await cron()).body.sent, 2);
  await live.db.exec("DELETE FROM checklist_items WHERE title = 'Otra'");
});

test("un fallo queda registrado sin secretos, no frena a los demás y se reintenta otro día", async () => {
  await create({ recipients: [COORD, LECTOR] });
  mailError = (to) => (to === COORD ? Object.assign(new Error(`535 login ${PASSWORD}`), { code: "EAUTH" }) : null);
  assert.deepEqual((({ sent, failed }) => [sent, failed])((await cron()).body), [1, 1]);
  const failed = (await logs()).find((l: any) => l.status === "ERROR");
  assert.equal(failed.recipient, COORD);
  assert.match(failed.errorMessage, /contraseña de aplicación/);
  assert.ok(!JSON.stringify(await logs()).includes(PASSWORD));
  mailError = null;
  await nextDay();
  await cron();
  assert.deepEqual(mails.map((m) => m.to), [LECTOR, COORD]);
});

test("webhook y To-Do", async () => {
  await create({ channel: "WEBHOOK", webhookUrl: HOOK });
  await create({ channel: "TODO", recipients: [LECTOR] });
  hookStatus = 500;
  const { body } = await cron();
  assert.deepEqual([body.sent, body.failed], [1, 1], JSON.stringify(body));
  assert.equal(hooks[0].url, HOOK);
  assert.match(hooks[0].body.text, /1 hallazgo abierto/);
  // La dirección completa del webhook sirve de clave: no va al registro
  const log = (await logs()).find((l: any) => l.channel === "WEBHOOK");
  assert.deepEqual([log.recipient, log.errorMessage], ["chat.example.com", "El webhook respondió 500."]);
  assert.deepEqual([todos[0].email, todos[0].host, todos[0].projectId], [MASTER, "app21.connect.trimble.com", "p1"]);
  assert.deepEqual(todos[0].assignees, [{ id: `id-${LECTOR}`, type: "USER" }]);
});

test("omite días no programados, reglas pausadas y proyectos sin licencia", async () => {
  const { today } = await import("../src/services/reportSnapshots");
  const weekday = new Date(`${today()}T00:00:00Z`).getUTCDay() || 7;
  await create({ weekdays: [(weekday % 7) + 1] });
  await create({ isActive: false });
  await live.db.exec(`INSERT INTO notification_rules (trimble_project_id, name, channel, event_type, recipients, created_by)
    VALUES ('p2', 'x', 'GMAIL', 'RESUMEN_AVANCE', '{${COORD}}', 'x')`);
  const { body } = await cron();
  assert.deepEqual([body.reviewed, body.sent, body.unlicensed], [0, 0, 1]);
});

test("la prueba solo le llega a quien la pide y no cuenta como aviso", async () => {
  const { rule } = (await create({ recipients: [LECTOR] })).body;
  const res = await live.call(`/notifications/p1/rules/${rule.id}/test`, COORD, "POST");
  assert.deepEqual([res.body.ok, mails.length, mails[0].to], [true, 1, COORD]);
  assert.match(mails[0].subject, /^\[Prueba\]/);
  assert.equal((await cron()).body.sent, 1);
  assert.equal(mails[1].to, LECTOR);
});

test("hitos y avance: cuándo avisan", async () => {
  const { evaluateRule } = await import("../src/services/notificationRules");
  const milestone = (dueDate: string, status = "EN_CURSO") => ({
    id: "m", name: "Básico", dueDate, status, order: 1, gateMinPercent: 90, isGateLocked: false,
  });
  const data = (milestones: any[]): any => ({
    projectName: "P", cutDate: "2027-01-25", milestones, checklist: [], changes: [],
    disciplines: [
      { code: "EST", name: "Estructura", percent: 95, designPercent: 95, modelPercent: 95 },
      { code: "GAS", name: "Gas", percent: null, designPercent: null, modelPercent: null },
    ],
  });
  const goal = (dueDate: string, status?: string) =>
    evaluateRule({ eventType: "HITO_PROXIMO", conditions: {} }, data([milestone(dueDate, status)]))?.subject;
  assert.equal(goal("2027-01-30"), "P: Básico vence en 5 días");
  assert.equal(goal("2027-01-31"), undefined);
  assert.equal(goal("2027-01-25"), "P: Básico vence hoy");
  assert.equal(goal("2027-01-24"), "P: Básico venció hace 1 día");
  assert.equal(goal("2027-01-30", "COMPLETADO"), undefined);
  const low = evaluateRule({ eventType: "AVANCE_BAJO", conditions: {} }, data([milestone("2027-03-01")]))!;
  assert.deepEqual(low.lines, ["Gas: sin ítems (D sin ítems, M sin ítems)."]);
});

test("el webhook no puede apuntar a la red interna", async () => {
  const { isPublicAddress, parseWebhookUrl } = await import("../src/services/webhookSender");
  for (const bad of ["https://127.0.0.1/", "https://[::1]/", "https://localhost/", "https://2130706433/", "https://u:p@a.co/", "https://a.co:8443/", "ftp://a.co/", 5]) {
    assert.throws(() => parseWebhookUrl(bad), String(bad));
  }
  for (const ip of ["10.1.1.1", "169.254.169.254", "192.168.0.1", "172.20.0.1", "100.64.0.1", "::1", "::ffff:10.0.0.1", "fd00::1", "2002:0a00:0001::", "64:ff9b::a00:1"]) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  assert.ok(isPublicAddress("8.8.8.8") && isPublicAddress("2606:4700::1111"));
});
