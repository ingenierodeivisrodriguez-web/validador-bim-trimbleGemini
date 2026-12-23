import { AppError } from "../middleware/errorHandler";
import {
  Goal, PaceStatus, Snapshot, SnapshotComparison, SnapshotStore, Trend, TrendSet,
} from "../types/report";
import { MilestoneItem } from "../types/validator";
import { getDbPool, withTransaction, writeAuditLog } from "./db";
import { round1 } from "./progressService";

const DAY = 86_400_000;

/** El servidor corre en UTC: desde las 7 p. m. en Colombia ya sería "mañana". */
export const today = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(now);

/** 2026-12-15 -> 15-12-2026 */
export const displayDate = (iso: string) => iso.split("-").reverse().join("-");

export function currentGoal(milestones: MilestoneItem[]): Goal | null {
  const next = [...milestones].sort((a, b) => a.order - b.order).find((m) => m.status !== "COMPLETADO" && m.dueDate);
  return next ? { name: next.name, date: next.dueDate, minPercent: next.gateMinPercent } : null;
}

export const snapshotExists = (date: string) =>
  new AppError(409, "SNAPSHOT_EXISTS", `Ya hay un corte guardado del ${displayDate(date)}. Confirma si quieres reemplazarlo.`);

const weeksBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / (7 * DAY);

function trend(previous: number | null, current: number | null, weeks: number, goal: Goal | null, weeksLeft: number): Trend {
  const change = previous === null || current === null ? null : current - previous;
  const pace = change === null || weeks <= 0 ? null : change / weeks;
  const missing = goal && current !== null ? goal.minPercent - current : null;
  const required = missing === null || missing <= 0 || weeksLeft <= 0 ? null : missing / weeksLeft;

  let status: PaceStatus | null = null;
  if (missing !== null && missing <= 0) status = "LOGRADA";
  else if (missing !== null && weeksLeft <= 0) status = "VENCIDA";
  else if (required !== null && pace !== null) {
    status = pace >= required ? "CUMPLE" : pace >= required / 2 ? "AJUSTE" : "BAJO";
  }
  return {
    previous, current,
    change: change === null ? null : round1(change),
    pacePerWeek: pace === null ? null : round1(pace),
    requiredPerWeek: required === null ? null : round1(required),
    status,
  };
}

/**
 * Compara dos cortes, en cualquier orden. El ritmo requerido es lo que falta
 * para el mínimo del hito, repartido en las semanas entre el último corte y su fecha.
 */
export function compareSnapshots(a: Snapshot, b: Snapshot): SnapshotComparison {
  const [from, to] = a.cutDate <= b.cutDate ? [a, b] : [b, a];
  const weeks = weeksBetween(from.cutDate, to.cutDate);
  const weeksLeft = to.goal ? weeksBetween(to.cutDate, to.goal.date) : 0;
  type Values = { designPercent: number | null; modelPercent: number | null } | undefined;
  const set = (before: Values, now: Values, percentBefore: number | null, percentNow: number | null): TrendSet => ({
    percent: trend(percentBefore, percentNow, weeks, to.goal, weeksLeft),
    design: trend(before?.designPercent ?? null, now?.designPercent ?? null, weeks, to.goal, weeksLeft),
    model: trend(before?.modelPercent ?? null, now?.modelPercent ?? null, weeks, to.goal, weeksLeft),
  });

  // Disciplines removed since the first cut stay visible at the end
  const removed = from.disciplines.filter((d) => !to.disciplines.some((n) => n.code === d.code));
  const disciplines = [...to.disciplines, ...removed].map(({ code, name }) => {
    const before = from.disciplines.find((d) => d.code === code);
    const now = to.disciplines.find((d) => d.code === code);
    return {
      code, name,
      ...set(before, now, before?.percent ?? null, now?.percent ?? null),
      previousGap: before?.gapPercent ?? null,
      currentGap: now?.gapPercent ?? null,
    };
  });
  const { disciplines: _from, ...fromSummary } = from;
  const { disciplines: _to, ...toSummary } = to;
  return {
    from: fromSummary, to: toSummary, weeks: round1(weeks), goal: to.goal,
    global: set(from, to, from.globalPercent, to.globalPercent),
    disciplines,
  };
}

