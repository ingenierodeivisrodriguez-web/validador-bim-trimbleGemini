import { randomUUID } from "node:crypto";
import { round1, summarizeDisciplines } from "../services/progressService";
import { currentGoal, displayDate, snapshotExists } from "../services/reportSnapshots";
import { ReportData, Snapshot, SnapshotStore } from "../types/report";

type Stored = Snapshot & { report: ReportData };

const toSnapshot = (id: string, label: string, report: ReportData, createdBy: string): Stored => ({
  id, label, cutDate: report.cutDate, globalPercent: report.globalPercent, designPercent: report.designPercent,
  modelPercent: report.modelPercent, gapPercent: report.gapPercent, goal: currentGoal(report.milestones), createdBy,
  disciplines: report.disciplines.map(({ code, name, percent, designPercent, modelPercent, gapPercent }) => ({
    code, name, percent, designPercent, modelPercent, gapPercent,
  })),
  report,
});

// Fecha y qué parte del avance de hoy se había logrado
const HISTORY: Array<[string, number]> = [
  ["2026-09-21", 0.45], ["2026-10-06", 0.55], ["2026-10-27", 0.66], ["2026-11-17", 0.76], ["2026-12-15", 0.93],
];

function pastReport(current: ReportData, cutDate: string, share: number): ReportData {
  const disciplines = current.disciplines.map((d, i) => {
    // Each discipline goes at its own pace, with the model behind the design
    const own = Math.min(1, share + (((i * 7) % 5) - 2) * 0.03);
    const part = (value: number | null, factor: number) => (value === null ? null : round1(value * factor));
    const designPercent = part(d.designPercent, own);
    const modelPercent = part(d.modelPercent, own - 0.08);
    return {
      ...d, designPercent, modelPercent, percent: part(d.percent, own - 0.04),
      gapPercent: designPercent === null || modelPercent === null ? null : round1(designPercent - modelPercent),
    };
  });
  return { ...current, ...summarizeDisciplines(disciplines), cutDate };
}

let snapshots: Stored[] | null = null;

/** Cortes de ejemplo; los que se guarden viven en memoria hasta reiniciar el servidor. */
export function demoSnapshotStore(current: () => Promise<ReportData>): SnapshotStore {
  const all = async () => {
    if (!snapshots) {
      const report = await current();
      snapshots ??= HISTORY.map(([date, share], i) =>
        toSnapshot(`corte-${i + 1}`, `Informe ${displayDate(date)}`, pastReport(report, date, share), "carlos@selvia.com")
      );
    }
    return snapshots;
  };
  const view = ({ report: _report, ...snapshot }: Stored): Snapshot => snapshot;
  return {
    list: async () => [...(await all())].sort((a, b) => b.cutDate.localeCompare(a.cutDate)).map(view),
    getReport: async (_projectId, id) => (await all()).find((s) => s.id === id)?.report ?? null,
    async save(_projectId, label, data, userEmail, replace) {
      const list = await all();
      const existing = list.findIndex((s) => s.cutDate === data.cutDate);
      if (existing >= 0 && !replace) throw snapshotExists(data.cutDate);
      if (existing >= 0) list.splice(existing, 1);
      // Copy: the demo checklist keeps changing in memory
      const saved = toSnapshot(`corte-${randomUUID()}`, label, structuredClone(data), userEmail);
      list.push(saved);
      return view(saved);
    },
  };
}
