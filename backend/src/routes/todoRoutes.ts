import { randomUUID } from "node:crypto";
import { Router } from "express";
import { env } from "../config/env";
import { demoChecklist } from "../demo/demoData";
import { getUserAccess, requireOwnerProject } from "../middleware/access";
import { AppError, asyncHandler } from "../middleware/errorHandler";
import { findProjectHost } from "../middleware/identity";
import { getChecklistItem, linkTodoInDb, writeAuditLog } from "../services/db";
import { dbProjectAdminStore } from "../services/projectAdminService";
import { canUserEditDiscipline } from "../services/trimbleAuth";
import { ensureRootFolder, findFile, TrimbleClient, uploadFile } from "../services/trimbleFiles";
import {
  attachFileToTodo, createTodo, listProjectUsers, TODO_PRIORITIES, TodoPriority,
} from "../services/trimbleTodos";
import { ChecklistItem } from "../types/validator";

export const todoRouter = Router();

const EVIDENCE_FOLDER = "Validador BIM - Evidencias";
// Vercel rejects requests over 4.5 MB, and base64 adds a third
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const invalid = (message: string) => new AppError(400, "VALIDATION_ERROR", message);

interface TodoInput {
  title: string;
  description: string;
  priority: TodoPriority;
  dueDate?: string;
  assigneeEmail?: string;
  linkChecklist: boolean;
  attachEvidence: boolean;
  replaceLink: boolean;
  snapshot?: { content: Buffer; extension: "png" | "jpg" };
  pdfFileId?: string;
}

function parseText(value: unknown, fallback: string, label: string, max: number): string {
  const text = value === undefined ? fallback : typeof value === "string" ? value.trim() : "";
  if (!text || text.length > max) throw invalid(`${label} es obligatorio (máximo ${max} caracteres).`);
  return text;
}

function parseFlag(value: unknown, fallback: boolean, label: string): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") throw invalid(`${label} debe ser verdadero o falso.`);
  return value;
}

function parseDueDate(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw invalid("La fecha límite debe tener el formato AAAA-MM-DD.");
  }
  return value;
}

/** Imagen que entrega getSnapshot() del visor, comprobada por su contenido y no por su nombre. */
function parseSnapshot(value: unknown): TodoInput["snapshot"] {
  if (value === undefined || value === null) return undefined;
  const base64 = typeof value === "string" ? /^data:image\/(?:png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value)?.[1] : null;
  const content = base64 ? Buffer.from(base64, "base64") : Buffer.alloc(0);
  const isPng = content.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isJpg = content.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  if (!isPng && !isJpg) throw invalid("La captura 3D debe ser una imagen PNG o JPG.");
  if (content.length > MAX_IMAGE_BYTES) throw invalid("La captura 3D supera los 3 MB.");
  return { content, extension: isPng ? "png" : "jpg" };
}

function parseTodo(body: Record<string, unknown>, item: ChecklistItem): TodoInput {
  const priority = body.priority ?? "NORMAL";
  if (!TODO_PRIORITIES.includes(priority as TodoPriority)) {
    throw invalid(`La prioridad debe ser ${TODO_PRIORITIES.join(", ")}.`);
  }
  // Both boxes come checked in the form
  const attachEvidence = parseFlag(body.attachEvidence, true, "Adjuntar evidencia");
  return {
    title: parseText(body.title, item.title, "El título", 200),
    description: parseText(body.description, item.description || item.title, "La descripción", 4000),
    priority: priority as TodoPriority,
    dueDate: parseDueDate(body.dueDate),
    assigneeEmail: body.assigneeEmail ? parseText(body.assigneeEmail, "", "El correo asignado", 200).toLowerCase() : undefined,
    linkChecklist: parseFlag(body.linkChecklist, true, "Vincular al checklist"),
    attachEvidence,
    replaceLink: parseFlag(body.replaceLink, false, "Reemplazar vínculo"),
    snapshot: attachEvidence ? parseSnapshot(body.snapshotDataUrl) : undefined,
    pdfFileId: attachEvidence && body.pdfFileId ? parseText(body.pdfFileId, "", "El PDF", 100) : undefined,
  };
}

/** Referencias que ayudan a ubicar el problema a quien abre el To-Do en Trimble. */
function describe(input: TodoInput, item: ChecklistItem): string {
  const page = item.evidencePdfPage ? ` (pág. ${item.evidencePdfPage})` : "";
  return [
    input.description,
    "",
    `Disciplina: ${item.discipline}`,
    item.linkedElementId && `Elemento 3D: ${item.linkedElementId}`,
    item.evidencePdfName && `Plano: ${item.evidencePdfName}${page}`,
  ].filter((line) => line !== undefined && line !== null).join("\n");
}

