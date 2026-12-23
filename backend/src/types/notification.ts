export const CHANNELS = ["GMAIL", "WEBHOOK", "TODO"] as const;
export type Channel = (typeof CHANNELS)[number];

export const EVENT_TYPES = [
  "HITO_PROXIMO", "AVANCE_BAJO", "HALLAZGOS_ABIERTOS", "CAMBIOS_SIN_REVALIDAR", "RESUMEN_AVANCE",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export interface RuleConditions {
  /** HITO_PROXIMO: días de anticipación. */
  daysBefore?: number;
  /** AVANCE_BAJO: sin valor usa el mínimo del hito en curso. */
  minPercent?: number;
  /** AVANCE_BAJO y HALLAZGOS_ABIERTOS: sin valor revisa todas. */
  disciplines?: string[];
  /** Enviar aunque nada haya cambiado desde el último aviso. */
  repeat?: boolean;
}

export interface RuleInput {
  name: string;
  channel: Channel;
  eventType: EventType;
  conditions: RuleConditions;
  recipients: string[];
  webhookUrl: string | null;
  /** 1 = lunes ... 7 = domingo */
  weekdays: number[];
  isActive: boolean;
}

export interface NotificationRule extends RuleInput {
  id: string;
  projectId: string;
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

export interface NotificationMessage {
  subject: string;
  lines: string[];
  /** Cambia cuando cambia la situación, no con el paso de los días. */
  fingerprint: string;
}

export type NewLog = Pick<NotificationLog, "channel" | "recipient" | "subject" | "status" | "errorMessage"> & {
  fingerprint: string | null;
};

export interface NotificationStore {
  listRules(projectId: string): Promise<NotificationRule[]>;
  createRule(projectId: string, rule: RuleInput, userEmail: string): Promise<NotificationRule>;
  /** null si la regla no es del proyecto. */
  updateRule(projectId: string, id: string, rule: RuleInput): Promise<NotificationRule | null>;
  deleteRule(projectId: string, id: string): Promise<boolean>;
  listLogs(projectId: string): Promise<NotificationLog[]>;
  addLog(rule: NotificationRule, log: NewLog): Promise<void>;
  /** Huella del último aviso enviado a ese destinatario. */
  lastFingerprint(ruleId: string, recipient: string): Promise<string | null>;
  /** Reglas activas que toca revisar hoy y aún no se han revisado. */
  listDue(date: string, weekday: number): Promise<NotificationRule[]>;
  /** Aparta la regla para esta ejecución; false si otra ya la tomó hoy. */
  claim(id: string, date: string): Promise<boolean>;
}
