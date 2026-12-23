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

async function listFolderTreeModels(
  baseUrl: string,
  folderId: string,
  accessToken: string,
  depth = 0
): Promise<TrimbleModelItem[]> {
  if (depth > 4) return [];
  const res = await fetch(`${baseUrl}/folders/${encodeURIComponent(folderId)}/items`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return [];

  const items = (await res.json()) as Array<{
    id: string;
    name: string;
    type: string;
    versionId?: string;
  }>;

  const models: TrimbleModelItem[] = [];
  const subFolders: string[] = [];

  for (const item of items) {
    if (item.type === "FOLDER") {
      subFolders.push(item.id);
    } else if (item.type === "FILE" && isModelFile(item.name)) {
      models.push({ id: item.id, name: item.name, versionId: item.versionId });
    }
  }

  if (subFolders.length > 0) {
    const nested = await Promise.all(
      subFolders.map((id) => listFolderTreeModels(baseUrl, id, accessToken, depth + 1))
    );
    for (const arr of nested) models.push(...arr);
  }

  return models;
}

/**
 * Consulta los modelos 3D reales del proyecto recorriendo sus carpetas y usando /search como respaldo.
 */
export async function fetchProjectModelsFromTrimble(
  projectId: string,
  accessToken: string,
  projectLocation?: string
): Promise<TrimbleModelItem[]> {
  if (!projectId || !accessToken) return [];

  const baseUrl = getApiHostFromLocation(projectLocation);

  // 1. Intentar leer el proyecto para obtener su carpeta raíz (rootId)
  const projRes = await fetch(`${baseUrl}/projects/${encodeURIComponent(projectId)}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (projRes.ok) {
    const projData = (await projRes.json()) as { rootId?: string };
    if (projData.rootId) {
      const treeModels = await listFolderTreeModels(baseUrl, projData.rootId, accessToken);
      if (treeModels.length > 0) return treeModels;
    }
  }

  // 2. Respaldo con /search incluyendo query=*
  const searchRes = await fetch(
    `${baseUrl}/search?projectId=${encodeURIComponent(projectId)}&query=*&type=FILE`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (searchRes.ok) {
    const items = (await searchRes.json()) as Array<{
      id: string;
      name: string;
      versionId?: string;
    }>;
    return items.filter((f) => isModelFile(f.name));
  }

  return [];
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

  if (!sdk || !projectId) return;

  viewerEmbedApi = await sdk.connect(iframeEl, () => {}, 30_000);
  if (accessToken) {
    await viewerEmbedApi.embed.setTokens({ accessToken });
  }
  await viewerEmbedApi.embed.init3DViewer({
    projectId,
    modelId: selectedModelIds && selectedModelIds.length > 0 ? selectedModelIds : undefined,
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
