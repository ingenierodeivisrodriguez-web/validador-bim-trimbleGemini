import { readFileSync } from "node:fs";
import { Server } from "node:http";
import { AddressInfo } from "node:net";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

/**
 * Servidor en modo real (DEMO_MODE=false) con PostgreSQL embebido y un Trimble
 * simulado: el token "t:correo" identifica a ese correo, y /projects/{id} solo
 * responde 200 a los correos de `members[id]`.
 */
export const MASTER = "maestra@x.co";

type TrimbleHandler = (request: { url: URL; method: string; email: string; init: any }) => Response | undefined;

export async function startLiveApp(
  members: Record<string, string[]>,
  extraEnv: Record<string, string> = {},
  trimble: TrimbleHandler = () => undefined
) {
  Object.assign(process.env, { VERCEL: "1", DEMO_MODE: "false", ...extraEnv });
  const db = new PGlite();
  await db.exec(readFileSync(join(__dirname, "../../database/schema.sql"), "utf8"));

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input);
    if (url.includes("//generativelanguage.googleapis.com/")) {
      return trimble({ url: new URL(url), method: init.method, email: "", init })!;
    }
    if (!url.includes(".trimble.com/")) return realFetch(input, init);
    // La Cuenta Técnica Maestra renueva su token
    if (url.includes("//id.trimble.com/")) {
      return Response.json({ access_token: `t:${MASTER}`, refresh_token: "r2", expires_in: 3600 });
    }
    if (url.includes("//subida.")) return trimble({ url: new URL(url), method: init.method, email: "", init })!;
    const email = /^Bearer t:(.+)$/.exec(init.headers.Authorization)?.[1];
    if (!email) return new Response("", { status: 401 });
    if (url.endsWith("/users/me")) return Response.json({ email });
    const custom = trimble({ url: new URL(url), method: init.method ?? "GET", email, init });
    if (custom) return custom;
    const project = url.split("/projects/")[1];
    // El proyecto vive solo en la región app21
    const ok = url.includes("//app21.") && members[project]?.includes(email.toLowerCase());
    return new Response("{}", { status: ok ? 200 : 404 });
  }) as typeof fetch;

  const { default: app } = await import("../src/index");
  const { setDbPool } = await import("../src/services/db");
  const query = (sql: string, params?: any[]) => db.query<any>(sql, params);
  setDbPool({ query, connect: async () => ({ query, release: () => undefined }) } as any);
  const server: Server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

  async function call(path: string, email: string | null, method = "GET", body?: unknown, headers = {}) {
    const res = await realFetch(base + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(email ? { Authorization: `Bearer t:${email}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  }
  async function download(path: string, email: string) {
    const res = await realFetch(base + path, { headers: { Authorization: `Bearer t:${email}` } });
    return { status: res.status, bytes: Buffer.from(await res.arrayBuffer()) };
  }
  const stop = async () => {
    globalThis.fetch = realFetch;
    server.close();
    await db.close();
  };
  return { db, call, download, stop };
}
