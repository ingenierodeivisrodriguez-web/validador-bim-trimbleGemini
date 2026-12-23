import { env } from "../config/env";
import { AppError } from "../middleware/errorHandler";

export const PLAN_CODES = ["PROYECTO", "EMPRESA"] as const;
export type PlanCode = (typeof PLAN_CODES)[number];

export const EMPRESA_MIN_PROJECTS = 5;
export const EMPRESA_MAX_PROJECTS = 10;
export const LICENSE_MONTHS = 12;

const invalid = (message: string) => new AppError(400, "VALIDATION_ERROR", message);

/** PROYECTO siempre es 1 proyecto; EMPRESA, de 5 a 10. Usuarios ilimitados en ambos. */
export function parsePlan(planCode: unknown, projects: unknown): { planCode: PlanCode; maxProjects: number } {
  if (!PLAN_CODES.includes(planCode as PlanCode)) throw invalid("El plan debe ser PROYECTO o EMPRESA.");
  if (planCode === "PROYECTO") {
    if (projects !== undefined && projects !== 1) throw invalid("El plan PROYECTO cubre un solo proyecto.");
    return { planCode, maxProjects: 1 };
  }
  if (!Number.isInteger(projects) || Number(projects) < EMPRESA_MIN_PROJECTS || Number(projects) > EMPRESA_MAX_PROJECTS) {
    throw invalid(`El plan EMPRESA cubre de ${EMPRESA_MIN_PROJECTS} a ${EMPRESA_MAX_PROJECTS} proyectos.`);
  }
  return { planCode: "EMPRESA", maxProjects: Number(projects) };
}

/** Precio anual en centavos de COP. Siempre lo calcula el servidor. */
export function priceInCents(planCode: PlanCode, projects: number): number {
  const pesos = planCode === "PROYECTO" ? env.priceProyectoCop : env.priceEmpresaPerProjectCop * projects;
  if (!Number.isSafeInteger(pesos) || pesos <= 0) {
    throw new AppError(503, "PRICING_NOT_CONFIGURED", "Los precios de las licencias aún no están configurados.");
  }
  return pesos * 100;
}

/** Suma meses sin pasarse de mes: 31 de enero + 1 mes es 28 o 29 de febrero. */
export function addMonths(from: Date, months: number): Date {
  const result = new Date(from);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

export const quotaExceeded = (used: number, max: number) =>
  new AppError(409, "LICENSE_QUOTA_EXCEEDED", `La licencia cubre ${max} proyecto(s) y ya usa ${used}.`, { used, max });

export const belowCurrentPlan = (max: number) =>
  new AppError(409, "PLAN_BELOW_CURRENT", `La licencia actual cubre ${max} proyectos. Renueva con ese cupo o uno mayor.`, { max });
