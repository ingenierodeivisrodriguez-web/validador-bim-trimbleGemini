import assert from "node:assert/strict";
import { AddressInfo } from "node:net";
import { test } from "node:test";

test("en demostración las alertas se simulan y nada sale", async () => {
  Object.assign(process.env, { VERCEL: "1", DEMO_MODE: "true", CRON_SECRET: "clave-de-prueba-larga-0001" });
  const { default: app } = await import("../src/index");
  const { setMailSender } = await import("../src/services/gmailMailer");
  const { setWebhookPost } = await import("../src/services/webhookSender");
  const forbidden = async () => assert.fail("no debe enviar nada");
  setMailSender(forbidden);
  setWebhookPost(forbidden);
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/notifications`;
  try {
    const cron = await fetch(`${base}/dispatch-cron`, { headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` } });
    const summary = (await cron.json()) as any;
    assert.deepEqual([cron.status, summary.simulated, summary.failed, summary.broken], [200, true, 0, 0]);
    const list = (await (await fetch(`${base}/demo`)).json()) as any;
    assert.equal(list.rules.length, 4);
    const hook = await fetch(`${base}/demo/rules/regla-4/test`, { method: "POST" });
    assert.deepEqual(await hook.json(), { ok: true, error: null, simulated: true });
  } finally {
    server.close();
  }
});
