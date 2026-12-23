import { ChecklistItem, DisciplineProgress, ProjectDiscipline, ProjectProgress } from "../types/validator";

export const round1 = (n: number) => Math.round(n * 10) / 10;

/** Percentage of the weight that is CUMPLE. Null when there is nothing to evaluate. */
function weightedPercent(items: ChecklistItem[]): number | null {
  const total = items.reduce((sum, i) => sum + i.weight, 0);
  if (total === 0) return null;
  const done = items.reduce((sum, i) => sum + (i.status === "CUMPLE" ? i.weight : 0), 0);
  return round1((done / total) * 100);
}

/** Average between disciplines, by discipline weight, skipping those without data. */
function averageByDiscipline(
  rows: DisciplineProgress[],
  pick: (d: DisciplineProgress) => number | null
): number | null {
  let weight = 0;
  let sum = 0;
  for (const row of rows) {
    const value = pick(row);
    if (value === null) continue;
    weight += row.weight;
    sum += value * row.weight;
  }
  return weight === 0 ? null : round1(sum / weight);
}

const gap = (design: number | null, model: number | null) =>
  design === null || model === null ? null : round1(design - model);

/**
 * D = avance de ítems DISENO_PDF, M = avance de ítems MODELO_BIM, brecha = D - M.
 * Los ítems sin clasificar cuentan en el avance de la disciplina, no en D ni en M.
 */
export function calculateProgress(
  disciplines: ProjectDiscipline[],
  items: ChecklistItem[]
): ProjectProgress {
  const rows = disciplines.map((d): DisciplineProgress => {
    const own = items.filter((i) => i.discipline === d.code);
    const designPercent = weightedPercent(own.filter((i) => i.validationScope === "DISENO_PDF"));
    const modelPercent = weightedPercent(own.filter((i) => i.validationScope === "MODELO_BIM"));
    return {
      ...d,
      percent: weightedPercent(own),
      designPercent,
      modelPercent,
      gapPercent: gap(designPercent, modelPercent),
    };
  });
  return summarizeDisciplines(rows);
}

/** Global, D y M del proyecto a partir de sus disciplinas. */
export function summarizeDisciplines(rows: DisciplineProgress[]): ProjectProgress {
  const designPercent = averageByDiscipline(rows, (d) => d.designPercent);
  const modelPercent = averageByDiscipline(rows, (d) => d.modelPercent);
  return {
    globalPercent: averageByDiscipline(rows, (d) => d.percent) ?? 0,
    designPercent,
    modelPercent,
    gapPercent: gap(designPercent, modelPercent),
    disciplines: rows,
  };
}

export interface GateResult {
  blocked: boolean;
  reason?: string;
  details: {
    gateMinPercent: number;
    globalPercent: number;
    criticalDisciplines: Array<{ code: string; name: string; percent: number | null }>;
  };
}

/** Una disciplina crítica sin ítems también bloquea: nadie la ha validado. */
export function evaluateGate(progress: ProjectProgress, gateMinPercent: number): GateResult {
  const criticalDisciplines = progress.disciplines
    .filter((d) => d.isCritical && (d.percent === null || d.percent < gateMinPercent))
    .map(({ code, name, percent }) => ({ code, name, percent }));
  const reasons: string[] = [];
  if (progress.globalPercent < gateMinPercent) reasons.push(`global ${progress.globalPercent}%`);
  for (const d of criticalDisciplines) {
    reasons.push(`${d.name} ${d.percent === null ? "sin ítems" : `${d.percent}%`}`);
  }
  return {
    blocked: reasons.length > 0,
    reason: reasons.length > 0 ? `Mínimo ${gateMinPercent}%: ${reasons.join(", ")}` : undefined,
    details: { gateMinPercent, globalPercent: progress.globalPercent, criticalDisciplines },
  };
}
