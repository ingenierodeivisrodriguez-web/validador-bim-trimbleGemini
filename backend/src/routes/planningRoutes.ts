import { Request, Router } from "express";
import { env } from "../config/env";
import { demoPlanningStore } from "../demo/demoPlanning";
import { demoProjectAdminStore } from "../demo/demoProjectAdmin";
import { coordinatorGuard } from "../middleware/access";
import { AppError, asyncHandler } from "../middleware/errorHandler";
import { licenseGuard } from "../middleware/licenseGuard";
import { missingInitialDisciplines } from "../services/initialDisciplines";
import { parseChecklistChanges, parseMilestoneChanges, requireAll } from "../services/planningRules";
import { dbPlanningStore } from "../services/planningService";
import { dbProjectAdminStore } from "../services/projectAdminService";
import { ChecklistInput, MilestoneInput } from "../types/planning";

/** Lo que arma el Coordinador BIM en un proyecto nuevo: disciplinas iniciales, hitos y checklist. */
export const planningRouter = Router();
const store = () => (env.demoMode ? demoPlanningStore : dbPlanningStore);
const adminStore = () => (env.demoMode ? demoProjectAdminStore : dbProjectAdminStore);
const guards = [licenseGuard, coordinatorGuard];

function requireChanges<T extends object>(changes: T): T {
  if (Object.keys(changes).length === 0) throw new AppError(400, "VALIDATION_ERROR", "No hay cambios para guardar.");
  return changes;
}
const itemChanges = async (req: Request) =>
  parseChecklistChanges(req.body ?? {}, (await adminStore().listDisciplines(req.params.projectId)).map((d) => d.code));

/** Solo agrega las que faltan: no toca las que ya existen. */
planningRouter.post("/admin/:projectId/disciplines/initial", guards, asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const missing = missingInitialDisciplines(await adminStore().listDisciplines(projectId));
  for (const discipline of missing) await adminStore().createDiscipline(projectId, discipline, req.userEmail);
  return res.status(201).json({ created: missing.map((d) => d.code) });
}));

planningRouter.post("/admin/:projectId/milestones", guards, asyncHandler(async (req, res) => {
  const input = requireAll<MilestoneInput>(parseMilestoneChanges(req.body ?? {}), ["name", "gateMinPercent", "dueDate"]);
  return res.status(201).json({ milestone: await store().createMilestone(req.params.projectId, input, req.userEmail) });
}));

planningRouter.patch("/admin/:projectId/milestones/:id", guards, asyncHandler(async (req, res) => {
  const changes = requireChanges(parseMilestoneChanges(req.body ?? {}));
  return res.json({ milestone: await store().updateMilestone(req.params.projectId, req.params.id, changes, req.userEmail) });
}));

planningRouter.delete("/admin/:projectId/milestones/:id", guards, asyncHandler(async (req, res) => {
  await store().deleteMilestone(req.params.projectId, req.params.id, req.userEmail);
  return res.json({ deleted: req.params.id });
}));

planningRouter.post("/admin/:projectId/checklist", guards, asyncHandler(async (req, res) => {
  const input = requireAll<ChecklistInput>(
    { description: "", weight: 1, ...(await itemChanges(req)) }, ["discipline", "title", "validationScope"]
  );
  return res.status(201).json({ item: await store().createItem(req.params.projectId, input, req.userEmail) });
}));

planningRouter.patch("/admin/:projectId/checklist/:id", guards, asyncHandler(async (req, res) => {
  const changes = requireChanges(await itemChanges(req));
  return res.json({ item: await store().updateItem(req.params.projectId, req.params.id, changes, req.userEmail) });
}));

planningRouter.delete("/admin/:projectId/checklist/:id", guards, asyncHandler(async (req, res) => {
  await store().deleteItem(req.params.projectId, req.params.id, req.userEmail);
  return res.json({ deleted: req.params.id });
}));