type Evidence = { snapshotAttached: boolean; pdfAttached: boolean; warnings: string[] };

/**
 * El To-Do ya existe cuando se adjunta: un fallo aquí se avisa sin devolver
 * error, para que nadie lo cree dos veces al reintentar.
 */
async function attachEvidence(
  client: TrimbleClient, projectId: string, todoId: string, input: TodoInput, item: ChecklistItem
): Promise<Evidence> {
  const evidence: Evidence = { snapshotAttached: false, pdfAttached: false, warnings: [] };
  const warn = (what: string, err: unknown) =>
    evidence.warnings.push(`${what}: ${err instanceof AppError ? err.message : "error inesperado."}`);

  const { snapshot } = input;
  if (snapshot) {
    try {
      const folder = await ensureRootFolder(client, projectId, EVIDENCE_FOLDER);
      const fileId = await uploadFile(client, folder.id, `Evidencia-${todoId}.${snapshot.extension}`, snapshot.content);
      await attachFileToTodo(client, todoId, fileId);
      evidence.snapshotAttached = true;
    } catch (err) {
      warn("No se adjuntó la captura 3D", err);
    }
  } else {
    evidence.warnings.push("No se recibió la captura 3D.");
  }

  if (input.pdfFileId || item.evidencePdfName) {
    try {
      let fileId = input.pdfFileId;
      if (!fileId) {
        const discipline = (await dbProjectAdminStore.listDisciplines(projectId)).find((d) => d.code === item.discipline);
        const folder = discipline?.docsFolderPath;
        fileId = folder ? (await findFile(client, projectId, folder, item.evidencePdfName!))?.id : undefined;
        if (!fileId) throw new AppError(404, "NOT_FOUND", `${item.evidencePdfName} no está en ${folder ?? "la carpeta PDF"}.`);
      }
      await attachFileToTodo(client, todoId, fileId);
      evidence.pdfAttached = true;
    } catch (err) {
      warn("No se adjuntó el PDF", err);
    }
  }
  return evidence;
}

todoRouter.post("/checklist/:itemId/todo", asyncHandler(async (req, res) => {
  const { itemId } = req.params;
  const projectId = env.demoMode ? "" : await requireOwnerProject("checklist_items", itemId, "Ítem no encontrado.");
  const item = env.demoMode ? demoChecklist.find((i) => i.id === itemId) : await getChecklistItem(itemId);
  if (!item) throw new AppError(404, "NOT_FOUND", "Ítem no encontrado.");
  if (!canUserEditDiscipline(await getUserAccess(req, projectId), item.discipline)) {
    throw new AppError(403, "FORBIDDEN", `No tienes permiso para crear To-Do de ${item.discipline}.`);
  }
  const input = parseTodo(req.body ?? {}, item);
  if (input.linkChecklist && item.linkedTodoId && !input.replaceLink) {
    throw new AppError(409, "TODO_ALREADY_LINKED", "Este ítem ya tiene un To-Do vinculado.", { todoId: item.linkedTodoId });
  }

  if (env.demoMode) {
    const todoId = `demo-${randomUUID()}`;
    if (input.linkChecklist) item.linkedTodoId = todoId;
    const evidence = input.attachEvidence
      ? { snapshotAttached: Boolean(input.snapshot), pdfAttached: Boolean(input.pdfFileId || item.evidencePdfName), warnings: [] }
      : null;
    return res.status(201).json({ todoId, simulated: true, linked: input.linkChecklist, evidence });
  }

  // Con el token del usuario, para que el To-Do quede a su nombre
  const client = { host: await findProjectHost(req, projectId), token: req.trimbleToken! };
  let assigneeId: string | undefined;
  if (input.assigneeEmail) {
    assigneeId = (await listProjectUsers(client, projectId)).get(input.assigneeEmail);
    if (!assigneeId) throw invalid(`${input.assigneeEmail} no es miembro del proyecto en Trimble Connect.`);
  }
  const { title, priority, dueDate } = input;
  const todoId = await createTodo(client, {
    projectId, title, priority, dueDate, assigneeId, description: describe(input, item),
  });
  if (input.linkChecklist) await linkTodoInDb(itemId, todoId, req.userEmail);
  const evidence = input.attachEvidence ? await attachEvidence(client, projectId, todoId, input, item) : null;
  await writeAuditLog(projectId, req.userEmail, "CREAR_TODO", { itemId, todoId, linked: input.linkChecklist, evidence });
  return res.status(201).json({ todoId, simulated: false, linked: input.linkChecklist, evidence });
}));
