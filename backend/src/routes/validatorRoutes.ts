import { Router, Request, Response } from "express";
import { env } from "../config/env";
import {
  canUserApproveMilestone,
  canUserEditDiscipline,
  getMasterTechnicalAccessToken,
} from "../services/trimbleAuth";
import { runAiDocumentCrossCheck } from "../services/geminiCrossCheck";
import {
  getAdminDataFromDb,
  getChangesFromDb,
  getChecklistFromDb,
  getDbPool,
  getMilestonesFromDb,
  getUserRoleFromDb,
  updateChecklistStatusInDb,
} from "../services/db";
import {
  generateExecutiveExcelBuffer,
  generateExecutivePdfBuffer,
} from "../services/reportExport";
import {
  ChecklistItem,
  DashboardResponse,
  Discipline,
  MilestoneItem,
  ModelChangeItem,
  UserRole,
} from "../types/validator";

export const validatorRouter = Router();

let demoChecklist: ChecklistItem[] = [
  {
    id: "chk-1",
    discipline: "GENERAL",
    title: "Coordinación Espacial General",
    description: "Sistema georreferenciado verificado según plano base",
    sourceType: "MANUAL",
    status: "CUMPLE",
    weight: 2,
  },
  {
    id: "chk-2",
    discipline: "ESTRUCTURA",
    title: "IA: Escalera 3D vs. Plano Detalle",
    description: "Escalera modelada en Torre 1 sin lámina de detalle en carpeta PDF",
    sourceType: "IA_CRUCE",
    status: "OBSERVACION",
    weight: 2,
    linkedElementId: "#401105",
  },
  {
    id: "chk-3",
    discipline: "ESTRUCTURA",
    title: "IA: Columnas 3D vs. Despiece Acero",
    description: "Faltan despieces de acero para C-12 y C-14 en plano E-04.pdf",
    sourceType: "IA_CRUCE",
    status: "OBSERVACION",
    weight: 2,
    evidencePdfName: "E-04.pdf",
    evidencePdfPage: 2,
    linkedElementId: "#401292",
  },
  {
    id: "chk-4",
    discipline: "MEP",
    title: "Interferencias MEP vs Estructura",
    description: "14 colisiones detectadas entre ductos Nivel 3 y vigas estructurales",
    sourceType: "CLASH",
    status: "OBSERVACION",
    weight: 3,
    linkedElementId: "#401550",
  },
  {
    id: "chk-5",
    discipline: "ARQUITECTURA",
    title: "Accesibilidad y Rutas de Evacuación",
    description: "Anchos mínimos de pasillos y salidas verificados",
    sourceType: "MANUAL",
    status: "CUMPLE",
    weight: 2,
  },
];

let demoMilestones: MilestoneItem[] = [
  {
    id: "ms-1",
    name: "Anteproyecto",
    order: 1,
    status: "COMPLETADO",
    gateMinPercent: 100,
    dueDate: "2026-11-01",
    isGateLocked: false,
  },
  {
    id: "ms-2",
    name: "Diseño Básico",
    order: 2,
    status: "EN_CURSO",
    gateMinPercent: 90,
    dueDate: "2026-12-20",
    isGateLocked: false,
  },
  {
    id: "ms-3",
    name: "Diseño Ejecutivo",
    order: 3,
    status: "PENDIENTE",
    gateMinPercent: 90,
    dueDate: "2027-01-15",
    isGateLocked: true,
    lockReason: "Candado <90% en MEP",
  },
  {
    id: "ms-4",
    name: "Aprobación Final",
    order: 4,
    status: "PENDIENTE",
    gateMinPercent: 100,
    dueDate: "2027-02-01",
    isGateLocked: true,
    lockReason: "Requiere Diseño Ejecutivo completado",
  },
];

let demoChanges: ModelChangeItem[] = [
  {
    id: "chg-1",
    elementId: "#401292",
    elementName: "Columna C-14",
    category: "Structural Column",
    changeType: "PARAMETRO",
    detailSummary: "Cambio de parámetro (Resistencia f'c)",
    previousValue: "28 MPa",
    newValue: "35 MPa",
    revalidated: false,
  },
  {
    id: "chg-2",
    elementId: "#38841",
    elementName: "Viga V-202",
    category: "Structural Framing",
    changeType: "ELIMINADO",
    detailSummary: "Elemento eliminado en Rev. 04 (Nivel 2)",
    revalidated: false,
  },
  {
    id: "chg-3",
    elementId: "#401105",
    elementName: "Escalera N3",
    category: "Stairs",
    changeType: "MODIFICADO",
    detailSummary: "Geometría desplazada +15 cm en Núcleo Central",
    revalidated: false,
  },
  {
    id: "chg-4",
    elementId: "#409812",
    elementName: "Losa N4",
    category: "Slab",
    changeType: "AGREGADO",
    detailSummary: "Elemento agregado (Nivel 4 · Forjado)",
    revalidated: true,
  },
];

