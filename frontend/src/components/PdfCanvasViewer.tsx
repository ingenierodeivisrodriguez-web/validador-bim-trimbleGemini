import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6];
/** Browsers fail to paint canvases much larger than this; beyond it the sheet loses some sharpness instead. */
const MAX_PIXELS = 32_000_000;

/** Se descarga solo al abrir el primer plano. */
async function loadPdfJs() {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  return pdfjs;
}

function messageOf(err: unknown): string {
  const name = err instanceof Error ? err.name : "";
  if (name === "PasswordException") return "El plano está protegido con contraseña.";
  if (name === "InvalidPDFException") return "El archivo está dañado o no es un PDF.";
  return "No se pudo cargar el plano desde Trimble Connect.";
}

/**
 * Dibuja el PDF en un canvas. El lector del navegador no sirve aquí: queda
 * bloqueado dentro del iframe de Trimble Connect. Úsalo con `key` por archivo.
 */
export function PdfCanvasViewer({ name, page: initialPage = 1, getUrl, unavailable }: {
  name: string;
  page?: number;
  /** Dirección temporal del archivo, o null si no hay un archivo real. */
  getUrl: () => Promise<string | null>;
  /** Mensaje cuando getUrl devuelve null. */
  unavailable: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>("Cargando plano PDF...");
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState(initialPage);
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);

  useEffect(() => setPage(initialPage), [initialPage]);

  useEffect(() => {
    const control = new AbortController();
    let close: (() => void) | undefined;
    setDoc(null);
    setFailed(false);
    setMessage("Cargando plano PDF...");
    (async () => {
      const url = await getUrl();
      if (control.signal.aborted) return;
      setLink(url);
      if (!url) return setMessage(unavailable);
      const [pdfjs, res] = await Promise.all([loadPdfJs(), fetch(url, { signal: control.signal })]);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.arrayBuffer();
      if (control.signal.aborted) return;
      const task = pdfjs.getDocument({ data, isEvalSupported: false });
      close = () => void task.destroy();
      const opened = await task.promise;
      if (control.signal.aborted) return;
      setDoc(opened);
      setMessage(null);
    })().catch((err) => {
      if (control.signal.aborted) return;
      setFailed(true);
      setMessage(messageOf(err));
    });
    return () => {
      control.abort();
      close?.();
    };
  }, [attempt]);

  // The scrollbar space is reserved in CSS, so drawing the sheet does not change this width
  useLayoutEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const measure = () => setWidth(box.current?.clientWidth ?? 0);
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(measure, 150);
    });
    measure();
    observer.observe(box.current!);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, []);

  const total = doc?.numPages ?? 0;
  const current = Math.min(Math.max(1, page), total || 1);

  useEffect(() => {
    if (!doc || width === 0) return;
    let active = true;
    let cancel: (() => void) | undefined;
    (async () => {
      const source = await doc.getPage(current);
      if (!active) return;
      const fit = width / source.getViewport({ scale: 1 }).width;
      const size = source.getViewport({ scale: fit * zoom });
      const ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (size.width * size.height)));
      const viewport = source.getViewport({ scale: fit * zoom * ratio });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = `${Math.floor(size.width)}px`;
      canvas.style.height = `${Math.floor(size.height)}px`;
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", `${name}, página ${current} de ${total}`);
      const task = source.render({ canvasContext: canvas.getContext("2d")!, viewport });
      cancel = () => task.cancel();
      await task.promise;
      if (!active || !sheet.current || !box.current) return;
      // Swap only when finished, keeping the same point of the sheet in the middle
      const view = box.current;
      const samePage = sheet.current.dataset.page === String(current);
      const x = (view.scrollLeft + view.clientWidth / 2) / view.scrollWidth;
      const y = (view.scrollTop + view.clientHeight / 2) / view.scrollHeight;
      sheet.current.replaceChildren(canvas);
      sheet.current.dataset.page = String(current);
      view.scrollLeft = samePage ? x * view.scrollWidth - view.clientWidth / 2 : 0;
      view.scrollTop = samePage ? y * view.scrollHeight - view.clientHeight / 2 : 0;
      setMessage(null);
    })().catch(() => {
      if (!active) return;
      setFailed(true);
      setMessage(`No se pudo dibujar la página ${current}.`);
    });
    return () => {
      active = false;
      cancel?.();
    };
  }, [doc, current, zoom, width]);

  const step = (direction: 1 | -1) => setZoom((z) => ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, ZOOMS.indexOf(z) + direction))]);
  const openLink = link && <a className="btn btn-sm" href={link} target="_blank" rel="noreferrer">Abrir PDF</a>;

  return (
    <>
      <div className="viewer-frame">
        <div ref={box} className="pdf-scroll" tabIndex={0} aria-label={`Plano ${name}`}><div ref={sheet} /></div>
        {message && (
          <div className="viewer-offline" role="status">
            <div className="stack">
              <span>{message}</span>
              {failed && (
                <div className="row pdf-actions">
                  <button className="btn btn-sm" onClick={() => setAttempt((n) => n + 1)}>Reintentar</button>{openLink}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      <div className="viewer-tools">
        <button className="btn btn-sm" aria-label="Página anterior" disabled={!doc || current <= 1} onClick={() => setPage(current - 1)}>‹</button>
        <span className="nowrap">Pág. {doc ? current : "–"} / {doc ? total : "–"}</span>
        <button className="btn btn-sm" aria-label="Página siguiente" disabled={!doc || current >= total} onClick={() => setPage(current + 1)}>›</button>
        <span className="row push">
          <button className="btn btn-sm" aria-label="Alejar" disabled={!doc || zoom === ZOOMS[0]} onClick={() => step(-1)}>−</button>
          <button className="btn btn-sm" title="Ajustar al ancho" disabled={!doc} onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
          <button className="btn btn-sm" aria-label="Acercar" disabled={!doc || zoom === ZOOMS[ZOOMS.length - 1]} onClick={() => step(1)}>+</button>
        </span>
        <span className="push">{openLink}</span>
      </div>
    </>
  );
}
