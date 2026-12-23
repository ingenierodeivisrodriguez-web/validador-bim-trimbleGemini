import { randomUUID } from "node:crypto";
import { Request, Router } from "express";
import { env } from "../config/env";
import { demoChecklist } from "../demo/demoData";
import { demoCrossCheckFiles, demoFindings } from "../demo/demoCrossCheck";
import { demoProjectAdminStore } from "../demo/demoProjectAdmin";
import { accessGuard, getUserAccess } from "../middleware/access";
import { AppError, asyncHandler } from "../middleware/errorHandler";
import { findProjectHost } from "../middleware/identity";
import { licenseGuard } from "../middleware/licenseGuard";
import { insertFindingInDb, writeAuditLog } from "../services/db";
import { PdfInput, runAiDocumentCrossCheck } from "../services/geminiCrossCheck";
import { dbProjectAdminStore } from "../services/projectAdminService";
import { masterClient, requireUserFiles } from "../services/projectFiles";
import { canUserEditDiscipline } from "../services/trimbleAuth";
import {
  downloadFile, getDownloadUrl, isModelFile, isPdfFile, listFiles, resolveFolder, TrimbleClient, TrimbleFile,
} from "../services/trimbleFiles";
import { MAX_MODEL_ELEMENTS, ModelElement, readModelElements } from "../services/trimbleModels";
import { AdminDiscipline } from "../types/projectAdmin";
import { ChecklistItem } from "../types/validator";

export const crossCheckRouter = Router();

const MAX_MODELS = 5;
const MAX_PDFS = 10;
// Gemini takes about 20 MB per request, and base64 adds a third
const MAX_PDF_BYTES = 14 * 1024 * 1024;
const invalid = (message: string) => new AppError(400, "VALIDATION_ERROR", message);

async function requireDiscipline(projectId: string, code: unknown): Promise<AdminDiscipline> {
  if (typeof code !== "string" || !code) throw invalid("Debes indicar la disciplina.");
  const store = env.demoMode ? demoProjectAdminStore : dbProjectAdminStore;
  const discipline = (await store.listDisciplines(projectId)).find((d) => d.code === code && d.isActive);
  if (!discipline) throw invalid(`La disciplina ${code} no está activa en el proyecto.`);
  return discipline;
}

async function requireEditor(req: Request, projectId: string, discipline: AdminDiscipline) {
  if (!canUserEditDiscipline(await getUserAccess(req, projectId), discipline.code)) {
    throw new AppError(403, "FORBIDDEN", `No tienes permiso para validar ${discipline.name}.`);
  }
}

/** Vacío u omitido significa "usar la carpeta de la disciplina". */
function parseIds(value: unknown, label: string, max: number): string[] {
  if (value === undefined || value === null) return [];
  const valid = Array.isArray(value) && value.every((id) => typeof id === "string" && id !== "" && id.length <= 100);
  if (!valid) throw invalid(`${label} debe ser una lista de archivos.`);
  const ids = [...new Set(value as string[])];
  if (ids.length > max) throw invalid(`${label}: elige como máximo ${max} archivos.`);
  return ids;
}

async function folderFiles(
  client: TrimbleClient, projectId: string, path: string | null, accepts: (name: string) => boolean
): Promise<TrimbleFile[]> {
  const folder = path ? await resolveFolder(client, projectId, path) : null;
  if (!folder) {
    throw new AppError(409, "FOLDER_NOT_FOUND", `No existe la carpeta ${path ?? "de la disciplina"} en Trimble Connect.`);
  }
  return (await listFiles(client, folder.id)).filter((f) => accepts(f.name));
}

/** Avisa de lo que quedó por fuera: un análisis parcial no debe parecer completo. */
function limit(files: TrimbleFile[], max: number, label: string, warnings: string[]): TrimbleFile[] {
  if (files.length > max) warnings.push(`Se analizaron ${max} de ${files.length} ${label}. Elige los archivos para revisar los demás.`);
  return files.slice(0, max);
}

