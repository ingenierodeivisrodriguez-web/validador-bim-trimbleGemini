import { Request, Router } from "express";
import { env } from "../config/env";
import { demoSnapshotStore } from "../demo/demoSnapshots";
import { accessGuard, coordinatorGuard, getUserAccess } from "../middleware/access";
import { AppError, asyncHandler } from "../middleware/errorHandler";
import { licenseGuard } from "../middleware/licenseGuard";
import { buildReportData } from "../services/dashboardService";
import { generateExecutiveExcelBuffer, generateExecutivePdfBuffer, ReportInput } from "../services/reportExport";
import { compareSnapshots, currentGoal, dbSnapshotStore, displayDate } from "../services/reportSnapshots";
import { REPORT_SECTIONS, ReportData, ReportSection, SnapshotStore } from "../types/report";

export const reportRouter = Router();

const invalid = (message: string) => new AppError(400, "VALIDATION_ERROR", message);

const currentReport = async (req: Request): Promise<ReportData> =>
  buildReportData(req.params.projectId, req.userEmail, await getUserAccess(req, req.params.projectId));

const storeFor = (req: Request): SnapshotStore =>
  env.demoMode ? demoSnapshotStore(() => currentReport(req)) : dbSnapshotStore;

/** Sin el parámetro salen todas. */
function parseSections(value: unknown): Set<ReportSection> {
  if (value === undefined) return new Set(REPORT_SECTIONS);
  const chosen = typeof value === "string" ? value.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean) : [];
  const valid = chosen.filter((s): s is ReportSection => (REPORT_SECTIONS as readonly string[]).includes(s));
  if (valid.length === 0 || valid.length < chosen.length) {
    throw invalid(`Elige al menos una sección válida: ${REPORT_SECTIONS.join(", ")}.`);
  }
  return new Set(valid);
}

/** Informe de hoy o, con snapshotId, el de un corte guardado. */
async function reportInput(req: Request): Promise<ReportInput> {
  const { projectId } = req.params;
  const sections = parseSections(req.query.sections);
  const { snapshotId } = req.query;
  const store = storeFor(req);
  let data: ReportData;
  if (snapshotId === undefined) data = await currentReport(req);
  else {
    const saved = typeof snapshotId === "string" ? await store.getReport(projectId, snapshotId) : null;
    if (!saved) throw new AppError(404, "NOT_FOUND", "Corte no encontrado.");
    data = saved;
  }
  // A saved cut only knows the history up to its day
  const history = sections.has("HISTORICO")
    ? (await store.list(projectId)).filter((s) => s.cutDate <= data.cutDate)
    : [];
  return { data, sections, history };
}

reportRouter.get("/reports/:projectId/pdf", licenseGuard, accessGuard, asyncHandler(async (req, res) => {
  const input = await reportInput(req);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="Informe-BIM-${req.params.projectId}-${input.data.cutDate}.pdf"`);
  return res.send(await generateExecutivePdfBuffer(input));
}));

reportRouter.get("/reports/:projectId/excel", licenseGuard, accessGuard, asyncHandler(async (req, res) => {
  const input = await reportInput(req);
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="Informe-BIM-${req.params.projectId}-${input.data.cutDate}.xlsx"`);
  return res.send(await generateExecutiveExcelBuffer(input));
}));

/** Historial de cortes, con sus disciplinas para dibujar la evolución. */
reportRouter.get("/report-snapshots/:projectId", licenseGuard, accessGuard, asyncHandler(async (req, res) => {
  const [snapshots, report] = await Promise.all([storeFor(req).list(req.params.projectId), currentReport(req)]);
  return res.json({ snapshots, goal: currentGoal(report.milestones) });
}));

reportRouter.post("/report-snapshots/:projectId", licenseGuard, coordinatorGuard, asyncHandler(async (req, res) => {
  const { label, replace } = req.body ?? {};
  if (label !== undefined && (typeof label !== "string" || label.trim().length > 120)) {
    throw invalid("El nombre del corte admite máximo 120 caracteres.");
  }
  if (replace !== undefined && typeof replace !== "boolean") throw invalid("replace debe ser verdadero o falso.");
  const data = await currentReport(req);
  const name = label?.trim() || `Informe ${displayDate(data.cutDate)}`;
  const snapshot = await storeFor(req).save(req.params.projectId, name, data, req.userEmail, replace === true);
  return res.status(201).json({ snapshot });
}));

/** Sin indicar cortes compara los dos últimos. */
reportRouter.get("/report-snapshots/:projectId/compare", licenseGuard, accessGuard, asyncHandler(async (req, res) => {
  const snapshots = await storeFor(req).list(req.params.projectId);
  const { from, to } = req.query;
  if ((from === undefined) !== (to === undefined) || (from !== undefined && from === to)) {
    throw invalid("Elige dos cortes distintos para comparar.");
  }
  if (from === undefined && snapshots.length < 2) {
    throw new AppError(409, "NOT_ENOUGH_SNAPSHOTS", "Se necesitan al menos dos cortes guardados para comparar.");
  }
  const a = from === undefined ? snapshots[1] : snapshots.find((s) => s.id === from);
  const b = to === undefined ? snapshots[0] : snapshots.find((s) => s.id === to);
  if (!a || !b) throw new AppError(404, "NOT_FOUND", "Corte no encontrado.");
  return res.json(compareSnapshots(a, b));
}));
