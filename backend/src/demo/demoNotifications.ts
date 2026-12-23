import { randomUUID } from "node:crypto";
import { today } from "../services/reportSnapshots";
import { NewLog, NotificationLog, NotificationRule, NotificationStore } from "../types/notification";

const rule = (r: Partial<NotificationRule> & Pick<NotificationRule, "id" | "name" | "channel" | "eventType">): NotificationRule => ({
  projectId: "", conditions: {}, recipients: [], webhookUrl: null, weekdays: [1, 2, 3, 4, 5, 6, 7], isActive: true, lastRunAt: null, ...r,
});

let rules: NotificationRule[] = [
  rule({ id: "regla-1", name: "Alerta temprana de hitos", channel: "GMAIL", eventType: "HITO_PROXIMO", conditions: { daysBefore: 5 }, recipients: ["carlos@selvia.com", "gerencia@selvia.com"] }),
  rule({ id: "regla-2", name: "Resumen de los lunes", channel: "GMAIL", eventType: "RESUMEN_AVANCE", recipients: ["gerencia@selvia.com"], weekdays: [1] }),
  rule({ id: "regla-3", name: "Hallazgos de estructura", channel: "TODO", eventType: "HALLAZGOS_ABIERTOS", conditions: { disciplines: ["ESTRUCTURA"] }, recipients: ["laura@selvia.com"], weekdays: [1, 2, 3, 4, 5] }),
  rule({ id: "regla-4", name: "Cambios al chat de coordinación", channel: "WEBHOOK", eventType: "CAMBIOS_SIN_REVALIDAR", webhookUrl: "https://chat.example.com/validador", isActive: false }),
];
const logs: Array<NotificationLog & { fingerprint: string | null }> = [];

/** Reglas en memoria. En modo demostración no sale ningún correo, webhook ni To-Do. */
export const demoNotificationStore: NotificationStore = {
  listRules: async () => rules,
  async createRule(projectId, input) {
    const created = { ...input, id: `regla-${randomUUID()}`, projectId, lastRunAt: null };
    rules.push(created);
    return created;
  },
  async updateRule(_projectId, id, input) {
    const existing = rules.find((r) => r.id === id);
    return existing ? Object.assign(existing, input) : null;
  },
  async deleteRule(_projectId, id) {
    const before = rules.length;
    rules = rules.filter((r) => r.id !== id);
    return rules.length < before;
  },
  listLogs: async () => logs.slice(-100).reverse().map(({ fingerprint: _fingerprint, ...log }) => log),
  async addLog(owner, log: NewLog) {
    logs.push({ ...log, id: randomUUID(), ruleId: owner.id, createdAt: new Date().toISOString() });
  },
  lastFingerprint: async (ruleId, recipient) =>
    [...logs].reverse().find((l) => l.ruleId === ruleId && l.recipient === recipient && l.fingerprint && l.status === "ENVIADO")?.fingerprint ?? null,
  listDue: async (date, weekday) =>
    rules.filter((r) => r.isActive && r.weekdays.includes(weekday) && (!r.lastRunAt || today(new Date(r.lastRunAt)) < date)),
  async claim(id) {
    const found = rules.find((r) => r.id === id);
    if (found) found.lastRunAt = new Date().toISOString();
    return Boolean(found);
  },
};
