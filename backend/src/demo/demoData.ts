import { FolderRule } from "../types/projectAdmin";
import {
  ChecklistItem, MilestoneItem, ModelChangeItem, ModelProperty, ProjectDiscipline, ProjectUserRole, ValidationScope,
} from "../types/validator";

export const demoDisciplines: Array<ProjectDiscipline & { isActive: boolean }> = [
  { code: "ARQUITECTURA", name: "Arquitectura", weight: 3, isCritical: true, isActive: true },
  { code: "ESTRUCTURA", name: "Estructura", weight: 3, isCritical: true, isActive: true },
  { code: "HIDROSANITARIA", name: "Hidrosanitaria", weight: 2, isCritical: true, isActive: true },
  { code: "ELECTRICA", name: "Eléctrica", weight: 2, isCritical: true, isActive: true },
  { code: "HVAC", name: "Aire acondicionado y ventilación", weight: 2, isCritical: false, isActive: true },
  { code: "RED_INCENDIOS", name: "Red contra incendios", weight: 2, isCritical: false, isActive: true },
  { code: "GEOTECNIA", name: "Geotecnia", weight: 1, isCritical: false, isActive: true },
  { code: "VOZ_DATOS", name: "Voz y datos", weight: 1, isCritical: false, isActive: true },
  { code: "GAS", name: "Gas natural", weight: 1, isCritical: false, isActive: true },
  { code: "SEGURIDAD_HUMANA", name: "Seguridad humana", weight: 1, isCritical: false, isActive: true },
  { code: "PAISAJISMO", name: "Paisajismo", weight: 1, isCritical: false, isActive: true },
  { code: "URBANISMO", name: "Urbanismo y vías", weight: 1, isCritical: false, isActive: true },
];

const item = (
  id: string, discipline: string, validationScope: ValidationScope, status: ChecklistItem["status"],
  weight: number, title: string, description: string, extra: Partial<ChecklistItem> = {}
): ChecklistItem => ({
  id, discipline, validationScope, status, weight, title, description, sourceType: "MANUAL", ...extra,
});

