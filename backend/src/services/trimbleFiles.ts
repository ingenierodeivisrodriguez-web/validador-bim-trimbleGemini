import { AppError } from "../middleware/errorHandler";

/** API de Trimble Connect de la región del proyecto, con el token de quien hace la acción. */
export interface TrimbleClient {
  host: string;
  token: string;
  /** Error propio cuando Trimble niega el acceso (por ejemplo, a la cuenta maestra). */
  forbidden?: () => AppError;
}

export interface TrimbleItem {
  id: string;
  versionId?: string;
  name?: string;
}

const POLL_ATTEMPTS = 12;
const POLL_MS = 500;
const enc = encodeURIComponent;

/** Devuelve null con 404. Los demás errores no incluyen la respuesta de Trimble. */
export async function trimbleRequest<T>(
  client: TrimbleClient,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  headers: Record<string, string> = {}
): Promise<T | null> {
  let res: Response;
  try {
    res = await fetch(`${client.host}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${client.token}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new AppError(502, "TRIMBLE_UNAVAILABLE", "No se pudo contactar a Trimble Connect.");
  }
  if (res.status === 404) return null;
  if (res.status === 401 || res.status === 403) {
    if (client.forbidden) throw client.forbidden();
    throw new AppError(403, "TRIMBLE_FORBIDDEN", "Trimble Connect no permite esta acción con tu usuario.");
  }
  if (!res.ok) {
    throw new AppError(502, "TRIMBLE_ERROR", `Trimble Connect rechazó la solicitud (${res.status}).`);
  }
  return (await res.json().catch(() => null)) as T | null;
}

const findItem = (client: TrimbleClient, folderId: string, name: string, type: "FILE" | "FOLDER") =>
  trimbleRequest<TrimbleItem>(client, "GET", `/folders/${enc(folderId)}/item?name=${enc(name)}&type=${type}`);

async function rootFolder(client: TrimbleClient, projectId: string): Promise<TrimbleItem> {
  const project = await trimbleRequest<{ rootId?: string }>(client, "GET", `/projects/${enc(projectId)}`);
  const root = project?.rootId ? await trimbleRequest<TrimbleItem>(client, "GET", `/folders/${enc(project.rootId)}`) : null;
  if (!root && client.forbidden) throw client.forbidden();
  if (!root) throw new AppError(502, "TRIMBLE_ERROR", "Trimble Connect no entregó la carpeta raíz del proyecto.");
  return root;
}

/** Carpeta por su ruta desde la raíz ("/PDF/EST"), o null si no existe. */
export async function resolveFolder(client: TrimbleClient, projectId: string, path: string): Promise<TrimbleItem | null> {
  let folder: TrimbleItem | null = await rootFolder(client, projectId);
  for (const name of path.split("/").filter(Boolean)) {
    folder = await findItem(client, folder.id, name, "FOLDER");
    if (!folder) return null;
  }
  return folder;
}

export interface TrimbleFile {
  id: string;
  name: string;
  size?: number;
  versionId?: string;
  projectId?: string;
}

const PAGE = 100;
const MAX_DEPTH = 4;
const MODEL_EXTENSIONS = [".ifc", ".trb", ".trimbim", ".m3d", ".rvt", ".skp", ".dwg", ".nwd", ".nwc", ".tekla"];

export const isModelFile = (name: string) => MODEL_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext));
export const isPdfFile = (name: string) => name.toLowerCase().endsWith(".pdf");

/** Archivos de una carpeta y sus subcarpetas, por nombre. */
export async function listFiles(client: TrimbleClient, folderId: string, depth = 0): Promise<TrimbleFile[]> {
  const items: Array<TrimbleFile & { type?: string }> = [];
  for (let start = 0; ; start += PAGE) {
    const page = await trimbleRequest<typeof items>(
      client, "GET", `/folders/${enc(folderId)}/items`, undefined, { Range: `items=${start}-${start + PAGE - 1}` }
    );
    items.push(...(page ?? []));
    if (!page || page.length < PAGE) break;
  }
  const folders = depth < MAX_DEPTH ? items.filter((i) => i.type === "FOLDER") : [];
  const nested = await Promise.all(folders.map((f) => listFiles(client, f.id, depth + 1)));
  return [...items.filter((i) => i.type === "FILE"), ...nested.flat()].sort((a, b) => a.name.localeCompare(b.name));
}

export const getFile = (client: TrimbleClient, fileId: string) =>
  trimbleRequest<TrimbleFile>(client, "GET", `/files/${enc(fileId)}`);

/** Versiones de un archivo, de la más antigua a la más nueva. */
export async function listVersions(client: TrimbleClient, fileId: string): Promise<Array<{ versionId: string; revision: number }>> {
  type Version = { id?: string; versionId?: string; revision?: number };
  const answer = await trimbleRequest<Version[] | { items?: Version[] }>(client, "GET", `/files/${enc(fileId)}/versions`);
  const versions = Array.isArray(answer) ? answer : answer?.items ?? [];
  return versions
    .map((v) => ({ versionId: v.versionId ?? v.id ?? "", revision: v.revision ?? 0 }))
    .filter((v) => v.versionId)
    .sort((a, b) => a.revision - b.revision);
}

/** Dirección temporal ya firmada: abre el archivo sin token durante unos minutos. */
export async function getDownloadUrl(client: TrimbleClient, fileId: string): Promise<string> {
  const target = await trimbleRequest<{ url?: string }>(client, "GET", `/files/fs/${enc(fileId)}/downloadurl`);
  if (!target?.url) throw new AppError(502, "TRIMBLE_ERROR", "No se pudo descargar un archivo de Trimble Connect.");
  return target.url;
}

/** Contenido de un archivo, o null si supera el tamaño permitido. */
export async function downloadFile(client: TrimbleClient, fileId: string, maxBytes: number): Promise<Buffer | null> {
  const failed = () => new AppError(502, "TRIMBLE_ERROR", "No se pudo descargar un archivo de Trimble Connect.");
  // Signed URL: it takes no token
  const res = await fetch(await getDownloadUrl(client, fileId), { signal: AbortSignal.timeout(60_000) }).catch(() => null);
  if (!res?.ok) throw failed();
  if (Number(res.headers.get("content-length")) > maxBytes) {
    await res.body?.cancel();
    return null;
  }
  const content = Buffer.from(await res.arrayBuffer().catch(() => { throw failed(); }));
  return content.length > maxBytes ? null : content;
}

export async function findFile(client: TrimbleClient, projectId: string, folderPath: string, name: string) {
  const folder = await resolveFolder(client, projectId, folderPath);
  return folder && findItem(client, folder.id, name, "FILE");
}

export async function ensureRootFolder(client: TrimbleClient, projectId: string, name: string): Promise<TrimbleItem> {
  const root = await rootFolder(client, projectId);
  const existing = await findItem(client, root.id, name, "FOLDER");
  if (existing) return existing;
  // Trimble documents parentId as the parent's version id
  const created = await trimbleRequest<TrimbleItem>(client, "POST", "/folders", { name, parentId: root.versionId ?? root.id });
  if (!created?.id) throw new AppError(502, "TRIMBLE_ERROR", "No se pudo crear la carpeta de evidencias.");
  return created;
}

/** Sube un archivo nuevo y devuelve su id. Nunca reemplaza uno existente. */
export async function uploadFile(client: TrimbleClient, folderId: string, name: string, content: Buffer): Promise<string> {
  const failed = () => new AppError(502, "TRIMBLE_ERROR", "No se pudo subir la evidencia a Trimble Connect.");
  type Upload = { uploadId?: string; status?: string; fileId?: string; contents?: Array<{ url?: string; format?: string }> };
  const started = await trimbleRequest<Upload>(
    client, "POST", `/files/fs/upload?parentId=${enc(folderId)}&parentType=FOLDER`, { name }, { "If-None-Match": "*" }
  );
  const target = started?.contents?.find((c) => !c.format) ?? started?.contents?.[0];
  if (!started?.uploadId || !target?.url) throw failed();

  // Signed URL: it takes no token and no Content-Type
  const put = await fetch(target.url, {
    method: "PUT", body: new Blob([new Uint8Array(content)]), signal: AbortSignal.timeout(25_000),
  }).catch(() => null);
  if (!put?.ok) throw failed();

  for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt++) {
    const upload = await trimbleRequest<Upload>(client, "GET", `/files/fs/upload?uploadId=${enc(started.uploadId)}`);
    if (upload?.status === "DONE" && upload.fileId) return upload.fileId;
    if (upload?.status === "ERROR" || upload?.status === "EXPIRED") throw failed();
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  throw failed();
}