async function readPdfs(client: TrimbleClient, files: TrimbleFile[], warnings: string[]): Promise<PdfInput[]> {
  const pdfs: PdfInput[] = [];
  let available = MAX_PDF_BYTES;
  for (const file of files) {
    const content = (file.size ?? 0) > available ? null : await downloadFile(client, file.id, available);
    if (!content) {
      warnings.push(`${file.name} no se analizó: el conjunto de PDF supera los 14 MB.`);
      continue;
    }
    available -= content.length;
    pdfs.push({ fileName: file.name, content });
  }
  return pdfs;
}

/** Archivos de las carpetas de la disciplina, para los desplegables de selección manual. */
crossCheckRouter.get("/ai-crosscheck/:projectId/files", licenseGuard, accessGuard, asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const discipline = await requireDiscipline(projectId, req.query.discipline);
  if (env.demoMode) return res.json(demoCrossCheckFiles(discipline.code));
  const client = await masterClient(req, projectId);
  const [models, pdfs] = await Promise.all([
    folderFiles(client, projectId, discipline.modelFolderPath, isModelFile),
    folderFiles(client, projectId, discipline.docsFolderPath, isPdfFile),
  ]);
  const view = (files: TrimbleFile[]) => files.map(({ id, name }) => ({ id, name }));
  return res.json({ models: view(models), pdfs: view(pdfs) });
}));

/** Para ver el plano. Se pide con el token del usuario: solo abre lo que ya puede ver en Trimble. */
crossCheckRouter.get("/ai-crosscheck/:projectId/files/:fileId/url", licenseGuard, accessGuard, asyncHandler(async (req, res) => {
  const { projectId, fileId } = req.params;
  if (env.demoMode) return res.json({ url: null });
  const [file] = await requireUserFiles(req, projectId, [fileId], isPdfFile, "un PDF");
  const client = { host: await findProjectHost(req, projectId), token: req.trimbleToken! };
  return res.json({ url: await getDownloadUrl(client, file.id) });
}));

