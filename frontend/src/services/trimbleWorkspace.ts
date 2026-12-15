export interface TrimbleContextInfo {
  connectedToTrimble: boolean;
  projectId: string;
  userEmail: string;
  warningMessage?: string;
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
  };
  viewer: {
    setSelection: (sel: { objectRuntimeIds: number[] }, mode: string) => Promise<void>;
    setCamera: (opts: { selected: boolean }) => Promise<void>;
  };
}

let workspaceApi: TrimbleApiInstance | null = null;

export async function connectToTrimbleWorkspace(): Promise<TrimbleContextInfo> {
  const sdk = (window as unknown as {
    TrimbleConnectWorkspace?: {
      connect: (
        win: Window,
        cb: (event: string, args: unknown) => void,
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
    workspaceApi = await sdk.connect(window.parent, () => {}, 10_000);

    // Registra el botón en el menú lateral izquierdo de Trimble Connect
    await workspaceApi.ui.setMenu({
      title: "Validador BIM",
      icon: "https://validador-bim-trimble-gemini-nine.vercel.app/icon.svg",
      command: "validador_bim_main",
      subMenus: [],
    });

    const project = await workspaceApi.project.getCurrentProject();
    const user = await workspaceApi.user.getUser();
    return {
      connectedToTrimble: true,
      projectId: project.id,
      userEmail: user.email || "usuario@trimble.com",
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

export async function focusElementIn3DViewer(
  elementId: string
): Promise<{ ok: boolean; message: string }> {
  if (!workspaceApi) {
    return { ok: true, message: `Enfoque simulado en minivisor sobre el elemento ${elementId}.` };
  }
  try {
    const numericId = Number(elementId.replace("#", ""));
    await workspaceApi.viewer.setSelection({ objectRuntimeIds: [numericId] }, "set");
    await workspaceApi.viewer.setCamera({ selected: true });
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
