import { useEffect, useState } from "react";
import { useApp } from "../appContext";
import { api, getApiToken } from "../services/apiClient";
import { fetchTrimbleFileUrl } from "../services/trimbleWorkspace";
import type { FileRef } from "../types";

type State = { status: "loading" | "demo" | "error" | "ready"; message?: string; link?: string; view?: string };

/** Muestra el plano. Si el navegador no deja incrustarlo, queda el botón para abrirlo aparte. */
export function PdfPanel({ file, page }: { file: FileRef | null; page?: number }) {
  const { ctx } = useApp();
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    if (!file) return;
    let active = true;
    let objectUrl: string | undefined;
    setState({ status: "loading" });
    (async () => {
      const url = ctx.connectedToTrimble
        ? await fetchTrimbleFileUrl(file.id, getApiToken() ?? "", ctx.projectLocation)
        : (await api<{ url: string | null }>(`/ai-crosscheck/${encodeURIComponent(ctx.projectId)}/files/${encodeURIComponent(file.id)}/url`)).url;
      if (!url) return active && setState({ status: "demo" });
      const content = await fetch(url).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
      if (!active) return;
      if (content) objectUrl = URL.createObjectURL(new Blob([content], { type: "application/pdf" }));
      setState({ status: "ready", link: url, view: objectUrl });
    })().catch((err) => active && setState({ status: "error", message: err.message }));
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file?.id, ctx.projectId]);

  const at = page ? `#page=${page}` : "";
  return (
    <>
      <div className="viewer-frame">
        {file && state.view
          ? <iframe key={`${state.view}${at}`} title={`Plano ${file.name}`} src={`${state.view}${at}`} />
          : (
            <div className="viewer-offline">
              {!file ? "Marca un plano PDF para verlo aquí."
                : state.status === "loading" ? "Abriendo el plano…"
                : state.status === "demo" ? `En modo demostración no hay un archivo real para ${file.name}.`
                : state.status === "error" ? state.message
                : "El plano no se puede mostrar aquí. Usa Abrir PDF."}
            </div>
          )}
      </div>
      <div className="viewer-tools">
        <span className="muted">{file ? `${file.name}${page ? ` · pág. ${page}` : ""}` : "Sin plano elegido"}</span>
        {file && state.link && <a className="btn btn-sm push" href={`${state.link}${at}`} target="_blank" rel="noreferrer">Abrir PDF</a>}
      </div>
    </>
  );
}