export const demoChecklist: ChecklistItem[] = [
  item("chk-1", "URBANISMO", "MODELO_BIM", "CUMPLE", 2, "Coordinación Espacial General", "Sistema georreferenciado verificado según plano base"),
  item("chk-2", "ESTRUCTURA", "DISENO_PDF", "OBSERVACION", 2, "IA: Escalera 3D vs. Plano Detalle", "Escalera modelada en Torre 1 sin lámina de detalle en carpeta PDF", { sourceType: "IA_CRUCE", linkedElementId: "#401105" }),
  item("chk-3", "ESTRUCTURA", "DISENO_PDF", "OBSERVACION", 2, "IA: Columnas 3D vs. Despiece Acero", "Faltan despieces de acero para C-12 y C-14 en plano E-04.pdf", { sourceType: "IA_CRUCE", evidencePdfName: "E-04.pdf", evidencePdfPage: 2, linkedElementId: "#401292" }),
  item("chk-4", "HVAC", "MODELO_BIM", "OBSERVACION", 3, "Interferencias Ductos vs Estructura", "14 colisiones detectadas entre ductos Nivel 3 y vigas estructurales", { sourceType: "CLASH", linkedElementId: "#401550" }),
  item("chk-5", "ARQUITECTURA", "MODELO_BIM", "CUMPLE", 2, "Accesibilidad y Rutas de Evacuación", "Anchos mínimos de pasillos y salidas verificados"),
  item("chk-6", "ARQUITECTURA", "DISENO_PDF", "CUMPLE", 3, "Plantas y cortes completos", "Plantas N1 a N12, cortes A-A y B-B emitidos"),
  item("chk-7", "ARQUITECTURA", "MODELO_BIM", "PENDIENTE", 1, "Cuadro de puertas y ventanas", "Falta codificar ventanas del Nivel 4"),
  item("chk-8", "ESTRUCTURA", "DISENO_PDF", "CUMPLE", 4, "Memorias de cálculo NSR-10", "Memorias firmadas y cargadas"),
  item("chk-9", "ESTRUCTURA", "MODELO_BIM", "CUMPLE", 4, "Modelo de cimentación y columnas", "Pilotes, dados y columnas modelados hasta cubierta"),
  item("chk-10", "HIDROSANITARIA", "DISENO_PDF", "CUMPLE", 3, "Planos de suministro y desagües", "Plantas e isométricos emitidos"),
  item("chk-11", "HIDROSANITARIA", "MODELO_BIM", "OBSERVACION", 2, "Pendientes de desagües", "3 tramos del Nivel 2 con pendiente menor al 1 %"),
  item("chk-12", "HIDROSANITARIA", "MODELO_BIM", "CUMPLE", 2, "Pases en losa coordinados", "Pases verificados con estructura"),
  item("chk-13", "ELECTRICA", "DISENO_PDF", "CUMPLE", 3, "Diagrama unifilar", "Unifilar y cuadros de carga según RETIE"),
  item("chk-14", "ELECTRICA", "MODELO_BIM", "PENDIENTE", 2, "Bandejas portacables", "Sin modelar en Niveles 9 a 12"),
  item("chk-15", "HVAC", "DISENO_PDF", "CUMPLE", 2, "Planos de ductería", "Plantas de ductos y equipos emitidas"),
  item("chk-16", "RED_INCENDIOS", "DISENO_PDF", "CUMPLE", 2, "Cálculo hidráulico de rociadores", "Memoria según NFPA 13 cargada"),
  item("chk-17", "RED_INCENDIOS", "MODELO_BIM", "CUMPLE", 2, "Rociadores modelados", "Cobertura verificada en todos los niveles"),
  item("chk-18", "GEOTECNIA", "DISENO_PDF", "CUMPLE", 2, "Estudio de suelos", "Informe definitivo con 6 sondeos"),
  item("chk-19", "GEOTECNIA", "MODELO_BIM", "PENDIENTE", 1, "Superficie de terreno", "Falta actualizar con la topografía final"),
  item("chk-20", "VOZ_DATOS", "DISENO_PDF", "PENDIENTE", 1, "Planos RITEL", "En elaboración por el diseñador"),
  item("chk-21", "VOZ_DATOS", "MODELO_BIM", "PENDIENTE", 1, "Cuartos técnicos", "Sin modelar"),
  item("chk-22", "GAS", "DISENO_PDF", "CUMPLE", 1, "Isométrico de gas", "Aprobado por la empresa de servicios"),
  item("chk-23", "GAS", "MODELO_BIM", "CUMPLE", 1, "Red de gas modelada", "Montantes y centros de medición"),
  item("chk-24", "SEGURIDAD_HUMANA", "DISENO_PDF", "CUMPLE", 1, "Planos de evacuación", "Rutas y señalización según NSR-10 Título K"),
  item("chk-25", "SEGURIDAD_HUMANA", "MODELO_BIM", "OBSERVACION", 1, "Barandas y pasamanos", "Altura por corregir en escalera de emergencia"),
  item("chk-26", "PAISAJISMO", "DISENO_PDF", "CUMPLE", 1, "Plan de siembra", "Especies y densidades definidas"),
  item("chk-27", "PAISAJISMO", "MODELO_BIM", "PENDIENTE", 1, "Mobiliario exterior", "Sin modelar"),
  item("chk-28", "URBANISMO", "DISENO_PDF", "CUMPLE", 1, "Perfiles viales", "Perfiles y rasantes aprobados"),
];

export const demoMilestones: Array<Omit<MilestoneItem, "isGateLocked" | "lockReason">> = [
  { id: "ms-1", name: "Anteproyecto", order: 1, status: "COMPLETADO", gateMinPercent: 100, dueDate: "2026-11-01" },
  { id: "ms-2", name: "Diseño Básico", order: 2, status: "EN_CURSO", gateMinPercent: 90, dueDate: "2027-01-30" },
  { id: "ms-3", name: "Diseño Ejecutivo", order: 3, status: "PENDIENTE", gateMinPercent: 90, dueDate: "2027-03-15" },
  { id: "ms-4", name: "Aprobación Final", order: 4, status: "PENDIENTE", gateMinPercent: 100, dueDate: "2027-04-30" },
];