let demoRoles = [
  { id: "r-1", user_email: "carlos@selvia.com", role_code: "COORDINADOR_BIM", is_active: true },
  { id: "r-2", user_email: "laura@selvia.com", role_code: "DISENADOR_EST", is_active: true },
  { id: "r-3", user_email: "andres@selvia.com", role_code: "DISENADOR_MEP", is_active: true },
  { id: "r-4", user_email: "gerencia@selvia.com", role_code: "LECTOR_GERENCIA", is_active: true },
];

let demoFolderRules = [
  { id: "fr-1", discipline: "ESTRUCTURA", model_folder_path: "/ESTRUCTURA/TORRE 1/M3D", docs_folder_path: "/ESTRUCTURA/TORRE 1/PDF", ai_enabled: true },
  { id: "fr-2", discipline: "ARQUITECTURA", model_folder_path: "/ARQUITECTURA/TORRE 1/M3D", docs_folder_path: "/ARQUITECTURA/TORRE 1/PDF", ai_enabled: true },
  { id: "fr-3", discipline: "MEP", model_folder_path: "/MEP/TORRE 1/M3D", docs_folder_path: "/MEP/TORRE 1/PDF", ai_enabled: true },
];

function calculateProgress(items: ChecklistItem[]) {
  const byDisc: Record<Discipline, { done: number; total: number }> = {
    ARQUITECTURA: { done: 0, total: 0 },
    ESTRUCTURA: { done: 0, total: 0 },
    MEP: { done: 0, total: 0 },
    GENERAL: { done: 0, total: 0 },
  };

  let totalWeight = 0;
  let doneWeight = 0;

  for (const item of items) {
    byDisc[item.discipline].total += item.weight;
    totalWeight += item.weight;
    if (item.status === "CUMPLE") {
      byDisc[item.discipline].done += item.weight;
      doneWeight += item.weight;
    }
  }

  const pct = (d: Discipline) =>
    byDisc[d].total === 0 ? 100 : Math.round((byDisc[d].done / byDisc[d].total) * 100);

  return {
    globalPercent: totalWeight === 0 ? 0 : Math.round((doneWeight / totalWeight) * 100),
    disciplineProgress: {
      ARQUITECTURA: pct("ARQUITECTURA"),
      ESTRUCTURA: pct("ESTRUCTURA"),
      MEP: pct("MEP"),
      GENERAL: pct("GENERAL"),
    },
  };
}

async function buildDashboardData(
  projectId: string,
  userEmail: string,
  headerRole?: UserRole
): Promise<DashboardResponse> {
  if (env.demoMode) {
    const role = headerRole || "COORDINADOR_BIM";
    const { globalPercent, disciplineProgress } = calculateProgress(demoChecklist);
    const pendingRevalidation = demoChanges.filter((c) => !c.revalidated).length;

    return {
      projectId,
      projectName: "SELVIA - TORRE 1",
      modelName: "TORRE_1_REV04.ifc",
      userEmail,
      role,
      globalPercent,
      disciplineProgress,
      alerts: [
        {
          id: "al-1",
          severity: "warning",
          text: "Regla IA: Escalera sin plano detalle",
          actionLabel: "Revisar",
          targetType: "CHECKLIST",
          targetId: "chk-2",
        },
        {
          id: "al-2",
          severity: "warning",
          text: "Alerta Diseño: Despiece columnas incompleto",
          actionLabel: "Ver PDF",
          targetType: "PDF",
          targetId: "chk-3",
        },
        {
          id: "al-3",
          severity: "danger",
          text: `Hito en riesgo: MEP ${disciplineProgress.MEP}% (vence pronto)`,
          targetType: "TIMELINE",
        },
        {
          id: "al-4",
          severity: "success",
          text: "Candado Hito 3: Bloqueado (<90%)",
          targetType: "TIMELINE",
        },
      ],
      checklist: demoChecklist,
      milestones: demoMilestones,
      changesSummary: {
        fromVersion: "Rev. 03",
        toVersion: "Rev. 04",
        totalChanges: demoChanges.length,
        pendingRevalidation,
      },
    };
  }

  const [role, checklist, changes] = await Promise.all([
    getUserRoleFromDb(projectId, userEmail),
    getChecklistFromDb(projectId),
    getChangesFromDb(projectId),
  ]);
  const { globalPercent, disciplineProgress } = calculateProgress(checklist);
  const milestones = await getMilestonesFromDb(projectId, globalPercent);
  const pendingRevalidation = changes.filter((c) => !c.revalidated).length;

  return {
    projectId,
    projectName: projectId,
    modelName: "Modelo Principal IFC",
    userEmail,
    role,
    globalPercent,
    disciplineProgress,
    alerts: checklist
      .filter((c) => c.status !== "CUMPLE")
      .slice(0, 3)
      .map((c) => ({
        id: `al-${c.id}`,
        severity: "warning" as const,
        text: c.title,
        actionLabel: c.evidencePdfName ? "Ver PDF" : "Revisar",
        targetType: c.evidencePdfName ? ("PDF" as const) : ("CHECKLIST" as const),
        targetId: c.id,
      })),
    checklist,
    milestones,
    changesSummary: {
      fromVersion: "Rev. Anterior",
      toVersion: "Rev. Actual",
      totalChanges: changes.length,
      pendingRevalidation,
    },
  };
}

