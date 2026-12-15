export type UserRole =
  | "COORDINADOR_BIM"
  | "DISENADOR_ARQ"
  | "DISENADOR_EST"
  | "DISENADOR_MEP"
  | "LECTOR_GERENCIA";

export type Discipline = "ARQUITECTURA" | "ESTRUCTURA" | "MEP" | "GENERAL";

export type CheckStatus = "CUMPLE" | "OBSERVACION" | "PENDIENTE";

export type ChangeType = "AGREGADO" | "MODIFICADO" | "PARAMETRO" | "ELIMINADO";

export interface AlertPill {
  id: string;
  severity: "warning" | "danger" | "success" | "info";
  text: string;
  actionLabel?: string;
  targetType?: "CHECKLIST" | "PDF" | "TIMELINE" | "COMPARE";
  targetId?: string;
}

export interface ChecklistItem {
  id: string;
  discipline: Discipline;
  title: string;
  description: string;
  sourceType: "MANUAL" | "IA_CRUCE" | "CLASH";
  status: CheckStatus;
  weight: number;
  evidencePdfName?: string;
  evidencePdfPage?: number;
  linkedElementId?: string;
  linkedTodoId?: string;
}

export interface MilestoneItem {
  id: string;
  name: string;
  order: number;
  status: "COMPLETADO" | "EN_CURSO" | "PENDIENTE";
  gateMinPercent: number;
  dueDate: string;
  isGateLocked: boolean;
  lockReason?: string;
}

export interface ModelChangeItem {
  id: string;
  elementId: string;
  elementName: string;
  category: string;
  changeType: ChangeType;
  detailSummary: string;
  previousValue?: string;
  newValue?: string;
  revalidated: boolean;
}

export interface DashboardResponse {
  projectId: string;
  projectName: string;
  modelName: string;
  userEmail: string;
  role: UserRole;
  globalPercent: number;
  disciplineProgress: Record<Discipline, number>;
  alerts: AlertPill[];
  checklist: ChecklistItem[];
  milestones: MilestoneItem[];
  changesSummary: {
    fromVersion: string;
    toVersion: string;
    totalChanges: number;
    pendingRevalidation: number;
  };
}
