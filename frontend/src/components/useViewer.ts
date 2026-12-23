import { RefObject, useEffect, useRef, useState } from "react";
import {
  fetchProjectModelsFromTrimble, hideViewerChromeAndConnect, TrimbleContextInfo, TrimbleModelItem,
} from "../services/trimbleWorkspace";

export interface ViewerState {
  iframeRef: RefObject<HTMLIFrameElement>;
  models: TrimbleModelItem[];
  selectedIds: string[];
  hasToken: boolean;
  onIframeLoad: () => Promise<void>;
  toggle: (modelId: string) => void;
  /** Carga en el visor los modelos indicados o, sin indicarlos, los marcados. */
  apply: (modelIds?: string[]) => Promise<void>;
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Vive en App para conservar los modelos elegidos al cambiar de pantalla. */
export function useViewer(
  ctx: TrimbleContextInfo | null, token: string | null, onError: (message: string) => void
): ViewerState {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [models, setModels] = useState<TrimbleModelItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  useEffect(() => {
    if (!token || !ctx?.projectId) return;
    fetchProjectModelsFromTrimble(ctx.projectId, token, ctx.projectLocation)
      .then(setModels)
      .catch((err) => onError(`No se pudieron listar los modelos: ${messageOf(err)}`));
  }, [token, ctx?.projectId, ctx?.projectLocation]);

  async function connect(modelIds: string[], failure: string) {
    if (!iframeRef.current || !ctx?.projectId) return;
    try {
      await hideViewerChromeAndConnect(iframeRef.current, ctx.projectId, token, modelIds);
    } catch (err) {
      onError(`${failure}: ${messageOf(err)}`);
    }
  }

  return {
    iframeRef, models, selectedIds, hasToken: token !== null,
    onIframeLoad: async () => {
      if (ctx?.connectedToTrimble) await connect(selectedIds, "Error conectando Minivisor 3D");
    },
    toggle: (id) => setSelectedIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id])),
    apply: async (modelIds = selectedIds) => {
      setSelectedIds(modelIds);
      await connect(modelIds, "Error cargando modelos en el visor");
    },
  };
}