validatorRouter.get("/dashboard/:projectId", async (req: Request, res: Response) => {
  try {
    const { projectId } = req.params;
    const role = (req.header("x-user-role") as UserRole) || "COORDINADOR_BIM";
    const userEmail = req.header("x-user-email") || "carlos@selvia.com";
    const data = await buildDashboardData(projectId, userEmail, role);
    return res.json(data);
  } catch (err) {
    return res.status(500).json({
      error: err instanceof Error ? err.message : "Error cargando tablero",
    });
  }
});

validatorRouter.patch("/checklist/:itemId", async (req: Request, res: Response) => {
  try {
    const role = (req.header("x-user-role") as UserRole) || "LECTOR_GERENCIA";
    const userEmail = req.header("x-user-email") || "usuario@selvia.com";
    const { status } = req.body as { status?: ChecklistItem["status"] };

    if (!status || !["CUMPLE", "OBSERVACION", "PENDIENTE"].includes(status)) {
      return res.status(400).json({ error: "Estado inválido." });
    }

    if (env.demoMode) {
      const item = demoChecklist.find((i) => i.id === req.params.itemId);
      if (!item) return res.status(404).json({ error: "Ítem no encontrado." });
      if (!canUserEditDiscipline(role, item.discipline)) {
        return res.status(403).json({
          error: `Tu rol (${role}) no tiene permiso para modificar ítems de ${item.discipline}.`,
        });
      }
      item.status = status;
      return res.json({ updated: item });
    }

    const updated = await updateChecklistStatusInDb(req.params.itemId, status, userEmail);
    if (!updated) return res.status(404).json({ error: "Ítem no encontrado en Supabase." });
    return res.json({ updated });
  } catch (err) {
    return res.status(500).json({
      error: err instanceof Error ? err.message : "Error actualizando checklist",
    });
  }
});

validatorRouter.post("/ai-crosscheck", async (req: Request, res: Response) => {
  try {
    const { discipline = "ESTRUCTURA", bimElements = [], pdfFiles = [] } = req.body;
    const findings = await runAiDocumentCrossCheck({ discipline, bimElements, pdfFiles });
    return res.json({ findings });
  } catch (err) {
    return res.status(500).json({
      error: err instanceof Error ? err.message : "Error en cruce IA",
    });
  }
});

validatorRouter.get("/compare-versions/:projectId", async (req: Request, res: Response) => {
  try {
    if (env.demoMode) {
      return res.json({ fromVersion: "Rev. 03", toVersion: "Rev. 04", changes: demoChanges });
    }
    const changes = await getChangesFromDb(req.params.projectId);
    return res.json({ fromVersion: "Rev. Anterior", toVersion: "Rev. Actual", changes });
  } catch (err) {
    return res.status(500).json({
      error: err instanceof Error ? err.message : "Error consultando cambios",
    });
  }
});

validatorRouter.patch("/compare-versions/:changeId/revalidate", async (req: Request, res: Response) => {
  const role = (req.header("x-user-role") as UserRole) || "LECTOR_GERENCIA";
  if (role !== "COORDINADOR_BIM") {
    return res.status(403).json({ error: "Solo el Coordinador BIM puede revalidar cambios." });
  }
  if (env.demoMode) {
    const change = demoChanges.find((c) => c.id === req.params.changeId);
    if (!change) return res.status(404).json({ error: "Cambio no encontrado." });
    change.revalidated = true;
    return res.json({ updated: change });
  }
  const db = getDbPool();
  const result = await db.query(
    `UPDATE public.model_changes SET revalidated = TRUE, revalidated_at = NOW() WHERE id = $1 RETURNING *`,
    [req.params.changeId]
  );
  return res.json({ updated: result.rows[0] });
});

