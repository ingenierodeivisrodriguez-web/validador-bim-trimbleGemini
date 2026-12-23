import { env } from "../config/env";
import { AppError } from "../middleware/errorHandler";
import { getDbPool } from "./db";
import { createTokenManager } from "./tokenManager";
import { UserAccess, UserRole } from "../types/validator";

let getAccessToken: (() => Promise<string>) | null = null;

/**
 * Obtiene un Access Token válido de la Cuenta Técnica Maestra. El refresh_token
 * rota y se guarda en oauth_tokens; solo se usa en el servidor.
 */
export async function getMasterTechnicalAccessToken(): Promise<string> {
  if (env.demoMode) {
    return "demo-master-token";
  }
  if (!env.trimbleClientId || !env.trimbleClientSecret || !env.trimbleTechRefreshToken) {
    throw new AppError(503, "TRIMBLE_NOT_CONFIGURED", "La Cuenta Técnica Maestra no está configurada en el servidor.");
  }
  getAccessToken ??= createTokenManager({
    connect: () => getDbPool().connect(),
    clientId: env.trimbleClientId,
    clientSecret: env.trimbleClientSecret,
    seedRefreshToken: env.trimbleTechRefreshToken,
  });
  return getAccessToken();
}

export function canUserEditDiscipline(access: UserAccess, discipline: string): boolean {
  if (access.role === "COORDINADOR_BIM") return true;
  return access.role === "DISENADOR" && access.allowedDisciplines.includes(discipline);
}

export function canUserApproveMilestone(role: UserRole): boolean {
  return role === "COORDINADOR_BIM";
}
