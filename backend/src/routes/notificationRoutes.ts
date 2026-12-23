import { createHash, timingSafeEqual } from "node:crypto";
import { Request, Router } from "express";
import { env } from "../config/env";
import { demoNotificationStore } from "../demo/demoNotifications";
import { coordinatorGuard, getUserAccess } from "../middleware/access";
import { AppError, asyncHandler } from "../middleware/errorHandler";
import { findProjectHost } from "../middleware/identity";
import { licenseGuard } from "../middleware/licenseGuard";
import { buildReportData } from "../services/dashboardService";
import { getDisciplinesFromDb, writeAuditLog } from "../services/db";
import { isGmailConfigured } from "../services/gmailMailer";
import { deliver, dispatchDueRules } from "../services/notificationDispatcher";
import { evaluateRule, parseRule, ruleNotFound } from "../services/notificationRules";
import { dbNotificationStore } from "../services/notificationStore";
import { listProjectUsers } from "../services/trimbleTodos";
import { NotificationRule, RuleInput } from "../types/notification";

const MAX_RULES = 30;
const store = env.demoMode ? demoNotificationStore : dbNotificationStore;
const digest = (text: string) => createHash("sha256").update(text).digest();

/** Va antes de identify: quien llama es Vercel, no un usuario de Trimble. */
export const cronRouter = Router();

cronRouter.get("/notifications/dispatch-cron", asyncHandler(async (req, res) => {
  if (env.cronSecret.length < 16) {
    throw new AppError(503, "CRON_NOT_CONFIGURED", "Falta CRON_SECRET en el servidor (16 caracteres o más).");
  }
  if (!timingSafeEqual(digest(req.header("authorization") ?? ""), digest(`Bearer ${env.cronSecret}`))) {
    throw new AppError(401, "UNAUTHENTICATED", "Llamada no autorizada.");
  }
  const summary = await dispatchDueRules(store);
  console.log("Alertas revisadas:", JSON.stringify(summary));
  return res.json({ ...summary, simulated: env.demoMode });
}));

/**
 * Las alertas salen de la cuenta de Gmail de la app: solo llegan a miembros del
 * proyecto, para que nadie la use para escribirle a cualquiera.
 */
async function assertMembers(req: Request, recipients: string[]) {
  if (env.demoMode || recipients.length === 0) return;
  const { projectId } = req.params;
  const client = { host: await findProjectHost(req, projectId), token: req.trimbleToken! };
  const members = await listProjectUsers(client, projectId);
  const outsiders = recipients.filter((r) => !members.has(r));
  if (outsiders.length > 0) {
    throw new AppError(
      400, "NOT_A_MEMBER", `No son miembros del proyecto en Trimble Connect: ${outsiders.join(", ")}.`, { recipients: outsiders }
    );
  }
}

async function assertValid(req: Request, rule: RuleInput) {
  const chosen = rule.conditions.disciplines ?? [];
  if (!env.demoMode && chosen.length > 0) {
    const known = new Set((await getDisciplinesFromDb(req.params.projectId)).map((d) => d.code));
    const unknown = chosen.filter((c) => !known.has(c));
    if (unknown.length > 0) {
      throw new AppError(400, "VALIDATION_ERROR", `Disciplinas que no están activas en el proyecto: ${unknown.join(", ")}.`);
    }
  }
  await assertMembers(req, rule.recipients);
}

const audit = (req: Request, action: string, rule: Pick<NotificationRule, "id" | "name">) =>
  env.demoMode ? undefined : writeAuditLog(req.params.projectId, req.userEmail, action, { ruleId: rule.id, name: rule.name });

async function findRule(req: Request): Promise<NotificationRule> {
  const rule = (await store.listRules(req.params.projectId)).find((r) => r.id === req.params.ruleId);
  if (!rule) throw ruleNotFound();
  return rule;
}

export const notificationRouter = Router();
const guards = [licenseGuard, coordinatorGuard];

notificationRouter.get("/notifications/:projectId", guards, asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const [rules, logs] = await Promise.all([store.listRules(projectId), store.listLogs(projectId)]);
  return res.json({
    channels: {
      GMAIL: env.demoMode || isGmailConfigured(), WEBHOOK: true, TODO: true,
    },
    automatic: env.cronSecret.length >= 16,
    rules, logs,
  });
}));

notificationRouter.post("/notifications/:projectId/rules", guards, asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const input = parseRule(req.body ?? {});
  if ((await store.listRules(projectId)).length >= MAX_RULES) {
    throw new AppError(409, "TOO_MANY_RULES", `Cada proyecto admite máximo ${MAX_RULES} reglas.`);
  }
  await assertValid(req, input);
  const rule = await store.createRule(projectId, input, req.userEmail);
  await audit(req, "CREAR_ALERTA", rule);
  return res.status(201).json({ rule });
}));

notificationRouter.patch("/notifications/:projectId/rules/:ruleId", guards, asyncHandler(async (req, res) => {
  const current = await findRule(req);
  const body = req.body ?? {};
  const input = parseRule(body, current);
  // Pausing a rule must work even if someone on it has left the project
  if (Object.keys(body).some((key) => key !== "isActive")) await assertValid(req, input);
  const rule = await store.updateRule(req.params.projectId, current.id, input);
  if (!rule) throw ruleNotFound();
  await audit(req, "EDITAR_ALERTA", rule);
  return res.json({ rule });
}));

notificationRouter.delete("/notifications/:projectId/rules/:ruleId", guards, asyncHandler(async (req, res) => {
  const rule = await findRule(req);
  await store.deleteRule(req.params.projectId, rule.id);
  await audit(req, "BORRAR_ALERTA", rule);
  return res.json({ deleted: rule.id });
}));

/** Envía la alerta ya mismo, solo a quien la prueba (o al webhook de la regla). */
notificationRouter.post("/notifications/:projectId/rules/:ruleId/test", guards, asyncHandler(async (req, res) => {
  const rule = await findRule(req);
  const data = await buildReportData(req.params.projectId, req.userEmail, await getUserAccess(req, req.params.projectId));
  const message = evaluateRule(rule, data) ?? { subject: `${data.projectName}: ${rule.name}`, lines: ["Hoy no hay nada que avisar."], fingerprint: "" };
  const result = await deliver(
    store,
    { ...rule, recipients: rule.channel === "WEBHOOK" ? [] : [req.userEmail] },
    { ...message, subject: `[Prueba] ${message.subject}` },
    { skipUnchanged: false }
  );
  const [log] = await store.listLogs(req.params.projectId);
  return res.json({ ok: result.failed === 0, error: log?.errorMessage ?? null, simulated: env.demoMode });
}));