crossCheckRouter.post("/ai-crosscheck/:projectId", licenseGuard, asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const body = req.body ?? {};
  const discipline = await requireDiscipline(projectId, body.discipline);
  await requireEditor(req, projectId, discipline);
  const modelIds = parseIds(body.modelIds, "Modelos 3D", MAX_MODELS);
  const pdfFileIds = parseIds(body.pdfFileIds, "Planos PDF", MAX_PDFS);
  if (!discipline.aiEnabled) {
    throw new AppError(409, "AI_DISABLED", `La IA está desactivada para ${discipline.name}.`);
  }

  if (env.demoMode) {
    const files = demoCrossCheckFiles(discipline.code);
    const pick = (list: typeof files.models, ids: string[]) => (ids.length ? list.filter((f) => ids.includes(f.id)) : list);
    return res.json({
      findings: demoFindings(discipline.code),
      analyzed: {
        models: pick(files.models, modelIds).map((m) => ({ ...m, elements: 1248 })),
        pdfs: pick(files.pdfs, pdfFileIds),
      },
      warnings: [],
    });
  }

  const warnings: string[] = [];
  const client = await masterClient(req, projectId);
  const [models, pdfFiles] = await Promise.all([
    modelIds.length
      ? requireUserFiles(req, projectId, modelIds, isModelFile, "un modelo 3D")
      : folderFiles(client, projectId, discipline.modelFolderPath, isModelFile),
    pdfFileIds.length
      ? requireUserFiles(req, projectId, pdfFileIds, isPdfFile, "un PDF")
      : folderFiles(client, projectId, discipline.docsFolderPath, isPdfFile),
  ]);
  if (models.length === 0) throw new AppError(409, "NO_MODEL_FILES", `No hay modelos 3D en ${discipline.modelFolderPath}.`);
  if (pdfFiles.length === 0) throw new AppError(409, "NO_PDF_FILES", `No hay planos PDF en ${discipline.docsFolderPath}.`);

  const elements: ModelElement[] = [];
  const analyzedModels: Array<{ id: string; name: string; elements: number }> = [];
  for (const model of limit(models, MAX_MODELS, "modelos", warnings)) {
    const read = await readModelElements(client, model.id);
    if (read.total > MAX_MODEL_ELEMENTS) {
      warnings.push(`${model.name} es muy grande: se leyeron ${MAX_MODEL_ELEMENTS} de ${read.total} elementos.`);
    }
    for (const element of read.elements) elements.push(element);
    analyzedModels.push({ id: model.id, name: model.name, elements: read.elements.length });
  }
  if (elements.length === 0) throw new AppError(409, "EMPTY_MODEL", "Los modelos no tienen elementos 3D para revisar.");

  const selected = limit(pdfFiles, MAX_PDFS, "PDF", warnings);
  const pdfs = await readPdfs(client, selected, warnings);
  if (pdfs.length === 0) throw new AppError(413, "PDF_TOO_LARGE", "Los PDF superan los 14 MB que admite el análisis.");

  const { findings, omittedGroups } = await runAiDocumentCrossCheck({ discipline: discipline.code, elements, pdfs });
  if (omittedGroups > 0) warnings.push(`${omittedGroups} tipos de elemento con pocas unidades no se incluyeron en el análisis.`);
  const analyzed = {
    models: analyzedModels,
    pdfs: selected.filter((f) => pdfs.some((p) => p.fileName === f.name)).map(({ id, name }) => ({ id, name })),
  };
  await writeAuditLog(projectId, req.userEmail, "CRUCE_IA", {
    discipline: discipline.code, ...analyzed, findings: findings.length, warnings,
  });
  return res.json({ findings, analyzed, warnings });
}));

/**
 * Aprobar un hallazgo: la IA propone y una persona decide qué entra al
 * checklist. Solo desde ahí cuenta en el avance y puede tener un To-Do.
 */
crossCheckRouter.post("/ai-crosscheck/:projectId/findings", licenseGuard, asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const body = req.body ?? {};
  const discipline = await requireDiscipline(projectId, body.discipline);
  await requireEditor(req, projectId, discipline);
  const text = (value: unknown, label: string, max: number) => {
    const clean = typeof value === "string" ? value.trim() : "";
    if (!clean || clean.length > max) throw invalid(`${label} es obligatorio (máximo ${max} caracteres).`);
    return clean;
  };
  const optional = (value: unknown, label: string) => (value ? text(value, label, 255) : undefined);
  if (body.status !== "CUMPLE" && body.status !== "OBSERVACION") throw invalid("El estado debe ser CUMPLE u OBSERVACION.");
  const page = body.evidencePdfPage ?? undefined;
  if (page !== undefined && (!Number.isInteger(page) || page < 1 || page > 100_000)) throw invalid("La página no es válida.");

  const finding: Omit<ChecklistItem, "id"> = {
    discipline: discipline.code,
    title: text(body.title, "El título", 200),
    description: text(body.description, "La descripción", 2000),
    sourceType: "IA_CRUCE",
    validationScope: "DISENO_PDF",
    status: body.status,
    weight: 2,
    evidencePdfName: optional(body.evidencePdfName, "El plano"),
    evidencePdfPage: page,
    linkedElementId: optional(body.linkedElementId, "El elemento"),
  };
  if (env.demoMode) {
    const item = { id: `chk-${randomUUID()}`, ...finding };
    demoChecklist.push(item);
    return res.status(201).json({ item });
  }
  const item = await insertFindingInDb(projectId, finding, req.userEmail);
  await writeAuditLog(projectId, req.userEmail, "HALLAZGO_APROBADO", { itemId: item.id });
  return res.status(201).json({ item });
}));