validatorRouter.post("/milestones/:id/approve", async (req: Request, res: Response) => {
  const role = (req.header("x-user-role") as UserRole) || "LECTOR_GERENCIA";
  if (!canUserApproveMilestone(role)) {
    return res.status(403).json({ error: "Solo el Coordinador BIM puede aprobar hitos." });
  }
  if (env.demoMode) {
    const milestone = demoMilestones.find((m) => m.id === req.params.id);
    if (!milestone) return res.status(404).json({ error: "Hito no encontrado." });
    const { globalPercent } = calculateProgress(demoChecklist);
    if (globalPercent < milestone.gateMinPercent) {
      return res.status(409).json({
        error: `Candado de calidad activo: el avance actual (${globalPercent}%) es menor al mínimo (${milestone.gateMinPercent}%).`,
      });
    }
    milestone.status = "COMPLETADO";
    milestone.isGateLocked = false;
    return res.json({ approved: milestone });
  }
  const db = getDbPool();
  const result = await db.query(
    `UPDATE public.milestones SET status = 'COMPLETADO', approved_at = NOW() WHERE id = $1 RETURNING *`,
    [req.params.id]
  );
  return res.json({ approved: result.rows[0] });
});

validatorRouter.get("/admin/:projectId", async (req: Request, res: Response) => {
  try {
    if (env.demoMode) {
      return res.json({
        masterAccountStatus: "Conectada (Modo Demo)",
        roles: demoRoles,
        folderRules: demoFolderRules,
      });
    }
    const data = await getAdminDataFromDb(req.params.projectId);
    return res.json({ masterAccountStatus: "Conectada (OAuth2)", ...data });
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : "Error cargando admin" });
  }
});

validatorRouter.post("/admin/:projectId/roles", async (req: Request, res: Response) => {
  const role = (req.header("x-user-role") as UserRole) || "LECTOR_GERENCIA";
  if (role !== "COORDINADOR_BIM") {
    return res.status(403).json({ error: "Solo el Coordinador BIM puede asignar roles." });
  }
  const { user_email, role_code } = req.body as { user_email: string; role_code: UserRole };
  if (!user_email || !role_code) {
    return res.status(400).json({ error: "Debes enviar user_email y role_code." });
  }
  if (env.demoMode) {
    const newRole = { id: `r-${Date.now()}`, user_email, role_code, is_active: true };
    demoRoles = [...demoRoles.filter((r) => r.user_email !== user_email), newRole];
    return res.json({ saved: newRole });
  }
  const db = getDbPool();
  const result = await db.query(
    `INSERT INTO public.project_user_roles (trimble_project_id, user_email, role_code, assigned_by)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (trimble_project_id, user_email) DO UPDATE SET role_code = EXCLUDED.role_code
     RETURNING *`,
    [req.params.projectId, user_email, role_code, req.header("x-user-email") || "admin"]
  );
  return res.json({ saved: result.rows[0] });
});

validatorRouter.get("/admin/:projectId/test-master-connection", async (_req: Request, res: Response) => {
  try {
    await getMasterTechnicalAccessToken();
    return res.json({ ok: true, message: "Conexión exitosa con Cuenta Técnica Maestra." });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : "Fallo de autenticación",
    });
  }
});

validatorRouter.get("/reports/:projectId/pdf", async (req: Request, res: Response) => {
  try {
    const data = await buildDashboardData(
      req.params.projectId,
      req.header("x-user-email") || "carlos@selvia.com",
      (req.header("x-user-role") as UserRole) || "COORDINADOR_BIM"
    );
    const pdfBuffer = await generateExecutivePdfBuffer(data);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="Informe-BIM-${req.params.projectId}.pdf"`
    );
    return res.send(pdfBuffer);
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : "Error generando PDF" });
  }
});

validatorRouter.get("/reports/:projectId/excel", async (req: Request, res: Response) => {
  try {
    const data = await buildDashboardData(
      req.params.projectId,
      req.header("x-user-email") || "carlos@selvia.com",
      (req.header("x-user-role") as UserRole) || "COORDINADOR_BIM"
    );
    const xlsxBuffer = await generateExecutiveExcelBuffer(data);
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="Informe-BIM-${req.params.projectId}.xlsx"`
    );
    return res.send(xlsxBuffer);
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : "Error generando Excel" });
  }
});
