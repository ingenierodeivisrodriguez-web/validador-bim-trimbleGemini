import { ifcGuidToUuid } from "./ifcGuid";

export interface TrimbleContextInfo {
  connectedToTrimble: boolean;
  projectId: string;
  projectLocation?: string;
  userEmail: string;
  accessToken?: string;
  permissionStatus?: string;
  warningMessage?: string;
}

export interface TrimbleModelItem {
  id: string;
  name: string;
  versionId?: string;
}

export interface TrimbleProjectFile extends TrimbleModelItem {
  /** Ruta desde la raíz ("/PDF/ARQ"), o vacía si no se conoce. */
  folderPath: string;
  size?: number;
  modifiedOn?: string;
}

interface TrimbleApiInstance {
  project: { getCurrentProject: () => Promise<{ id: string; location?: string }> };
  user: { getUser: () => Promise<{ email?: string }> };
  ui: {
    setMenu: (menu: {
      title: string;
      icon?: string;
      command: string;
      subMenus?: Array<{ title: string; icon?: string; command: string }>;
    }) => Promise<unknown>;
    setUI?: (element: { name: string; state: string }) => Promise<unknown>;
  };
  extension: {
    requestPermission: (perm: "accesstoken") => Promise<string>;
  };
  embed: {
    setTokens: (tokens: { accessToken: string }) => Promise<unknown>;
    init3DViewer: (config: { projectId: string; modelId?: string[] }) => Promise<unknown>;
  };
  viewer: {
    getModels: (state?: string) => Promise<TrimbleModelItem[]>;
    toggleModel: (modelId: string | string[], loaded?: boolean) => Promise<unknown>;
    setSelection: (sel: { objectRuntimeIds: number[] }, mode: string) => Promise<void>;
    setCamera: (opts: { selected: boolean }) => Promise<void>;
  };
}

let parentApi: TrimbleApiInstance | null = null;
let viewerEmbedApi: TrimbleApiInstance | null = null;
let onTokenCallback: ((token: string) => void) | null = null;

export function onAccessTokenReceived(cb: (token: string) => void) {
  onTokenCallback = cb;
}

export function getApiHostFromLocation(location?: string): string {
  const loc = (location || "").toLowerCase();
  if (loc.includes("eu")) return "https://app21.connect.trimble.com/tc/api/2.0";
  if (loc.includes("ap") || loc.includes("asia")) {
    return "https://app31.connect.trimble.com/tc/api/2.0";
  }
  return "https://app.connect.trimble.com/tc/api/2.0";
}

export async function connectToTrimbleWorkspace(): Promise<TrimbleContextInfo> {
  const sdk = (window as unknown as {
    TrimbleConnectWorkspace?: {
      connect: (
        win: Window | HTMLIFrameElement,
        cb: (event: string, args: { data?: string }) => void,
        timeout: number
      ) => Promise<TrimbleApiInstance>;
    };
  }).TrimbleConnectWorkspace;

  if (window.self === window.top || !sdk) {
    return {
      connectedToTrimble: false,
      projectId: "demo-torre-1",
      userEmail: "carlos@selvia.com",
      warningMessage:
        "Ejecutando fuera de Trimble Connect (modo local de vista previa). Las acciones 3D en vivo se simularán.",
    };
  }

  try {
    parentApi = await sdk.connect(
      window.parent,
      (event, args) => {
        if (
          event === "extension.accessToken" &&
          args?.data &&
          args.data !== "denied" &&
          args.data !== "pending"
        ) {
          onTokenCallback?.(args.data);
        }
      },
      15_000
    );

    await parentApi.ui.setMenu({
      title: "Validador BIM",
      icon: "https://validador-bim-trimble-gemini-nine.vercel.app/icon.svg",
      command: "validador_bim_main",
      subMenus: [],
    });

    const project = await parentApi.project.getCurrentProject();
    const user = await parentApi.user.getUser();

    let accessToken: string | undefined;
    let permissionStatus = "pending";
    try {
      const permResult = await parentApi.extension.requestPermission("accesstoken");
      permissionStatus = permResult;
      if (permResult && permResult !== "pending" && permResult !== "denied") {
        accessToken = permResult;
      }
    } catch {
      permissionStatus = "error";
    }

    return {
      connectedToTrimble: true,
      projectId: project.id,
      projectLocation: project.location,
      userEmail: user.email || "usuario@trimble.com",
      accessToken,
      permissionStatus,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      connectedToTrimble: false,
      projectId: "demo-torre-1",
      userEmail: "carlos@selvia.com",
      warningMessage: `No se pudo enlazar con Trimble Connect Workspace API: ${detail}`,
    };
  }
}

const MODEL_EXTS = [
  ".ifc",
  ".trb",
  ".trimbim",
  ".m3d",
  ".rvt",
  ".skp",
  ".dwg",
  ".nwd",
  ".nwc",
  ".tekla",
];

function isModelFile(name?: string): boolean {
  if (!name) return false;
  const lower = name.toLowerCase();
  return MODEL_EXTS.some((ext) => lower.endsWith(ext));
}

