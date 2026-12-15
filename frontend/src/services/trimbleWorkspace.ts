import * as WorkspaceAPI from "trimble-connect-workspace-api";

export interface TrimbleContextInfo {
  connectedToTrimble: boolean;
  projectId: string;
  userEmail: string;
  warningMessage?: string;
}

let workspaceApi: WorkspaceAPI.WorkspaceAPI | null = null;

/**
 * Conecta la extensión con la ventana padre de Trimble Connect Web.
 * Si se abre directamente en un navegador fuera de Trimble Connect, devuelve modo local de prueba
 * con un aviso explícito (sin ocultar el estado).
 */
export async function connectToTrimbleWorkspace(): Promise<TrimbleContextInfo> {
  if (window.self === window.top) {
    return {
      connectedToTrimble: false,
      projectId: "demo-torre-1",
      userEmail: "coordinador@selvia.com",
      warningMessage:
        "Ejecutando fuera de Trimble Connect (modo local de vista previa). Las acciones 3D en vivo se simularán.",
    };
  }

  try {
    workspaceApi = await WorkspaceAPI.connect(
      window.parent,
      (_event, _args) => {
        // Eventos en tiempo real de Trimble Connect (selección, cambio de proyecto, etc.)
      },
      10_000
    );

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
      userEmail: "coordinador@selvia.com",
      warningMessage: `No se pudo enlazar con Trimble Connect Workspace API: ${detail}`,
    };
  }
}

export async function focusElementIn3DViewer(elementId: string): Promise<{ ok: boolean; message: string }> {
  if (!workspaceApi) {
    return {
      ok: true,
      message: `Enfoque simulado en minivisor sobre el elemento ${elementId}.`,
    };
  }
  try {
    await workspaceApi.viewer.setSelection({ objectRuntimeIds: [Number(elementId.replace("#", ""))] }, "set");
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
