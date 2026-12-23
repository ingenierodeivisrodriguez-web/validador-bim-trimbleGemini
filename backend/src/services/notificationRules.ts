import { createHash } from "node:crypto";
import { AppError } from "../middleware/errorHandler";
import {
  Channel, CHANNELS, EVENT_TYPES, EventType, NotificationMessage, NotificationRule, RuleConditions, RuleInput,
} from "../types/notification";
import { ReportData } from "../types/report";
import { currentGoal, displayDate } from "./reportSnapshots";
import { parseWebhookUrl } from "./webhookSender";

const invalid = (message: string) => new AppError(400, "VALIDATION_ERROR", message);
export const ruleNotFound = () => new AppError(404, "NOT_FOUND", "Regla no encontrada.");

export const MAX_RECIPIENTS = 20;
const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

function parseConditions(value: unknown): RuleConditions {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid("Las condiciones no son válidas.");
  const { daysBefore, minPercent, disciplines, repeat } = value as Record<string, unknown>;
  const conditions: RuleConditions = {};
  if (daysBefore !== undefined) {
    if (!Number.isInteger(daysBefore) || (daysBefore as number) < 0 || (daysBefore as number) > 90) {
      throw invalid("Los días de anticipación van de 0 a 90.");
    }
    conditions.daysBefore = daysBefore as number;
  }
  if (minPercent !== undefined) {
    if (typeof minPercent !== "number" || !(minPercent >= 1 && minPercent <= 100)) throw invalid("El avance mínimo va de 1 a 100.");
    conditions.minPercent = minPercent;
  }
  if (disciplines !== undefined) {
    if (!Array.isArray(disciplines) || disciplines.length > 100 || disciplines.some((d) => typeof d !== "string")) {
      throw invalid("Las disciplinas deben ser una lista de códigos.");
    }
    conditions.disciplines = [...new Set(disciplines as string[])];
  }
  if (repeat !== undefined) {
    if (typeof repeat !== "boolean") throw invalid("Repetir debe ser verdadero o falso.");
    conditions.repeat = repeat;
  }
  return conditions;
}

/** Valida la regla completa; al editar, `base` aporta los campos que no se enviaron. */
export function parseRule(body: Record<string, unknown>, base?: RuleInput): RuleInput {
  const value = <K extends keyof RuleInput>(key: K, fallback?: unknown): unknown =>
    body[key] !== undefined ? body[key] : base ? base[key] : fallback;

  const rawName = value("name");
  const name = typeof rawName === "string" ? rawName.trim() : "";
  if (!name || name.length > 120) throw invalid("El nombre es obligatorio (máximo 120 caracteres).");
  const channel = value("channel") as Channel;
  if (!CHANNELS.includes(channel)) throw invalid(`El canal debe ser ${CHANNELS.join(", ")}.`);
  const eventType = value("eventType") as EventType;
  if (!EVENT_TYPES.includes(eventType)) throw invalid(`El evento debe ser ${EVENT_TYPES.join(", ")}.`);

  const rawRecipients = value("recipients", []);
  if (!Array.isArray(rawRecipients) || rawRecipients.length > MAX_RECIPIENTS) {
    throw invalid(`Elige como máximo ${MAX_RECIPIENTS} destinatarios.`);
  }
  const recipients = [...new Set(rawRecipients.map((r) => (typeof r === "string" ? r.trim().toLowerCase() : "")))];
  if (recipients.some((r) => !EMAIL.test(r) || r.length > 200)) throw invalid("Hay un correo que no es válido.");
  if (channel === "GMAIL" && recipients.length === 0) throw invalid("Agrega al menos un destinatario.");

  const weekdays = value("weekdays", [1, 2, 3, 4, 5, 6, 7]);
  if (!Array.isArray(weekdays) || weekdays.length === 0 || weekdays.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) {
    throw invalid("Elige al menos un día, de 1 (lunes) a 7 (domingo).");
  }
  const isActive = value("isActive", true);
  if (typeof isActive !== "boolean") throw invalid("Activa debe ser verdadero o falso.");

  return {
    name, channel, eventType, isActive,
    conditions: parseConditions(value("conditions", {})),
    recipients: channel === "WEBHOOK" ? [] : recipients,
    webhookUrl: channel === "WEBHOOK" ? parseWebhookUrl(value("webhookUrl")) : null,
    weekdays: [...new Set(weekdays as number[])].sort(),
  };
}