export const demoRoles: ProjectUserRole[] = [
  { id: "r-1", user_email: "carlos@selvia.com", role_code: "COORDINADOR_BIM", allowed_disciplines: [], is_active: true },
  { id: "r-2", user_email: "laura@selvia.com", role_code: "DISENADOR", allowed_disciplines: ["ESTRUCTURA", "GEOTECNIA"], is_active: true },
  { id: "r-3", user_email: "andres@selvia.com", role_code: "DISENADOR", allowed_disciplines: ["HIDROSANITARIA", "HVAC", "GAS"], is_active: true },
  { id: "r-4", user_email: "gerencia@selvia.com", role_code: "LECTOR_GERENCIA", allowed_disciplines: [], is_active: true },
];

export const demoFolderRules: FolderRule[] = demoDisciplines.map((d, i) => ({
  id: `fr-${i + 1}`,
  discipline: d.code,
  model_folder_path: `/M3D/${d.code}`,
  docs_folder_path: `/PDF/${d.code}`,
  ai_enabled: true,
}));

const property = (group: string, name: string, previous: string | null, current: string | null): ModelProperty => ({
  group, name, previous, current,
});

const change = (
  item: Omit<ModelChangeItem, "modelName" | "fromVersion" | "toVersion">
): ModelChangeItem => ({ ...item, modelName: "ESTRUCTURA.rvt", fromVersion: "Rev. 03", toVersion: "Rev. 04" });

export const demoChanges: ModelChangeItem[] = [
  change({
    id: "chg-1", elementId: "#401292", elementName: "Columna C-14", category: "Structural Column",
    changeType: "PARAMETRO", detailSummary: "Cambio de parámetro (Resistencia f'c)",
    previousValue: "28 MPa", newValue: "35 MPa", revalidated: false,
    properties: [
      property("Estructura", "Resistencia f'c", "28 MPa", "35 MPa"),
      property("Dimensiones", "Sección", "0.50 x 0.50 m", "0.50 x 0.50 m"),
      property("Materiales", "Material", "Concreto", "Concreto"),
      property("Ubicación", "Nivel", "Nivel 2", "Nivel 2"),
    ],
  }),
  change({
    id: "chg-2", elementId: "#38841", elementName: "Viga V-202", category: "Structural Framing",
    changeType: "ELIMINADO", detailSummary: "Elemento eliminado en Rev. 04 (Nivel 2)", revalidated: false,
    properties: [
      property("Dimensiones", "Sección", "0.30 x 0.50 m", null),
      property("Materiales", "Material", "Concreto", null),
      property("Ubicación", "Nivel", "Nivel 2", null),
    ],
  }),
  change({
    id: "chg-3", elementId: "#401105", elementName: "Escalera N3", category: "Stairs",
    changeType: "MODIFICADO", detailSummary: "Geometría desplazada +15 cm en Núcleo Central", revalidated: false,
    properties: [
      property("Ubicación", "Desfase base", "0.00 m", "0.15 m"),
      property("Dimensiones", "Número de contrahuellas", "18", "18"),
      property("Ubicación", "Nivel", "Nivel 3", "Nivel 3"),
    ],
  }),
  change({
    id: "chg-4", elementId: "#409812", elementName: "Losa N4", category: "Slab",
    changeType: "AGREGADO", detailSummary: "Elemento agregado (Nivel 4 · Forjado)", revalidated: true,
    properties: [
      property("Dimensiones", "Espesor", null, "0.12 m"),
      property("Materiales", "Material", null, "Concreto"),
      property("Ubicación", "Nivel", null, "Nivel 4"),
    ],
  }),
];
