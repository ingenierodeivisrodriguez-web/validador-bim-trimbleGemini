import { readApiError } from "./apiError";
import type { UserRole } from "../types";

export const API_BASE =
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE ||
  "http://localhost:4000/api";

let accessToken: string | null = null;
let demoIdentity: Record<string, string> = {};

export function setApiToken(token: string) {
  accessToken = token;
}

export const getApiToken = () => accessToken;

/** El servidor solo lee estas cabeceras en modo demostración; con datos reales usa el token. */
export function setDemoIdentity(email: string, role: UserRole) {
  demoIdentity = { "x-user-email": email, "x-user-role": role };
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null, readonly details: any) {
    super(message);
  }
}

async function send(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers({ ...demoIdentity, ...(init.headers as Record<string, string>) });
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  const res = await fetch(`${API_BASE}${path}`, { ...init, headers }).catch(() => {
    throw new ApiError("No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.", 0, "NETWORK", null);
  });
  if (res.ok) return res;
  const body = await res.json().catch(() => null);
  throw new ApiError(
    readApiError(body) || `El servidor respondió ${res.status}.`, res.status, body?.error?.code ?? null, body?.error?.details ?? null
  );
}

/** Llama al servidor con el token de Trimble del usuario, que es quien lo identifica. */
export async function api<T = any>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await send(path, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
  });
  return res.json();
}

export async function isDemoServer(): Promise<boolean> {
  const res = await fetch(`${API_BASE.replace(/\/api\/?$/, "")}/health`).catch(() => null);
  return res?.ok ? (await res.json()).demoMode === true : false;
}

/** Un enlace normal no puede enviar el token, por eso el informe se pide y se guarda aquí. */
export async function downloadReport(
  projectId: string, kind: "pdf" | "excel", options: { sections?: string[]; snapshotId?: string; date?: string } = {}
) {
  const query = new URLSearchParams();
  if (options.sections) query.set("sections", options.sections.join(","));
  if (options.snapshotId) query.set("snapshotId", options.snapshotId);
  const res = await send(`/reports/${encodeURIComponent(projectId)}/${kind}?${query}`);
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = `Informe-BIM-${projectId}${options.date ? `-${options.date}` : ""}.${kind === "pdf" ? "pdf" : "xlsx"}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
