import { ProjectDiscipline } from "../types/validator";

/** Lista de partida para un proyecto nuevo. El Coordinador BIM la ajusta después. */
export const INITIAL_DISCIPLINES: readonly ProjectDiscipline[] = [
  { code: "ARQUITECTURA", name: "Arquitectura", weight: 3, isCritical: true },
  { code: "ESTRUCTURA", name: "Estructura", weight: 3, isCritical: true },
  { code: "HIDROSANITARIA", name: "Hidrosanitaria", weight: 2, isCritical: true },
  { code: "ELECTRICA", name: "Eléctrica", weight: 2, isCritical: true },
  { code: "HVAC", name: "Aire acondicionado y ventilación", weight: 2, isCritical: false },
  { code: "RED_INCENDIOS", name: "Red contra incendios", weight: 2, isCritical: false },
  { code: "GEOTECNIA", name: "Geotecnia", weight: 1, isCritical: false },
  { code: "VOZ_DATOS", name: "Voz y datos", weight: 1, isCritical: false },
  { code: "GAS", name: "Gas natural", weight: 1, isCritical: false },
  { code: "SEGURIDAD_HUMANA", name: "Seguridad humana", weight: 1, isCritical: false },
  { code: "PAISAJISMO", name: "Paisajismo", weight: 1, isCritical: false },
  { code: "URBANISMO", name: "Urbanismo y vías", weight: 1, isCritical: false },
];

export const missingInitialDisciplines = (existing: ProjectDiscipline[]) =>
  INITIAL_DISCIPLINES.filter((d) => !existing.some((e) => e.code === d.code));
