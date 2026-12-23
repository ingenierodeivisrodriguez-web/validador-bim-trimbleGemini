import { env } from "../config/env";
import { AppError } from "../middleware/errorHandler";
import { assertActiveLicense } from "../middleware/licenseGuard";
import { NotificationMessage, NotificationRule, NotificationStore } from "../types/notification";
import { ReportData } from "../types/report";
import { buildReportData } from "./dashboardService";
import { sendGmail } from "./gmailMailer";
import { evaluateRule } from "./notificationRules";
import { masterClientWithoutUser } from "./projectFiles";
import { today } from "./reportSnapshots";
import { createTodo, listProjectUsers } from "./trimbleTodos";
import { sendWebhook } from "./webhookSender";

const projectUrl = (projectId: string) => `https://web.connect.trimble.com/projects/${encodeURIComponent(projectId)}`;

/** Un destino por correo; el webhook y el To-Do sin responsable tienen uno solo. */
function targetsOf(rule: NotificationRule): string[] {
  // The full address of a webhook works as a password: only its domain is logged
  if (rule.channel === "WEBHOOK") return [new URL(rule.webhookUrl!).hostname];
  return rule.recipients.length ? rule.recipients : ["Sin responsable"];
}

async function send(rule: NotificationRule, target: string, message: NotificationMessage): Promise<void> {
  if (env.demoMode) return;
  const url = projectUrl(rule.projectId);
  if (rule.channel === "GMAIL") return sendGmail(target, message, url);
  if (rule.channel === "WEBHOOK") return sendWebhook(rule.webhookUrl!, message, url);

  const client = await masterClientWithoutUser(rule.projectId);
  let assigneeId: string | undefined;
  if (rule.recipients.length) {
    assigneeId = (await listProjectUsers(client, rule.projectId)).get(target);
    if (!assigneeId) throw new AppError(409, "NOT_A_MEMBER", "Ya no es miembro del proyecto en Trimble Connect.");
  }
  await createTodo(client, {
    projectId: rule.projectId, title: message.subject.slice(0, 200), description: message.lines.join("\n"),
    priority: "NORMAL", assigneeId,
  });
}

export interface Delivery {
  sent: number;
  failed: number;
  unchanged: number;
}

/** Un fallo con un destinatario queda en el registro y no detiene a los demás. */
export async function deliver(
  store: NotificationStore, rule: NotificationRule, message: NotificationMessage, options: { skipUnchanged: boolean }
): Promise<Delivery> {
  const result: Delivery = { sent: 0, failed: 0, unchanged: 0 };
  for (const target of targetsOf(rule)) {
    if (options.skipUnchanged && !rule.conditions.repeat && (await store.lastFingerprint(rule.id, target)) === message.fingerprint) {
      result.unchanged++;
      continue;
    }
    let errorMessage: string | null = null;
    try {
      await send(rule, target, message);
      result.sent++;
    } catch (err) {
      result.failed++;
      errorMessage = err instanceof AppError ? err.message : "Error inesperado al enviar.";
      if (!(err instanceof AppError)) console.error("Fallo inesperado en una alerta:", (err as Error)?.name);
    }
    await store.addLog(rule, {
      channel: rule.channel, recipient: target, subject: message.subject, status: errorMessage ? "ERROR" : "ENVIADO",
      errorMessage, fingerprint: options.skipUnchanged ? message.fingerprint : null,
    });
  }
  return result;
}

export interface DispatchSummary extends Delivery {
  date: string;
  reviewed: number;
  /** Reglas de proyectos sin licencia vigente. */
  unlicensed: number;
  /** Reglas que fallaron al leer su proyecto. */
  broken: number;
  /** Reglas que quedaron para la siguiente ejecución por falta de tiempo. */
  pending: number;
}

// Vercel stops the function at 300 s
const BUDGET_MS = 240_000;

/** Revisa las reglas de hoy. Repetir la llamada el mismo día no repite envíos. */
export async function dispatchDueRules(store: NotificationStore, now = new Date()): Promise<DispatchSummary> {
  const started = Date.now();
  const date = today(now);
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
  const summary: DispatchSummary = {
    date, reviewed: 0, sent: 0, failed: 0, unchanged: 0, unlicensed: 0, broken: 0, pending: 0,
  };
  const projects = new Map<string, Promise<ReportData | null>>();
  const load = (projectId: string) => {
    if (!projects.has(projectId)) {
      projects.set(projectId, (async () => {
        try {
          await assertActiveLicense(projectId);
        } catch (err) {
          if (err instanceof AppError && err.code === "LICENSE_INACTIVE") return null;
          throw err;
        }
        return buildReportData(projectId, "", { role: "LECTOR_GERENCIA", allowedDisciplines: [] });
      })());
    }
    return projects.get(projectId)!;
  };

  const due = await store.listDue(date, weekday);
  for (const [i, rule] of due.entries()) {
    if (Date.now() - started > BUDGET_MS) {
      summary.pending = due.length - i;
      break;
    }
    try {
      const data = await load(rule.projectId);
      if (!data) {
        summary.unlicensed++;
        continue;
      }
      if (!(await store.claim(rule.id, date))) continue;
      summary.reviewed++;
      const message = evaluateRule(rule, data);
      if (!message) continue;
      const result = await deliver(store, rule, message, { skipUnchanged: true });
      summary.sent += result.sent;
      summary.failed += result.failed;
      summary.unchanged += result.unchanged;
    } catch (err) {
      // One project must not leave the others without alerts
      summary.broken++;
      console.error("No se pudo revisar una regla de alertas:", (err as Error)?.name);
    }
  }
  return summary;
}
