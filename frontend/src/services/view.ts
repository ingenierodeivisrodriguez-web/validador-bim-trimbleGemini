import type { CompanyLicense, DisciplineProgress, MilestoneItem, UserRole } from "../types";

/** Textos y cálculos de las pantallas, sin React para poder probarlos. */

export const formatPercent = (n: number | null) => (n === null ? "sin ítems" : `${n}%`);
export const formatPoints = (n: number | null) => (n === null ? "–" : `${n > 0 ? "+" : ""}${n} pts`);
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** AAAA-MM-DD o fecha con hora a DD-MM-AAAA, en hora de Colombia. */
export function formatDate(value: string): string {
  const day = value.length > 10
    ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date(value))
    : value;
  return day.split("-").reverse().join("-");
}

export const formatCop = (cents: number) => `$${Math.round(cents / 100).toLocaleString("es-CO")} COP`;

export const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());

export const ROLE_NAMES: Record<UserRole, string> = {
  COORDINADOR_BIM: "Coordinador BIM", DISENADOR: "Diseñador", LECTOR_GERENCIA: "Lector (gerencia)",
};

const lowestFirst = (a: DisciplineProgress, b: DisciplineProgress) => (a.percent ?? 0) - (b.percent ?? 0);

/** Las que más urgen: primero las críticas y, si no completan el cupo, las de menor avance. */
export function priorityDisciplines(disciplines: DisciplineProgress[], count = 4): DisciplineProgress[] {
  const critical = disciplines.filter((d) => d.isCritical).sort(lowestFirst);
  const others = disciplines.filter((d) => !d.isCritical).sort(lowestFirst);
  return [...critical, ...others].slice(0, count);
}

export const currentMilestone = (milestones: MilestoneItem[]): MilestoneItem | undefined =>
  [...milestones].sort((a, b) => a.order - b.order).find((m) => m.status !== "COMPLETADO");

/** Disciplinas por debajo del mínimo del hito en curso. */
export function disciplinesAtRisk(disciplines: DisciplineProgress[], milestones: MilestoneItem[]) {
  const milestone = currentMilestone(milestones);
  if (!milestone) return null;
  const atRisk = disciplines.filter((d) => (d.percent ?? 0) < milestone.gateMinPercent).sort(lowestFirst);
  return { milestone, atRisk };
}

export const progressTone = (n: number | null) => ((n ?? 0) >= 80 ? "ok" : (n ?? 0) >= 40 ? "warn" : "bad");

export const daysUntil = (date: string, from = today()) => Math.round((Date.parse(date) - Date.parse(from)) / 86_400_000);

export function licenseState(l: Pick<CompanyLicense, "status" | "expiresAt">, now = Date.now()) {
  if (l.status === "SUSPENDIDA") return "SUSPENDIDA" as const;
  return l.status === "VENCIDA" || Date.parse(l.expiresAt) <= now ? ("VENCIDA" as const) : ("ACTIVA" as const);
}

export const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toLocaleString("es-CO", { maximumFractionDigits: 1 })} MB`;

/** La carpeta misma o cualquiera de sus subcarpetas. */
export const inFolder = (path: string, folder: string | null) =>
  folder !== null && (path === folder || path.startsWith(`${folder}/`));

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Archivos de la carpeta (o de todo el proyecto) que coinciden con la búsqueda; lo marcado no se oculta por carpeta. */
export function visibleFiles<T extends { id: string; name: string; folderPath: string }>(
  files: T[], { folder, showAll, ids, text }: { folder: string | null; showAll: boolean; ids: string[]; text: string }
): T[] {
  const words = plain(text).split(/\s+/).filter(Boolean);
  return files.filter((f) => {
    if (!showAll && !inFolder(f.folderPath, folder) && !ids.includes(f.id)) return false;
    const target = plain(`${f.folderPath}/${f.name}`);
    return words.every((w) => target.includes(w));
  });
}