const PAGE = 100;
const PARALLEL = 6;
/** Tope de lecturas, para que un proyecto enorme no deje la pantalla esperando. */
const MAX_FOLDERS = 500;

interface FolderItem {
  id: string;
  name: string;
  type?: string;
  versionId?: string;
  size?: number;
  modifiedOn?: string;
}

async function getFromTrimble<T>(url: string, accessToken: string, range?: string): Promise<T> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}`, ...(range ? { Range: range } : {}) },
  });
  if (!res.ok) throw new Error(`Trimble Connect respondió ${res.status}.`);
  return (await res.json()) as T;
}

async function listFolderItems(baseUrl: string, folderId: string, accessToken: string): Promise<FolderItem[]> {
  const items = new Map<string, FolderItem>();
  for (let start = 0; ; start += PAGE) {
    const page = await getFromTrimble<FolderItem[]>(
      `${baseUrl}/folders/${encodeURIComponent(folderId)}/items`, accessToken, `items=${start}-${start + PAGE - 1}`
    );
    const before = items.size;
    page.forEach((i) => items.set(i.id, i));
    // Stops too if the server ignored the range and sent everything again
    if (page.length !== PAGE || items.size === before) return [...items.values()];
  }
}

/**
 * Modelos 3D y planos PDF reales del proyecto: recorre sus carpetas y, si no
 * encuentra nada, usa /search como respaldo.
 */
export async function fetchProjectFilesFromTrimble(
  projectId: string,
  accessToken: string,
  projectLocation?: string
): Promise<{ models: TrimbleProjectFile[]; pdfs: TrimbleProjectFile[]; complete: boolean }> {
  const baseUrl = getApiHostFromLocation(projectLocation);
  const files = new Map<string, TrimbleProjectFile>();
  let complete = true;
  const add = (items: FolderItem[], folderPath: string) => {
    for (const { id, name, versionId, size, modifiedOn, type } of items) {
      if (type !== "FOLDER") files.set(id, { id, name, versionId, folderPath, size, modifiedOn });
    }
  };

  try {
    const { rootId } = await getFromTrimble<{ rootId?: string }>(`${baseUrl}/projects/${encodeURIComponent(projectId)}`, accessToken);
    if (!rootId) throw new Error("Trimble Connect no entregó la carpeta raíz.");
    const pending = [{ id: rootId, path: "" }];
    let read = 0;
    while (pending.length > 0 && read < MAX_FOLDERS) {
      const batch = pending.splice(0, PARALLEL);
      read += batch.length;
      const lists = await Promise.all(batch.map((folder) =>
        listFolderItems(baseUrl, folder.id, accessToken).catch((err) => {
          if (folder.id === rootId) throw err;
          complete = false; // One folder without permission must not hide the rest
          return [] as FolderItem[];
        })
      ));
      lists.forEach((items, i) => {
        const { path } = batch[i];
        add(items, path || "/");
        for (const f of items) if (f.type === "FOLDER") pending.push({ id: f.id, path: `${path}/${f.name}` });
      });
    }
    if (pending.length > 0) complete = false;
  } catch {
    complete = false;
  }

  const pick = (accepts: (name: string) => boolean) => [...files.values()]
    .filter((f) => accepts(f.name))
    .sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true }));
  const isPdf = (name: string) => name.toLowerCase().endsWith(".pdf");
  if (files.size === 0 && !complete) {
    add(await getFromTrimble<FolderItem[]>(
      `${baseUrl}/search?projectId=${encodeURIComponent(projectId)}&query=*&type=FILE`, accessToken
    ), "");
  }
  return { models: pick(isModelFile), pdfs: pick(isPdf), complete };
}

/** Dirección temporal ya firmada para ver un archivo, pedida con el permiso del propio usuario. */
export async function fetchTrimbleFileUrl(fileId: string, accessToken: string, projectLocation?: string): Promise<string> {
  const { url } = await getFromTrimble<{ url?: string }>(
    `${getApiHostFromLocation(projectLocation)}/files/fs/${encodeURIComponent(fileId)}/downloadurl`, accessToken
  );
  if (!url) throw new Error("Trimble Connect no entregó el archivo.");
  return url;
}

export async function hideViewerChromeAndConnect(
  iframeEl: HTMLIFrameElement,
  projectId: string,
  accessToken?: string | null,
  selectedModelIds?: string[]
): Promise<void> {
  const sdk = (window as unknown as {
    TrimbleConnectWorkspace?: {
      connect: (
        win: Window | HTMLIFrameElement,
        cb: (event: string, args: unknown) => void,
        timeout: number
      ) => Promise<TrimbleApiInstance>;
    };
  }).TrimbleConnectWorkspace;

  // Without a real model the viewer shows "Oops! Something went wrong."
  if (!sdk || !projectId || !selectedModelIds?.length) return;

  viewerEmbedApi = await sdk.connect(iframeEl, () => {}, 30_000);
  if (accessToken) {
    await viewerEmbedApi.embed.setTokens({ accessToken });
  }
  await viewerEmbedApi.embed.init3DViewer({
    projectId,
    modelId: selectedModelIds,
  });

  if (viewerEmbedApi.ui?.setUI) {
    for (const elementName of ["SidePanel", "MainToolbar", "MenuToolbar"]) {
      try {
        await viewerEmbedApi.ui.setUI({ name: elementName, state: "hidden" });
      } catch {
        try {
          await viewerEmbedApi.ui.setUI({ name: elementName, state: "collapsed" });
        } catch {
          // Ignorar si no aplica
        }
      }
    }
  }
}

export async function toggleProjectModelsInViewer(
  modelId: string,
  loaded: boolean
): Promise<void> {
  if (!viewerEmbedApi) return;
  await viewerEmbedApi.viewer.toggleModel(modelId, loaded);
}

export async function focusElementIn3DViewer(
  elementId: string
): Promise<{ ok: boolean; message: string }> {
  const targetViewer = viewerEmbedApi || parentApi;
  if (!targetViewer) {
    return { ok: true, message: `Enfoque simulado en minivisor sobre el elemento ${elementId}.` };
  }
  try {
    const numericId = Number(elementId.replace("#", ""));
    await targetViewer.viewer.setSelection({ objectRuntimeIds: [numericId] }, "set");
    await targetViewer.viewer.setCamera({ selected: true });
    return { ok: true, message: `Cámara enfocada en ${elementId}.` };
  } catch (err) {
    return {
      ok: false,
      message: `No se pudo enfocar el elemento ${elementId} en el visor: ${
        err instanceof Error ? err.message : String(err)
      }`,
    };
  }
}

interface ViewerExtras {
  getSnapshot?: () => Promise<string>;
  getModels: (state?: string) => Promise<Array<{ id: string; versionId?: string }>>;
  convertToObjectRuntimeIds?: (modelId: string, externalIds: string[]) => Promise<number[]>;
  setSelection: (selector: unknown, mode: string) => Promise<void>;
  setCamera: (selector: unknown) => Promise<void>;
  getSelection?: () => Promise<Array<{ modelId: string; objectRuntimeIds?: number[] }>>;
  getObjectProperties?: (modelId: string, runtimeIds: number[]) => Promise<ObjectProperties[]>;
}

interface ObjectProperties {
  class?: string;
  product?: { name?: string };
  properties?: Array<{ name?: string; properties?: Array<{ name: string; value: unknown }> }>;
}

export interface ElementProperties {
  name: string;
  rows: Array<{ group: string; name: string; value: string }>;
}

/** Propiedades del primer elemento seleccionado en el minivisor, o null si no hay ninguno. */
export async function readSelectedProperties(): Promise<ElementProperties | null> {
  const viewer = viewerEmbedApi?.viewer as unknown as ViewerExtras | undefined;
  const picked = (await viewer?.getSelection?.())?.find((s) => s.objectRuntimeIds?.length);
  if (!picked) return null;
  const [found] = (await viewer!.getObjectProperties?.(picked.modelId, picked.objectRuntimeIds!.slice(0, 1))) ?? [];
  if (!found) return null;
  return {
    name: found.product?.name || found.class || "Elemento",
    rows: (found.properties ?? []).flatMap((set) =>
      (set.properties ?? []).map((p) => ({ group: set.name ?? "", name: p.name, value: String(p.value ?? "") }))),
  };
}

/** Imagen de la vista actual del minivisor, o null si no hay visor conectado. */
export async function captureViewerSnapshot(): Promise<string | null> {
  const viewer = viewerEmbedApi?.viewer as unknown as ViewerExtras | undefined;
  if (!viewer?.getSnapshot) return null;
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 15_000));
  return Promise.race([viewer.getSnapshot().catch(() => null), timeout]);
}

/**
 * Enfoca un elemento por el identificador que guarda la app (GUID de IFC),
 * buscándolo en los modelos cargados. Los "#123" van por focusElementIn3DViewer.
 */
export async function zoomToElement(elementId: string): Promise<{ ok: boolean; message: string }> {
  const viewer = viewerEmbedApi?.viewer as unknown as ViewerExtras | undefined;
  if (/^#?\d+$/.test(elementId) || !viewer?.convertToObjectRuntimeIds) return focusElementIn3DViewer(elementId);
  const candidates = [...new Set([ifcGuidToUuid(elementId) ?? elementId, elementId])];
  try {
    const models = await viewer.getModels("loaded");
    if (models.length === 0) return { ok: false, message: "Carga primero el modelo en el visor para enfocar el elemento." };
    for (const model of models) {
      for (const modelId of [model.id, model.versionId]) {
        if (!modelId) continue;
        const found = await viewer.convertToObjectRuntimeIds(modelId, candidates).catch(() => [] as number[]);
        const objectRuntimeIds = (found ?? []).filter((id) => typeof id === "number");
        if (objectRuntimeIds.length === 0) continue;
        const selector = { modelObjectIds: [{ modelId, objectRuntimeIds }] };
        await viewer.setSelection(selector, "set");
        await viewer.setCamera(selector);
        return { ok: true, message: "Cámara enfocada en el elemento." };
      }
    }
    return { ok: false, message: "El elemento no está en los modelos cargados en el visor." };
  } catch {
    return { ok: false, message: "El visor no pudo enfocar el elemento." };
  }
}
