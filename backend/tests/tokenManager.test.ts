import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { AppError } from "../src/middleware/errorHandler";
import { createTokenManager, TokenDbClient } from "../src/services/tokenManager";

let db: PGlite;
let sent: string[];
let clock: number;

// PGlite has one connection: this queue stands in for the row lock between instances.
let queue: Promise<void> = Promise.resolve();
async function connect(): Promise<TokenDbClient> {
  const previous = queue;
  let release!: () => void;
  queue = new Promise((resolve) => (release = resolve));
  await previous;
  return { query: (sql, params) => db.query(sql, params as any[]), release };
}

/** Fake Trimble: each refresh token works once and is replaced by the next. */
function fakeTrimble(options: { rotate?: boolean } = {}) {
  return (async (_url: unknown, init: RequestInit) => {
    const token = new URLSearchParams(String(init.body)).get("refresh_token")!;
    if (sent.includes(token) && options.rotate !== false) {
      return new Response(JSON.stringify({ error: "invalid_grant", leaked: token }), { status: 400 });
    }
    sent.push(token);
    return Response.json({
      access_token: `access-${sent.length}`,
      expires_in: 3600,
      ...(options.rotate === false ? {} : { refresh_token: `refresh-${sent.length}` }),
    });
  }) as typeof fetch;
}

const manager = (seed = "semilla", fetchFn = fakeTrimble()) =>
  createTokenManager({
    connect, fetchFn, now: () => clock, clientId: "id", clientSecret: "secreto", seedRefreshToken: seed,
  });

const stored = async () =>
  (await db.query<any>("SELECT refresh_token, access_token FROM oauth_tokens")).rows[0];

before(async () => {
  db = new PGlite();
  await db.exec(readFileSync(join(__dirname, "../../database/schema.sql"), "utf8"));
});
after(() => db.close());
beforeEach(async () => {
  sent = [];
  clock = Date.now();
  await db.exec("DELETE FROM oauth_tokens");
});

test("guarda el refresh_token nuevo y lo usa en la siguiente renovación", async () => {
  const get = manager();
  assert.equal(await get(), "access-1");
  assert.equal(await get(), "access-1");
  assert.equal((await stored()).refresh_token, "refresh-1");
  clock += 3600_000;
  assert.equal(await get(), "access-2");
  assert.deepEqual(sent, ["semilla", "refresh-1"]);
  assert.equal((await stored()).refresh_token, "refresh-2");
});

test("tras reiniciar el servidor usa lo guardado, no el token inicial ya gastado", async () => {
  await manager()();
  assert.equal(await manager()(), "access-1");
  clock += 3600_000;
  assert.equal(await manager()(), "access-2");
  assert.deepEqual(sent, ["semilla", "refresh-1"]);
});

test("peticiones simultáneas gastan el refresh_token una sola vez", async () => {
  const a = manager();
  const b = manager();
  assert.deepEqual(await Promise.all([a(), a(), b()]), ["access-1", "access-1", "access-1"]);
  assert.deepEqual(sent, ["semilla"]);
});

test("un token inicial nuevo en Vercel reemplaza al guardado", async () => {
  await manager()();
  assert.equal(await manager("semilla-nueva")(), "access-2");
  assert.deepEqual(sent, ["semilla", "semilla-nueva"]);
});

test("si Trimble no rota, conserva el refresh_token actual", async () => {
  await manager("semilla", fakeTrimble({ rotate: false }))();
  assert.equal((await stored()).refresh_token, "semilla");
});

test("un rechazo no filtra el token, no cambia lo guardado y permite reintentar", async () => {
  await manager()();
  const previous = await stored();
  clock += 3600_000;
  const failing = (async () => new Response("refresh-1 revocado", { status: 400 })) as typeof fetch;
  await assert.rejects(manager("semilla", failing)(), (err: AppError) => {
    assert.equal(err.code, "TRIMBLE_AUTH_FAILED");
    assert.doesNotMatch(err.message, /refresh-1|secreto/);
    return true;
  });
  assert.deepEqual(await stored(), previous);
  assert.equal(await manager()(), "access-2");
});
