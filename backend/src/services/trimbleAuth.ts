import { env } from "../config/env";
import { Discipline, UserRole } from "../types/validator";

interface TrimbleTokenResponse {
  access_token: string;
  expires_in: number;
}

let cachedToken: { token: string; expiresAt: number } | null = null;

/**
 * Obtiene un Access Token válido usando la Cuenta Técnica Maestra (OAuth2 Refresh Token).
 * Se ejecuta exclusivamente en el servidor para no exponer llaves en el navegador.
 */
export async function getMasterTechnicalAccessToken(): Promise<string> {
  if (env.demoMode) {
    return "demo-master-token";
  }

  const now = Date.now();
  if (cachedToken && cachedToken.expiresAt > now + 60_000) {
    return cachedToken.token;
  }

  const basicAuth = Buffer.from(
    `${env.trimbleClientId}:${env.trimbleClientSecret}`
  ).toString("base64");

  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: env.trimbleTechRefreshToken,
  });

  const response = await fetch("https://id.trimble.com/oauth/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${basicAuth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: body.toString(),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(
      `Error al autenticar la Cuenta Técnica Maestra en Trimble Identity (${response.status}): ${errorText}`
    );
  }

  const data = (await response.json()) as TrimbleTokenResponse;
  cachedToken = {
    token: data.access_token,
    expiresAt: now + data.expires_in * 1000,
  };
  return data.access_token;
}

/**
 * Reglas de autorización por rol configurado en la cuenta técnica maestra.
 */
export function canUserEditDiscipline(role: UserRole, discipline: Discipline): boolean {
  if (role === "COORDINADOR_BIM") return true;
  if (role === "LECTOR_GERENCIA") return false;
  if (role === "DISENADOR_ARQ") return discipline === "ARQUITECTURA";
  if (role === "DISENADOR_EST") return discipline === "ESTRUCTURA";
  if (role === "DISENADOR_MEP") return discipline === "MEP";
  return false;
}

export function canUserApproveMilestone(role: UserRole): boolean {
  return role === "COORDINADOR_BIM";
}
