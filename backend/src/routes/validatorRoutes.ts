import { Router } from "express";
import { env } from "../config/env";
import {
  demoChanges,
  demoChecklist,
  demoDisciplines,
  demoMilestones,
} from "../demo/demoData";
import { syncDemoMilestones } from "../demo/demoPlanning";
import { getUserAccess, requireOwnerProject } from "../middleware/access";
import { AppError, asyncHandler } from "../middleware/errorHandler";
import { licenseGuard } from "../middleware/licenseGuard";
import {
  getChecklistDiscipline,
  getChecklistFromDb,
  getDbPool,
  getDisciplinesFromDb,
  getMilestonesFromDb,
  updateChecklistStatusInDb,
  withGate,
  withTransaction,
  writeAuditLog,
} from "../services/db";
import { buildDashboardData } from "../services/dashboardService";
import { syncMilestones } from "../services/planningService";
import { calculateProgress, evaluateGate } from "../services/progressService";
import {
  canUserApproveMilestone,
  canUserEditDiscipline,
} from "../services/trimbleAuth";
import { ChecklistItem, ProjectProgress } from "../types/validator";

export const validatorRouter = Router();

function assertGateOpen(progress: ProjectProgress, gateMinPercent: number) {
  const gate = evaluateGate(progress, gateMinPercent);
  if (gate.blocked) {
    throw new AppError(409, "GATE_BLOCKED", `Candado de calidad activo. ${gate.reason}.`, gate.details);
  }
}

validatorRouter.get("/dashboard/:projectId", licenseGuard, asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  return res.json(await buildDashboardData(projectId, req.userEmail, await getUserAccess(req, projectId)));
}));

validatorRouter.patch("/checklist/:itemId", asyncHandler(async (req, res) => {
  const { itemId } = req.params;
  const { status } = req.body as { status?: ChecklistItem["status"] };
  if (!status || !["CUMPLE", "OBSERVACION", "PENDIENTE"].includes(status)) {
    throw new AppError(400, "VALIDATION_ERROR", "Estado inválido.");
  }

  const demoItem = env.demoMode ? demoChecklist.find((i) => i.id === itemId) : undefined;
  if (env.demoMode && !demoItem) throw new AppError(404, "NOT_FOUND", "Ítem no encontrado.");
  const projectId = env.demoMode ? "" : await requireOwnerProject("checklist_items", itemId, "Ítem no encontrado.");
  const discipline = demoItem ? demoItem.discipline : (await getChecklistDiscipline(itemId)) ?? "";

  if (!canUserEditDiscipline(await getUserAccess(req, projectId), discipline)) {
    throw new AppError(403, "FORBIDDEN", `No tienes permiso para modificar ítems de ${discipline}.`);
  }
  if (demoItem) {
    demoItem.status = status;
    return res.json({ updated: demoItem });
  }
  const updated = await updateChecklistStatusInDb(itemId, status, req.userEmail);
  return res.json({ updated });
}));

validatorRouter.patch("/compare-versions/:changeId/revalidate", asyncHandler(async (req, res) => {
  const { changeId } = req.params;
  const projectId = env.demoMode ? "" : await requireOwnerProject("model_changes", changeId, "Cambio no encontrado.");
  if ((await getUserAccess(req, projectId)).role !== "COORDINADOR_BIM") {
    throw new AppError(403, "FORBIDDEN", "Solo el Coordinador BIM puede revalidar cambios.");
  }
  if (env.demoMode) {
    const change = demoChanges.find((c) => c.id === changeId);
    if (!change) throw new AppError(404, "NOT_FOUND", "Cambio no encontrado.");
    change.revalidated = true;
    return res.json({ updated: change });
  }
  const result = await getDbPool().query(
    `UPDATE public.model_changes
     SET revalidated = TRUE, revalidated_by = $2, revalidated_at = NOW()
     WHERE id = $1 RETURNING *`,
    [changeId, req.userEmail]
  );
  return res.json({ updated: result.rows[0] });
}));

validatorRouter.post("/milestones/:id/approve", asyncHandler(async (req, res) => {
  const { id } = req.params;
  const projectId = env.demoMode ? "" : await requireOwnerProject("milestones", id, "Hito no encontrado.");
  if (!canUserApproveMilestone((await getUserAccess(req, projectId)).role)) {
    throw new AppError(403, "FORBIDDEN", "Solo el Coordinador BIM puede aprobar hitos.");
  }
  if (env.demoMode) {
    const milestone = demoMilestones.find((m) => m.id === id);
    if (!milestone) throw new AppError(404, "NOT_FOUND", "Hito no encontrado.");
    const progress = calculateProgress(demoDisciplines.filter((d) => d.isActive), demoChecklist);
    if (milestone.status !== "COMPLETADO") assertGateOpen(progress, milestone.gateMinPercent);
    milestone.status = "COMPLETADO";
    syncDemoMilestones();
    return res.json({ approved: withGate(milestone, progress) });
  }

  const [disciplines, checklist] = await Promise.all([
    getDisciplinesFromDb(projectId),
    getChecklistFromDb(projectId),
  ]);
  const progress = calculateProgress(disciplines, checklist);
  const milestone = (await getMilestonesFromDb(projectId, progress)).find((m) => m.id === id);
  if (!milestone) throw new AppError(404, "NOT_FOUND", "Hito no encontrado.");
  if (milestone.status === "COMPLETADO") return res.json({ approved: milestone });
  assertGateOpen(progress, milestone.gateMinPercent);

  await withTransaction(async (db) => {
    await db.query(
      `UPDATE public.milestones SET status = 'COMPLETADO', approved_by = $2, approved_at = NOW() WHERE id = $1`,
      [id, req.userEmail]
    );
    await syncMilestones(db, projectId);
  });
  await writeAuditLog(projectId, req.userEmail, "APROBAR_HITO", {
    milestoneId: id,
    globalPercent: progress.globalPercent,
  });
  return res.json({ approved: withGate({ ...milestone, status: "COMPLETADO" }, progress) });
}));
