export interface TrimbleContextInfo {
  connectedToTrimble: boolean;
  projectId: string;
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
  project: { getCurrentProject: () => Promise<{ id: string }> };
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

/**
 * Consulta la lista real de archivos/modelos 3D del proyecto en Trimble Connect API.
 */
export async function fetchProjectModelsFromTrimble(
  projectId: string,
  accessToken: string
): Promise<TrimbleModelItem[]> {
  if (!projectId || !accessToken) return [];
  const res = await fetch(
    `https://app.connect.trimble.com/tc/api/2.0/search?projectId=${encodeURIComponent(
      projectId
    )}&type=FILE`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok) {
    throw new Error(`Error consultando modelos en Trimble (${res.status})`);
  }
  const items = (await res.json()) as Array<{ id: string; name: string; versionId?: string }>;
  const modelExts = [".ifc", ".trb", ".rvt", ".skp", ".dwg", ".nwd", ".tekla"];
  return items.filter((f) =>
    modelExts.some((ext) => f.name?.toLowerCase().endsWith(ext))
  );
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
    await viewerEmbedApi.embed.init3DViewer({
      projectId,
      modelId: selectedModelIds && selectedModelIds.length > 0 ? selectedModelIds : undefined,
    });
  }

  // Oculta completamente barras y columna lateral de íconos ("hidden")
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
