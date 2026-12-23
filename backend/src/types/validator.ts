export const USER_ROLES = ["COORDINADOR_BIM", "DISENADOR", "LECTOR_GERENCIA"] as const;
export type UserRole = (typeof USER_ROLES)[number];

/** DISENO_PDF alimenta D; MODELO_BIM alimenta M. */
export type ValidationScope = "DISENO_PDF" | "MODELO_BIM";

export interface UserAccess {
  role: UserRole;
  allowedDisciplines: string[];
}

export interface ProjectUserRole {
  id: string;
  user_email: string;
  role_code: UserRole;
  allowed_disciplines: string[];
  is_active: boolean;
}

/** Las disciplinas son datos de cada proyecto (project_disciplines). */
export interface ProjectDiscipline {
  code: string;
  name: string;
  weight: number;
  isCritical: boolean;
}

export interface DisciplineProgress extends ProjectDiscipline {
  percent: number | null;
  designPercent: number | null;
  modelPercent: number | null;
  gapPercent: number | null;
}

export interface ProjectProgress {
  globalPercent: number;
  designPercent: number | null;
  modelPercent: number | null;
  gapPercent: number | null;
  disciplines: DisciplineProgress[];
}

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
  discipline: string;
  validationScope?: ValidationScope;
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

/** Valor de una propiedad en las dos versiones; null si no existía en una de ellas. */
export interface ModelProperty {
  group: string;
  name: string;
  previous: string | null;
  current: string | null;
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
  modelName: string;
  fromVersion: string;
  toVersion: string;
  properties: ModelProperty[];
}

export interface DashboardResponse extends ProjectProgress {
  projectId: string;
  projectName: string;
  modelName: string;
  userEmail: string;
  role: UserRole;
  /** Avance por código de disciplina. El detalle con D y M está en `disciplines`. */
  disciplineProgress: Record<string, number>;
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
