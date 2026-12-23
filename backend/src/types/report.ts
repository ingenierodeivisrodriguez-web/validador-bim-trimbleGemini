import { DashboardResponse, DisciplineProgress, ModelChangeItem } from "./validator";

/** Secciones que se pueden marcar en el informe. */
export const REPORT_SECTIONS = ["RESUMEN", "DISCIPLINAS", "HALLAZGOS", "CAMBIOS", "HITOS", "HISTORICO"] as const;
export type ReportSection = (typeof REPORT_SECTIONS)[number];

/** Datos del informe en una fecha. Es lo que guarda cada corte. */
export interface ReportData extends DashboardResponse {
  /** AAAA-MM-DD, hora de Colombia */
  cutDate: string;
  changes: Array<Omit<ModelChangeItem, "properties">>;
}

/** Siguiente hito sin completar: contra él se mide el ritmo. */
export interface Goal {
  name: string;
  date: string;
  minPercent: number;
}

export type SnapshotDiscipline = Pick<
  DisciplineProgress, "code" | "name" | "percent" | "designPercent" | "modelPercent" | "gapPercent"
>;

export interface Snapshot {
  id: string;
  label: string;
  cutDate: string;
  globalPercent: number;
  designPercent: number | null;
  modelPercent: number | null;
  gapPercent: number | null;
  goal: Goal | null;
  createdBy: string;
  disciplines: SnapshotDiscipline[];
}

export type PaceStatus = "LOGRADA" | "CUMPLE" | "AJUSTE" | "BAJO" | "VENCIDA";

/** Variación de un porcentaje entre dos cortes, en puntos y puntos por semana. */
export interface Trend {
  previous: number | null;
  current: number | null;
  change: number | null;
  pacePerWeek: number | null;
  requiredPerWeek: number | null;
  status: PaceStatus | null;
}

export interface TrendSet {
  percent: Trend;
  design: Trend;
  model: Trend;
}

export interface SnapshotComparison {
  from: Omit<Snapshot, "disciplines">;
  to: Omit<Snapshot, "disciplines">;
  weeks: number;
  goal: Goal | null;
  global: TrendSet;
  disciplines: Array<TrendSet & { code: string; name: string; previousGap: number | null; currentGap: number | null }>;
}

export interface SnapshotStore {
  /** Del más reciente al más antiguo. */
  list(projectId: string): Promise<Snapshot[]>;
  getReport(projectId: string, id: string): Promise<ReportData | null>;
  /** 409 SNAPSHOT_EXISTS si ya hay un corte de ese día y no se pidió reemplazarlo. */
  save(projectId: string, label: string, data: ReportData, userEmail: string, replace: boolean): Promise<Snapshot>;
}
