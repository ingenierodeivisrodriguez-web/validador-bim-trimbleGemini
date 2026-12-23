import { AppError } from "../middleware/errorHandler";
import { ChecklistInput, MilestoneInput } from "../types/planning";

const invalid = (message: string) => new AppError(400, "VALIDATION_ERROR", message);

export const milestoneNotFound = () => new AppError(404, "NOT_FOUND", "Hito no encontrado.");
export const milestoneCompleted = () =>
  new AppError(409, "MILESTONE_COMPLETED", "Un hito ya aprobado no se puede editar ni borrar.");
export const itemNotFound = () => new AppError(404, "NOT_FOUND", "Ítem no encontrado.");

function parseText(value: unknown, label: string, max: number, required = true): string {
  const text = typeof value === "string" ? value.trim() : "";
  if ((required && !text) || typeof value !== "string" || text.length > max) {
    throw invalid(`${label}: escribe un texto de máximo ${max} caracteres.`);
  }
  return text;
}

function parseInteger(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 100) {
    throw invalid(`${label} debe ser un número entero de 1 a 100.`);
  }
  return value;
}

function parseDate(value: unknown): string {
  const date = typeof value === "string" && /^20\d{2}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw invalid("La fecha límite no es válida.");
  }
  return value as string;
}

/** Valida solo los campos enviados. */
export function parseMilestoneChanges(body: Record<string, unknown>): Partial<MilestoneInput> {
  const changes: Partial<MilestoneInput> = {};
  if (body.name !== undefined) changes.name = parseText(body.name, "Nombre del hito", 100);
  if (body.gateMinPercent !== undefined) changes.gateMinPercent = parseInteger(body.gateMinPercent, "El avance mínimo");
  if (body.dueDate !== undefined) changes.dueDate = parseDate(body.dueDate);
  return changes;
}

export function parseChecklistChanges(body: Record<string, unknown>, knownCodes: string[]): Partial<ChecklistInput> {
  const changes: Partial<ChecklistInput> = {};
  if (body.discipline !== undefined) {
    if (!knownCodes.includes(body.discipline as string)) throw invalid("La disciplina debe existir en el proyecto.");
    changes.discipline = body.discipline as string;
  }
  if (body.title !== undefined) changes.title = parseText(body.title, "Título", 200);
  if (body.description !== undefined) changes.description = parseText(body.description, "Descripción", 2000, false);
  if (body.weight !== undefined) changes.weight = parseInteger(body.weight, "El peso");
  if (body.validationScope !== undefined) {
    if (body.validationScope !== "DISENO_PDF" && body.validationScope !== "MODELO_BIM") {
      throw invalid("Indica si el ítem revisa el diseño (PDF) o el modelo (BIM).");
    }
    changes.validationScope = body.validationScope;
  }
  return changes;
}

/** Al crear, ningún campo puede faltar. */
export function requireAll<T extends object>(changes: Partial<T>, fields: Array<keyof T>): T {
  if (fields.some((f) => changes[f] === undefined)) throw invalid("Faltan datos obligatorios.");
  return changes as T;
}
