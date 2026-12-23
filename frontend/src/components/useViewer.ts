import { RefObject, useEffect, useRef, useState } from "react";
import {
  fetchProjectFilesFromTrimble, hideViewerChromeAndConnect, TrimbleContextInfo, TrimbleProjectFile,
} from "../services/trimbleWorkspace";

export interface ViewerState {
  iframeRef: RefObject<HTMLIFrameElement>;
  /** Archivos reales del proyecto abierto en Trimble Connect. */
  models: TrimbleProjectFile[];
  pdfs: TrimbleProjectFile[];
  filesStatus: "loading" | "ready" | "error";
  /** false si faltó leer alguna carpeta. */
  filesComplete: boolean;
  reloadFiles: () => void;
  /** Modelos marcados. */
  selectedIds: string[];
  /** Modelos que muestra el visor. */
  loadedIds: string[];
  hasToken: boolean;
  onIframeLoad: () => Promise<void>;
  toggle: (modelId: string) => void;
  select: (modelIds: string[]) => void;
  /** Muestra en el visor los modelos indicados o, sin indicarlos, los marcados. No cambia lo marcado. */
  load: (modelIds?: string[]) => Promise<void>;
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Vive en App para conservar los modelos elegidos al cambiar de pantalla. */
export function useViewer(
  ctx: TrimbleContextInfo | null, token: string | null, onError: (message: string) => void
): ViewerState {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [files, setFiles] = useState<{ models: TrimbleProjectFile[]; pdfs: TrimbleProjectFile[]; complete: boolean }>({ models: [], pdfs: [], complete: true });
  const [filesStatus, setFilesStatus] = useState<ViewerState["filesStatus"]>("loading");
  const [attempt, setAttempt] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [loadedIds, setLoadedIds] = useState<string[]>([]);

  useEffect(() => {
    if (!token || !ctx?.connectedToTrimble || !ctx.projectId) return;
    let active = true;
    setFilesStatus("loading");
    fetchProjectFilesFromTrimble(ctx.projectId, token, ctx.projectLocation)
      .then((found) => {
        if (!active) return;
        setFiles(found);
        setFilesStatus("ready");
      })
      .catch((err) => {
        if (!active) return;
        setFilesStatus("error");
        onError(`No se pudieron listar los archivos del proyecto: ${messageOf(err)}`);
      });
    return () => { active = false; };
  }, [token, ctx?.connectedToTrimble, ctx?.projectId, ctx?.projectLocation, attempt]);

  async function connect(modelIds: string[], failure: string) {
    if (!iframeRef.current || !ctx?.projectId) return;
    try {
      await hideViewerChromeAndConnect(iframeRef.current, ctx.projectId, token, modelIds);
    } catch (err) {
      onError(`${failure}: ${messageOf(err)}`);
    }
  }

  return {
    iframeRef, models: files.models, pdfs: files.pdfs, filesStatus, filesComplete: files.complete,
    reloadFiles: () => setAttempt((n) => n + 1),
    selectedIds, loadedIds, hasToken: token !== null,
    onIframeLoad: () => connect(loadedIds, "Error conectando Minivisor 3D"),
    toggle: (id) => setSelectedIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id])),
    select: setSelectedIds,
    load: async (modelIds = selectedIds) => {
      // An id that is not a file of this project makes the Trimble viewer fail
      const real = modelIds.filter((id) => files.models.some((m) => m.id === id));
      setLoadedIds(real);
      // Without an iframe yet, it mounts now and connects when it loads
      if (real.length > 0) await connect(real, "Error cargando modelos en el visor");
    },
  };
}