const num = (value: unknown) => (value === null || value === undefined ? null : Number(value));

export const dbSnapshotStore: SnapshotStore = {
  async list(projectId) {
    const db = getDbPool();
    const cuts = await db.query(
      `SELECT id, label, TO_CHAR(cut_date, 'YYYY-MM-DD') AS cut_date, global_percent, design_percent, model_percent,
              gap_percent, goal_name, TO_CHAR(goal_date, 'YYYY-MM-DD') AS goal_date, goal_percent, created_by
       FROM public.report_snapshots WHERE trimble_project_id = $1 ORDER BY cut_date DESC`,
      [projectId]
    );
    const rows = await db.query(
      `SELECT d.snapshot_id, d.discipline_code, d.discipline_name, d.progress_percent, d.design_percent,
              d.model_percent, d.gap_percent
       FROM public.report_snapshot_disciplines d
       JOIN public.report_snapshots s ON s.id = d.snapshot_id
       WHERE s.trimble_project_id = $1 ORDER BY d.discipline_name`,
      [projectId]
    );
    const bySnapshot = new Map<string, Snapshot["disciplines"]>();
    for (const r of rows.rows) {
      const list = bySnapshot.get(r.snapshot_id) ?? [];
      list.push({
        code: r.discipline_code, name: r.discipline_name, percent: num(r.progress_percent),
        designPercent: num(r.design_percent), modelPercent: num(r.model_percent), gapPercent: num(r.gap_percent),
      });
      bySnapshot.set(r.snapshot_id, list);
    }
    return cuts.rows.map((r): Snapshot => ({
      id: r.id, label: r.label, cutDate: r.cut_date, globalPercent: Number(r.global_percent),
      designPercent: num(r.design_percent), modelPercent: num(r.model_percent), gapPercent: num(r.gap_percent),
      goal: r.goal_date ? { name: r.goal_name, date: r.goal_date, minPercent: Number(r.goal_percent) } : null,
      createdBy: r.created_by, disciplines: bySnapshot.get(r.id) ?? [],
    }));
  },

  async getReport(projectId, id) {
    const res = await getDbPool().query(
      "SELECT report FROM public.report_snapshots WHERE trimble_project_id = $1 AND id::text = $2", [projectId, id]
    );
    return res.rows[0]?.report ?? null;
  },

  async save(projectId, label, data, userEmail, replace) {
    const goal = currentGoal(data.milestones);
    const id = await withTransaction(async (db) => {
      if (replace) {
        await db.query("DELETE FROM public.report_snapshots WHERE trimble_project_id = $1 AND cut_date = $2", [projectId, data.cutDate]);
      }
      const inserted = await db.query(
        `INSERT INTO public.report_snapshots
           (trimble_project_id, label, cut_date, global_percent, design_percent, model_percent,
            goal_name, goal_date, goal_percent, report, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (trimble_project_id, cut_date) DO NOTHING RETURNING id`,
        [
          projectId, label, data.cutDate, data.globalPercent, data.designPercent, data.modelPercent,
          goal?.name ?? null, goal?.date ?? null, goal?.minPercent ?? null, JSON.stringify(data), userEmail,
        ]
      );
      if (inserted.rows.length === 0) throw snapshotExists(data.cutDate);
      await db.query(
        `INSERT INTO public.report_snapshot_disciplines
           (snapshot_id, discipline_code, discipline_name, progress_percent, design_percent, model_percent)
         SELECT $1, d.code, d.name, d.percent, d."designPercent", d."modelPercent"
         FROM jsonb_to_recordset($2::jsonb) AS d(
           code TEXT, name TEXT, percent NUMERIC, "designPercent" NUMERIC, "modelPercent" NUMERIC)`,
        [inserted.rows[0].id, JSON.stringify(data.disciplines)]
      );
      return inserted.rows[0].id as string;
    });
    await writeAuditLog(projectId, userEmail, "GUARDAR_CORTE", { snapshotId: id, cutDate: data.cutDate, replace });
    return (await this.list(projectId)).find((s) => s.id === id)!;
  },
};
