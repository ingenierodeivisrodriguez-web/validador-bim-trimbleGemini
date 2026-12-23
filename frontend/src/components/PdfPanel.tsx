import { useApp } from "../appContext";
import { api, getApiToken } from "../services/apiClient";
import { fetchTrimbleFileUrl } from "../services/trimbleWorkspace";
import type { FileRef } from "../types";
import { PdfCanvasViewer } from "./PdfCanvasViewer";

/** Muestra el plano elegido, pedido a Trimble con el permiso del propio usuario. */
export function PdfPanel({ file, page }: { file: FileRef | null; page?: number }) {
  const { ctx } = useApp();
  if (!file) {
    return (
      <>
        <div className="viewer-frame"><div className="viewer-offline">Marca un plano PDF para verlo aquí.</div></div>
        <div className="viewer-tools"><span className="muted">Sin plano elegido</span></div>
      </>
    );
  }
  const getUrl = async () => ctx.connectedToTrimble
    ? fetchTrimbleFileUrl(file.id, getApiToken() ?? "", ctx.projectLocation)
    : (await api<{ url: string | null }>(`/ai-crosscheck/${encodeURIComponent(ctx.projectId)}/files/${encodeURIComponent(file.id)}/url`)).url;
  return (
    <PdfCanvasViewer
      key={file.id} name={file.name} page={page} getUrl={getUrl}
      unavailable={`En modo demostración no hay un archivo real para ${file.name}.`}
    />
  );
}
