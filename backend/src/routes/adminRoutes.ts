import { Router } from "express";
import { env } from "../config/env";
import { demoProjectAdminStore } from "../demo/demoProjectAdmin";
import { accessGuard, coordinatorGuard } from "../middleware/access";
import { AppError, asyncHandler } from "../middleware/errorHandler";
import { licenseGuard } from "../middleware/licenseGuard";
import { missingInitialDisciplines } from "../services/initialDisciplines";
import { parseCode, parseDisciplineChanges, parseRole } from "../services/projectAdminRules";
import { dbProjectAdminStore } from "../services/projectAdminService";
import { getMasterTechnicalAccessToken } from "../services/trimbleAuth";

export const adminRouter = Router();
const store = () => (env.demoMode ? demoProjectAdminStore : dbProjectAdminStore);
const invalid = (message: string) => new AppError(400, "VALIDATION_ERROR", message);

adminRouter.get("/admin/:projectId", licenseGuard, accessGuard, asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const [disciplines, roles, folderRules] = await Promise.all([
    store().listDisciplines(projectId), store().listRoles(projectId), store().listFolderRules(projectId),
  ]);
  const masterAccountStatus = env.demoMode ? "Conectada (Modo Demo)" : "Conectada (OAuth2)";
  const missingDisciplines = missingInitialDisciplines(disciplines).map(({ code, name }) => ({ code, name }));
  return res.json({ masterAccountStatus, disciplines, missingDisciplines, roles, folderRules });
}));

adminRouter.get("/admin/:projectId/test-master-connection", licenseGuard, accessGuard, asyncHandler(async (_req, res) => {
  await getMasterTechnicalAccessToken();
  return res.json({ ok: true, message: "Conexión exitosa con Cuenta Técnica Maestra." });
}));

adminRouter.post("/admin/:projectId/disciplines", licenseGuard, coordinatorGuard, asyncHandler(async (req, res) => {
  const body = req.body ?? {};
  const code = parseCode(body.code);
  const { name, ...changes } = parseDisciplineChanges(body);
  if (!name) throw invalid("El nombre de la disciplina es obligatorio.");
  const discipline = await store().createDiscipline(req.params.projectId, { code, name, ...changes }, req.userEmail);
  return res.status(201).json({ discipline });
}));

adminRouter.patch("/admin/:projectId/disciplines/:code", licenseGuard, coordinatorGuard, asyncHandler(async (req, res) => {
  const changes = parseDisciplineChanges(req.body ?? {});
  if (Object.keys(changes).length === 0) throw invalid("No hay cambios para guardar.");
  const discipline = await store().updateDiscipline(req.params.projectId, parseCode(req.params.code), changes, req.userEmail);
  return res.json({ discipline });
}));

adminRouter.delete("/admin/:projectId/disciplines/:code", licenseGuard, coordinatorGuard, asyncHandler(async (req, res) => {
  const code = parseCode(req.params.code);
  await store().deleteDiscipline(req.params.projectId, code, req.userEmail);
  return res.json({ deleted: code });
}));

adminRouter.post("/admin/:projectId/roles", licenseGuard, coordinatorGuard, asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const body = req.body ?? {};
  const email = typeof body.user_email === "string" ? body.user_email.trim().toLowerCase() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw invalid("Debes enviar un correo válido.");
  const known = (await store().listDisciplines(projectId)).map((d) => d.code);
  const saved = await store().saveRole(projectId, email, parseRole(body, undefined, known), req.userEmail);
  return res.json({ saved });
}));

adminRouter.patch("/admin/:projectId/roles/:roleId", licenseGuard, coordinatorGuard, asyncHandler(async (req, res) => {
  const { projectId, roleId } = req.params;
  const [roles, disciplines] = await Promise.all([store().listRoles(projectId), store().listDisciplines(projectId)]);
  const current = roles.find((r) => r.id === roleId);
  if (!current) throw new AppError(404, "NOT_FOUND", "Usuario no encontrado.");
  const role = parseRole(req.body ?? {}, current, disciplines.map((d) => d.code));
  return res.json({ saved: await store().saveRole(projectId, current.user_email, role, req.userEmail) });
}));
