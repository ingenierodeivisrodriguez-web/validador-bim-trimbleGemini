import { NotificationRule, NotificationStore } from "../types/notification";
import { getDbPool } from "./db";

const RULE_COLUMNS = `id, trimble_project_id, name, channel, event_type, conditions, recipients, webhook_url,
  weekdays, is_active, last_run_at`;
// A rule runs once a day, counted in Colombian time
const LAST_RUN_DAY = "(last_run_at AT TIME ZONE 'America/Bogota')::date";

const toIso = (value: unknown) => (value ? new Date(value as string).toISOString() : null);

const toRule = (r: any): NotificationRule => ({
  id: r.id, projectId: r.trimble_project_id, name: r.name, channel: r.channel, eventType: r.event_type,
  conditions: r.conditions, recipients: r.recipients, webhookUrl: r.webhook_url, weekdays: r.weekdays,
  isActive: r.is_active, lastRunAt: toIso(r.last_run_at),
});

export const dbNotificationStore: NotificationStore = {
  async listRules(projectId) {
    const res = await getDbPool().query(
      `SELECT ${RULE_COLUMNS} FROM public.notification_rules WHERE trimble_project_id = $1 ORDER BY created_at`, [projectId]
    );
    return res.rows.map(toRule);
  },
  async createRule(projectId, rule, userEmail) {
    const res = await getDbPool().query(
      `INSERT INTO public.notification_rules
         (trimble_project_id, name, channel, event_type, conditions, recipients, webhook_url, weekdays, is_active, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING ${RULE_COLUMNS}`,
      [
        projectId, rule.name, rule.channel, rule.eventType, JSON.stringify(rule.conditions), rule.recipients,
        rule.webhookUrl, rule.weekdays, rule.isActive, userEmail,
      ]
    );
    return toRule(res.rows[0]);
  },
  async updateRule(projectId, id, rule) {
    const res = await getDbPool().query(
      `UPDATE public.notification_rules
       SET name = $3, channel = $4, event_type = $5, conditions = $6, recipients = $7, webhook_url = $8,
           weekdays = $9, is_active = $10, updated_at = NOW()
       WHERE trimble_project_id = $1 AND id::text = $2 RETURNING ${RULE_COLUMNS}`,
      [
        projectId, id, rule.name, rule.channel, rule.eventType, JSON.stringify(rule.conditions), rule.recipients,
        rule.webhookUrl, rule.weekdays, rule.isActive,
      ]
    );
    return res.rows[0] ? toRule(res.rows[0]) : null;
  },
  async deleteRule(projectId, id) {
    const res = await getDbPool().query(
      "DELETE FROM public.notification_rules WHERE trimble_project_id = $1 AND id::text = $2 RETURNING id", [projectId, id]
    );
    return res.rows.length > 0;
  },
  async listLogs(projectId) {
    const res = await getDbPool().query(
      `SELECT id, rule_id, channel, recipient, subject, status, error_message, created_at
       FROM public.notification_logs WHERE trimble_project_id = $1 ORDER BY created_at DESC LIMIT 100`,
      [projectId]
    );
    return res.rows.map((r) => ({
      id: r.id, ruleId: r.rule_id, channel: r.channel, recipient: r.recipient, subject: r.subject, status: r.status,
      errorMessage: r.error_message, createdAt: toIso(r.created_at)!,
    }));
  },
  async addLog(rule, log) {
    // The rule can be deleted while its alert is on the way
    await getDbPool().query(
      `INSERT INTO public.notification_logs
         (rule_id, trimble_project_id, channel, recipient, subject, status, error_message, fingerprint)
       VALUES ((SELECT id FROM public.notification_rules WHERE id = $1), $2, $3, $4, $5, $6, $7, $8)`,
      [rule.id, rule.projectId, log.channel, log.recipient, log.subject, log.status, log.errorMessage, log.fingerprint]
    );
  },
  async lastFingerprint(ruleId, recipient) {
    const res = await getDbPool().query(
      `SELECT fingerprint FROM public.notification_logs
       WHERE rule_id = $1 AND recipient = $2 AND status = 'ENVIADO' AND fingerprint IS NOT NULL
       ORDER BY created_at DESC LIMIT 1`,
      [ruleId, recipient]
    );
    return res.rows[0]?.fingerprint ?? null;
  },
  async listDue(date, weekday) {
    const res = await getDbPool().query(
      `SELECT ${RULE_COLUMNS} FROM public.notification_rules
       WHERE is_active AND $2 = ANY(weekdays) AND (last_run_at IS NULL OR ${LAST_RUN_DAY} < $1::date)
       ORDER BY last_run_at NULLS FIRST, trimble_project_id`,
      [date, weekday]
    );
    return res.rows.map(toRule);
  },
  async claim(id, date) {
    const res = await getDbPool().query(
      `UPDATE public.notification_rules SET last_run_at = NOW()
       WHERE id = $1 AND is_active AND (last_run_at IS NULL OR ${LAST_RUN_DAY} < $2::date) RETURNING id`,
      [id, date]
    );
    return res.rows.length > 0;
  },
};
