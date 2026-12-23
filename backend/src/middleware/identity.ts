import { createHash } from "node:crypto";
import { Request, RequestHandler } from "express";
import { env, TRIMBLE_API_HOSTS } from "../config/env";
import { AppError, asyncHandler } from "./errorHandler";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      userEmail: string;
      trimbleToken?: string;
    }
  }
}

const CACHE_MS = 5 * 60_000;
const MAX_ENTRIES = 1000;
const cache = new Map<string, { value: string; expiresAt: number }>();

const hash = (text: string) => createHash("sha256").update(text).digest("hex");

/** Only successful answers are cached, and the token itself is never kept. */
async function cachedAnswer(key: string, load: () => Promise<string>): Promise<string> {
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  const value = await load();
  if (cache.size >= MAX_ENTRIES) cache.clear();
  cache.set(key, { value, expiresAt: Date.now() + CACHE_MS });
  return value;
}

async function trimbleGet(url: string, token: string): Promise<Response> {
  try {
    return await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new AppError(502, "TRIMBLE_UNAVAILABLE", "No se pudo contactar a Trimble Connect.");
  }
}

const unauthenticated = () =>
  new AppError(401, "UNAUTHENTICATED", "Autoriza el acceso de la extensión en Trimble Connect para continuar.");

/**
 * El correo sale del token de Trimble del propio usuario (GET /users/me). La
 * cabecera x-user-email solo vale en modo demo.
 */
export const identify: RequestHandler = asyncHandler(async (req, _res, next) => {
  if (env.demoMode) {
    req.userEmail = (req.header("x-user-email") || "").toLowerCase();
    return next();
  }
  const token = /^Bearer (\S+)$/i.exec(req.header("authorization") || "")?.[1];
  if (!token) throw unauthenticated();

  req.userEmail = await cachedAnswer(`user:${hash(token)}`, async () => {
    const res = await trimbleGet(`${TRIMBLE_API_HOSTS[0]}/users/me`, token);
    if (res.status === 401 || res.status === 403) throw unauthenticated();
    if (!res.ok) throw new AppError(502, "TRIMBLE_UNAVAILABLE", "Trimble Connect no pudo identificar al usuario.");
    const user = (await res.json().catch(() => null)) as { email?: string } | null;
    if (!user?.email) throw unauthenticated();
    return user.email.toLowerCase();
  });
  req.trimbleToken = token;
  next();
});

export async function assertProjectMember(req: Request, projectId: string): Promise<void> {
  if (!env.demoMode) await findProjectHost(req, projectId);
}

/**
 * Comprueba con el token del usuario que pertenece al proyecto y devuelve la
 * API de la región donde está.
 */
export async function findProjectHost(req: Request, projectId: string): Promise<string> {
  if (!req.trimbleToken) throw unauthenticated();
  return findHostWithToken(req.trimbleToken, projectId);
}

export async function findHostWithToken(token: string, projectId: string): Promise<string> {
  return cachedAnswer(`member:${hash(token)}:${projectId}`, async () => {
    const answers = await Promise.allSettled(
      TRIMBLE_API_HOSTS.map((host) => trimbleGet(`${host}/projects/${encodeURIComponent(projectId)}`, token))
    );
    const host = TRIMBLE_API_HOSTS.find((_, i) => {
      const answer = answers[i];
      return answer.status === "fulfilled" && answer.value.ok;
    });
    if (host) return host;
    const responses = answers.flatMap((a) => (a.status === "fulfilled" ? [a.value] : []));
    if (responses.length < answers.length || responses.some((r) => r.status >= 500)) {
      throw new AppError(502, "TRIMBLE_UNAVAILABLE", "No se pudo comprobar tu acceso al proyecto en Trimble.");
    }
    throw new AppError(403, "FORBIDDEN", "No tienes acceso a este proyecto en Trimble Connect.");
  });
}

export function isSuperAdmin(email: string): boolean {
  return email !== "" && env.superAdminEmails.includes(email.toLowerCase());
}

export const superAdminGuard: RequestHandler = (req, _res, next) => {
  next(isSuperAdmin(req.userEmail) ? undefined : new AppError(403, "FORBIDDEN", "Acceso exclusivo del Super Admin."));
};
