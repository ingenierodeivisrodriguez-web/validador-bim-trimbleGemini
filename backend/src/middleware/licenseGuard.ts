import { Request, RequestHandler } from "express";
import { env } from "../config/env";
import { getLicenseFromDb } from "../services/db";
import { AppError, asyncHandler } from "./errorHandler";

export async function assertActiveLicense(projectId: string): Promise<void> {
  if (env.demoMode) return;
  const license = await getLicenseFromDb(projectId);
  const inactive = (reason: string, message: string) =>
    new AppError(403, "LICENSE_INACTIVE", message, { reason });

  if (!license || !license.projectActive) {
    throw inactive("PROJECT_NOT_AUTHORIZED", "Este proyecto no está habilitado para usar el Validador BIM.");
  }
  if (license.expired) throw inactive("LICENSE_EXPIRED", "La licencia de este proyecto está vencida.");
  if (license.status !== "ACTIVA" || !license.started) {
    throw inactive("LICENSE_NOT_ACTIVE", "La licencia de este proyecto no está activa.");
  }
}

/** Rutas que llevan el proyecto en la URL. */
export const licenseGuard: RequestHandler = asyncHandler(async (req: Request, _res, next) => {
  await assertActiveLicense(req.params.projectId);
  next();
});
