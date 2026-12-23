import { Request } from "express";
import { env } from "../config/env";
import { demoRoles } from "../demo/demoData";
import { getOwnerProjectId, getUserAccessFromDb } from "../services/db";
import { USER_ROLES, UserAccess, UserRole } from "../types/validator";
import { AppError, asyncHandler } from "./errorHandler";
import { assertProjectMember } from "./identity";
import { assertActiveLicense } from "./licenseGuard";

export const isUserRole = (value: unknown): value is UserRole => USER_ROLES.includes(value as UserRole);

/**
 * En producción el rol sale de la base de datos. La cabecera x-user-role solo
 * vale en modo demo, donde la pantalla trae un simulador de rol.
 */
export async function getUserAccess(req: Request, projectId: string): Promise<UserAccess> {
  if (!env.demoMode) {
    const assigned = await getUserAccessFromDb(projectId, req.userEmail);
    if (assigned && !assigned.isActive) {
      throw new AppError(403, "ACCESS_DISABLED", "El Coordinador BIM desactivó tu acceso a este proyecto.");
    }
    if (assigned) return assigned;
    // Usuarios ilimitados: sin rol asignado entra como lector quien esté en el proyecto de Trimble
    await assertProjectMember(req, projectId);
    return { role: "LECTOR_GERENCIA", allowedDisciplines: [] };
  }
  const header = req.header("x-user-role");
  const role = header === undefined ? "COORDINADOR_BIM" : isUserRole(header) ? header : "LECTOR_GERENCIA";
  const own = demoRoles.find((r) => r.user_email === req.userEmail && r.role_code === "DISENADOR");
  return { role, allowedDisciplines: own?.allowed_disciplines ?? ["ESTRUCTURA"] };
}

/** Proyecto dueño de un registro, con su licencia ya validada. */
export async function requireOwnerProject(
  table: Parameters<typeof getOwnerProjectId>[0],
  id: string,
  notFoundMessage: string
): Promise<string> {
  const projectId = await getOwnerProjectId(table, id);
  if (!projectId) throw new AppError(404, "NOT_FOUND", notFoundMessage);
  await assertActiveLicense(projectId);
  return projectId;
}

/** Rutas con :projectId que puede leer cualquier miembro del proyecto. */
export const accessGuard = asyncHandler(async (req, _res, next) => {
  await getUserAccess(req, req.params.projectId);
  next();
});

/** Rutas con :projectId exclusivas del Coordinador BIM. */
export const coordinatorGuard = asyncHandler(async (req, _res, next) => {
  if ((await getUserAccess(req, req.params.projectId)).role !== "COORDINADOR_BIM") {
    throw new AppError(403, "FORBIDDEN", "Solo el Coordinador BIM puede administrar el proyecto.");
  }
  next();
});
