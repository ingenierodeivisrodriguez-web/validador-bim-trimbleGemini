import { env } from "../config/env";
import { demoChanges, demoChecklist, demoDisciplines, demoMilestones } from "../demo/demoData";
import { ReportData } from "../types/report";
import { AlertPill, ChecklistItem, DashboardResponse, MilestoneItem, UserAccess } from "../types/validator";
import {
  getChangesFromDb, getChecklistFromDb, getDisciplinesFromDb, getMilestonesFromDb, getProjectNameFromDb, withGate,
} from "./db";
import { calculateProgress } from "./progressService";
import { today } from "./reportSnapshots";

function buildAlerts(checklist: ChecklistItem[], milestones: MilestoneItem[]): AlertPill[] {
  const alerts: AlertPill[] = checklist
    .filter((c) => c.status === "OBSERVACION")
    .slice(0, 3)
    .map((c) => ({
      id: `al-${c.id}`,
      severity: "warning",
      text: c.title,
      actionLabel: c.evidencePdfName ? "Ver PDF" : "Revisar",
      targetType: c.evidencePdfName ? "PDF" : "CHECKLIST",
      targetId: c.id,
    }));
  const locked = milestones.find((m) => m.isGateLocked);
  if (locked) {
    alerts.push({
      id: `al-${locked.id}`,
      severity: "danger",
      text: `Candado en ${locked.name}. ${locked.lockReason}`,
      targetType: "TIMELINE",
      targetId: locked.id,
    });
  }
  return alerts;
}

export async function buildDashboardData(
  projectId: string,
  userEmail: string,
  access: UserAccess
): Promise<DashboardResponse> {
  const [disciplines, checklist, changes, projectName] = env.demoMode
    ? [demoDisciplines.filter((d) => d.isActive), demoChecklist, demoChanges, "SELVIA - TORRE 1"]
    : await Promise.all([
        getDisciplinesFromDb(projectId),
        getChecklistFromDb(projectId),
        getChangesFromDb(projectId),
        getProjectNameFromDb(projectId),
      ]);
  const progress = calculateProgress(disciplines, checklist);
  const milestones = env.demoMode
    ? demoMilestones.map((m) => withGate(m, progress))
    : await getMilestonesFromDb(projectId, progress);

  return {
    projectId,
    projectName: projectName ?? projectId,
    modelName: env.demoMode ? "TORRE_1_REV04.ifc" : "Modelo Principal IFC",
    userEmail,
    role: access.role,
    ...progress,
    disciplineProgress: Object.fromEntries(progress.disciplines.map((d) => [d.code, d.percent ?? 0])),
    alerts: buildAlerts(checklist, milestones),
    checklist,
    milestones,
    changesSummary: {
      fromVersion: changes[0]?.fromVersion ?? "Rev. Anterior",
      toVersion: changes[0]?.toVersion ?? "Rev. Actual",
      totalChanges: changes.length,
      pendingRevalidation: changes.filter((c) => !c.revalidated).length,
    },
  };
}

/** Tablero más la lista de cambios: lo que usan los informes, los cortes y las alertas. */
export async function buildReportData(projectId: string, userEmail: string, access: UserAccess): Promise<ReportData> {
  const [dashboard, changes] = await Promise.all([
    buildDashboardData(projectId, userEmail, access),
    env.demoMode ? demoChanges : getChangesFromDb(projectId),
  ]);
  return { ...dashboard, cutDate: today(), changes: changes.map(({ properties: _properties, ...change }) => change) };
}