const MAX_LINES = 15;

/** Primeras líneas y cuántas faltan, para que el correo se pueda leer. */
const shorten = (lines: string[]) =>
  lines.length <= MAX_LINES ? lines : [...lines.slice(0, MAX_LINES), `y ${lines.length - MAX_LINES} más.`];

const pct = (n: number | null) => (n === null ? "sin ítems" : `${n}%`);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Mensaje de la regla para la situación de hoy, o null si no hay nada que avisar. */
export function evaluateRule(
  rule: Pick<NotificationRule, "eventType" | "conditions">, data: ReportData
): NotificationMessage | null {
  const { conditions, eventType } = rule;
  const message = (subject: string, lines: string[], situation: unknown): NotificationMessage => ({
    subject: `${data.projectName}: ${subject}`,
    lines,
    fingerprint: createHash("sha256").update(JSON.stringify([eventType, situation])).digest("hex"),
  });
  const inScope = (code: string) => !conditions.disciplines?.length || conditions.disciplines.includes(code);
  const nameOf = (code: string) => data.disciplines.find((d) => d.code === code)?.name ?? code;

  switch (eventType) {
    case "HITO_PROXIMO": {
      const limit = conditions.daysBefore ?? 5;
      const due = data.milestones
        .filter((m) => m.status !== "COMPLETADO" && m.dueDate)
        .map((m) => ({ ...m, days: Math.round((Date.parse(m.dueDate) - Date.parse(data.cutDate)) / 86_400_000) }))
        .filter((m) => m.days <= limit);
      if (due.length === 0) return null;
      const when = (days: number) =>
        days < 0 ? `venció hace ${plural(-days, "día", "días")}` : days === 0 ? "vence hoy" : `vence en ${plural(days, "día", "días")}`;
      return message(
        due.length === 1 ? `${due[0].name} ${when(due[0].days)}` : `${due.length} hitos por vencer o vencidos`,
        due.map((m) => `${m.name}: ${when(m.days)} (${displayDate(m.dueDate)}).${m.isGateLocked ? ` Bloqueado. ${m.lockReason}.` : ""}`),
        due.map((m) => [m.id, m.dueDate, m.days < 0])
      );
    }
    case "AVANCE_BAJO": {
      const min = conditions.minPercent ?? currentGoal(data.milestones)?.minPercent;
      if (min === undefined) return null;
      const low = data.disciplines.filter((d) => inScope(d.code) && (d.percent ?? 0) < min);
      if (low.length === 0) return null;
      return message(
        `${plural(low.length, "disciplina", "disciplinas")} por debajo del ${min}%`,
        shorten(low.map((d) => `${d.name}: ${pct(d.percent)} (D ${pct(d.designPercent)}, M ${pct(d.modelPercent)}).`)),
        [min, low.map((d) => d.code).sort()]
      );
    }
    case "HALLAZGOS_ABIERTOS": {
      const open = data.checklist.filter((c) => c.status === "OBSERVACION" && inScope(c.discipline));
      if (open.length === 0) return null;
      return message(
        plural(open.length, "hallazgo abierto", "hallazgos abiertos"),
        shorten(open.map((c) => `${nameOf(c.discipline)}: ${c.title}.`)),
        open.map((c) => c.id).sort()
      );
    }
    case "CAMBIOS_SIN_REVALIDAR": {
      const pending = data.changes.filter((c) => !c.revalidated);
      if (pending.length === 0) return null;
      return message(
        plural(pending.length, "cambio por revalidar", "cambios por revalidar"),
        shorten(pending.map((c) => `${c.elementName} (${c.modelName}, ${c.fromVersion} a ${c.toVersion}): ${c.detailSummary}.`)),
        pending.map((c) => c.id).sort()
      );
    }
    case "RESUMEN_AVANCE": {
      const goal = currentGoal(data.milestones);
      return message(
        `resumen de avance al ${displayDate(data.cutDate)}`,
        [
          `Avance global: ${data.globalPercent}%. D (diseño): ${pct(data.designPercent)}. M (modelo): ${pct(data.modelPercent)}.`,
          ...(goal ? [`Próxima meta: ${goal.name}, ${goal.minPercent}% al ${displayDate(goal.date)}.`] : []),
          ...data.disciplines.map((d) => `${d.name}: ${pct(d.percent)}.`),
        ],
        // A periodic summary goes out every scheduled day
        data.cutDate
      );
    }
  }
}
