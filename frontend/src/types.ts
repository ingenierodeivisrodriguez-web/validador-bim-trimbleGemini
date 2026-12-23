export type UserRole = "COORDINADOR_BIM" | "DISENADOR" | "LECTOR_GERENCIA";
export type ValidationScope = "DISENO_PDF" | "MODELO_BIM";
export type CheckStatus = "CUMPLE" | "OBSERVACION" | "PENDIENTE";
export type ChangeType = "AGREGADO" | "MODIFICADO" | "PARAMETRO" | "ELIMINADO";

export interface DisciplineProgress {
  code: string;
  name: string;
  isCritical: boolean;
  percent: number | null;
  designPercent: number | null;
  modelPercent: number | null;
  gapPercent: number | null;
}

export interface AlertPill {
  id: string;
  severity: "warning" | "danger" | "success" | "info";
  text: string;
  actionLabel?: string;
  targetId?: string;
}

export interface ChecklistItem {
  id: string;
  discipline: string;
  title: string;
  description: string;
  sourceType: "MANUAL" | "IA_CRUCE" | "CLASH";
  status: CheckStatus;
  weight: number;
  validationScope?: ValidationScope;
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

export interface DashboardData {
  projectId: string;
  projectName: string;
  modelName: string;
  userEmail: string;
  role: UserRole;
  globalPercent: number;
  designPercent: number | null;
  modelPercent: number | null;
  gapPercent: number | null;
  disciplines: DisciplineProgress[];
  alerts: AlertPill[];
  checklist: ChecklistItem[];
  milestones: MilestoneItem[];
  changesSummary: { fromVersion: string; toVersion: string; totalChanges: number; pendingRevalidation: number };
}

export interface ModelChange {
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
  properties: Array<{ group: string; name: string; previous: string | null; current: string | null }>;
}

export interface FileRef {
  id: string;
  name: string;
}

export interface AdminDiscipline {
  code: string;
  name: string;
  weight: number;
  isCritical: boolean;
  isActive: boolean;
  modelFolderPath: string | null;
  docsFolderPath: string | null;
  aiEnabled: boolean;
}

export interface ProjectUser {
  id: string;
  user_email: string;
  role_code: UserRole;
  allowed_disciplines: string[];
  is_active: boolean;
}

export interface AdminData {
  masterAccountStatus: string;
  disciplines: AdminDiscipline[];
  /** De la lista inicial, las que el proyecto aún no tiene. */
  missingDisciplines: Array<{ code: string; name: string }>;
  roles: ProjectUser[];
}

export interface Goal {
  name: string;
  date: string;
  minPercent: number;
}

export interface Snapshot {
  id: string;
  label: string;
  cutDate: string;
  globalPercent: number;
  designPercent: number | null;
  modelPercent: number | null;
  gapPercent: number | null;
  goal: Goal | null;
}

export type PaceStatus = "LOGRADA" | "CUMPLE" | "AJUSTE" | "BAJO" | "VENCIDA";
export interface Trend {
  previous: number | null;
  current: number | null;
  change: number | null;
  pacePerWeek: number | null;
  requiredPerWeek: number | null;
  status: PaceStatus | null;
}
export type Measure = "design" | "model" | "percent";
export type TrendSet = Record<Measure, Trend>;
export interface SnapshotComparison {
  from: Snapshot;
  to: Snapshot;
  weeks: number;
  goal: Goal | null;
  global: TrendSet;
  disciplines: Array<TrendSet & { code: string; name: string; previousGap: number | null; currentGap: number | null }>;
}

export type Channel = "GMAIL" | "WEBHOOK" | "TODO";
export type EventType = "HITO_PROXIMO" | "AVANCE_BAJO" | "HALLAZGOS_ABIERTOS" | "CAMBIOS_SIN_REVALIDAR" | "RESUMEN_AVANCE";
export interface RuleInput {
  name: string;
  channel: Channel;
  eventType: EventType;
  conditions: { daysBefore?: number; minPercent?: number; disciplines?: string[]; repeat?: boolean };
  recipients: string[];
  webhookUrl: string | null;
  weekdays: number[];
  isActive: boolean;
}
export interface NotificationRule extends RuleInput {
  id: string;
  lastRunAt: string | null;
}
export interface NotificationLog {
  id: string;
  ruleId: string | null;
  channel: Channel;
  recipient: string | null;
  subject: string | null;
  status: "ENVIADO" | "ERROR";
  errorMessage: string | null;
  createdAt: string;
}

export type PlanCode = "PROYECTO" | "EMPRESA";
export interface LicenseRequest {
  id: string;
  projectId: string;
  projectName: string;
  companyName: string;
  requesterEmail: string;
  planCode: PlanCode;
  requestedProjects: number;
  paymentMethod: "WOMPI" | "MANUAL";
  paymentStatus: "SIN_PAGO" | "POR_VERIFICAR" | "PAGADO" | "FALLIDO";
  amountInCents: number;
  status: "PENDIENTE" | "APROBADA" | "RECHAZADA";
  paymentReference: string;
  notes: string | null;
  createdAt: string;
}
export interface CompanyLicense {
  id: string;
  companyName: string;
  contactEmail: string;
  planCode: PlanCode;
  maxProjects: number;
  usedProjects: number;
  status: "ACTIVA" | "SUSPENDIDA" | "VENCIDA";
  expiresAt: string;
}
export interface AuthorizedProject {
  id: string;
  trimbleProjectId: string;
  projectName: string;
  companyName: string;
  planCode: PlanCode;
  licenseStatus: CompanyLicense["status"];
  coordinatorEmail: string | null;
  userCount: number;
  isActive: boolean;
}
