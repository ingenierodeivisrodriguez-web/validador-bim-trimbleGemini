import { AppError } from "../middleware/errorHandler";
import { isUserRole } from "../middleware/access";
import { DisciplineChanges, RoleChanges } from "../types/projectAdmin";
import { ProjectUserRole } from "../types/validator";

const invalid = (message: string) => new AppError(400, "VALIDATION_ERROR", message);

export const defaultFolders = (code: string) => ({ model: `/M3D/${code}`, docs: `/PDF/${code}` });

export const disciplineNotFound = () => new AppError(404, "NOT_FOUND", "Disciplina no encontrada.");
export const disciplineExists = (code: string) =>
  new AppError(409, "DISCIPLINE_EXISTS", `La disciplina ${code} ya existe en el proyecto.`);
export const disciplineInUse = (items: number) =>
  new AppError(409, "DISCIPLINE_IN_USE", `La disciplina tiene ${items} ítem(s) en el checklist. Desactívala en lugar de borrarla.`, { items });
export const lastCoordinator = () =>
  new AppError(409, "LAST_COORDINATOR", "El proyecto debe conservar al menos un Coordinador BIM activo.");

export function parseCode(value: unknown): string {
  const code = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!/^[A-Z0-9_]{2,30}$/.test(code)) {
    throw invalid("El código debe tener de 2 a 30 letras sin tilde, números o guion bajo.");
  }
  return code;
}

/** Ruta desde la raíz del proyecto en Trimble, sin barra final. */
function parseFolder(value: unknown): string {
  const parts = typeof value === "string" ? value.split("/").map((p) => p.trim()) : [];
  const names = parts.slice(1).filter(Boolean);
  if (parts[0] !== "" || names.length === 0 || names.some((n) => n === "." || n === "..") || String(value).length > 500) {
    throw invalid("La carpeta debe ser una ruta desde la raíz del proyecto, por ejemplo /M3D/EST.");
  }
  return `/${names.join("/")}`;
}

function parseBoolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw invalid(`${label} debe ser verdadero o falso.`);
  return value;
}

/** Valida solo los campos enviados. */
export function parseDisciplineChanges(body: Record<string, unknown>): DisciplineChanges {
  const changes: DisciplineChanges = {};
  if (body.name !== undefined) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || name.length > 100) throw invalid("El nombre es obligatorio (máximo 100 caracteres).");
    changes.name = name;
  }
  if (body.weight !== undefined) {
    const weight = body.weight;
    if (typeof weight !== "number" || !(weight >= 0.01 && weight <= 1000)) {
      throw invalid("El peso debe ser un número entre 0,01 y 1000.");
    }
    changes.weight = Math.round(weight * 100) / 100;
  }
  if (body.isCritical !== undefined) changes.isCritical = parseBoolean(body.isCritical, "Crítica");
  if (body.isActive !== undefined) changes.isActive = parseBoolean(body.isActive, "Activa");
  if (body.aiEnabled !== undefined) changes.aiEnabled = parseBoolean(body.aiEnabled, "IA activa");
  if (body.modelFolderPath !== undefined) changes.modelFolderPath = parseFolder(body.modelFolderPath);
  if (body.docsFolderPath !== undefined) changes.docsFolderPath = parseFolder(body.docsFolderPath);
  return changes;
}

/** Rol completo a partir de lo que ya tenía el usuario y lo que se cambia. */
export function parseRole(
  body: Record<string, unknown>,
  current: ProjectUserRole | undefined,
  knownCodes: string[]
): Required<RoleChanges> {
  const role_code = body.role_code ?? current?.role_code;
  if (!isUserRole(role_code)) throw invalid("Debes enviar un rol válido.");
  const allowed = body.allowed_disciplines ?? current?.allowed_disciplines ?? [];
  if (!Array.isArray(allowed) || !allowed.every((code) => knownCodes.includes(code))) {
    throw invalid("Las disciplinas permitidas deben existir en el proyecto.");
  }
  if (role_code === "DISENADOR" && allowed.length === 0) {
    throw invalid("Un diseñador necesita al menos una disciplina del proyecto.");
  }
  return {
    role_code,
    allowed_disciplines: role_code === "DISENADOR" ? [...new Set(allowed)] : [],
    is_active: body.is_active === undefined ? current?.is_active ?? true : parseBoolean(body.is_active, "Activo"),
  };
}
