import { useState } from "react";
import { useApp } from "../appContext";

/** Minivisor limpio: los modelos se eligen y se cargan desde debajo, nunca dentro del iframe. */
export function Viewer3D() {
  const { ctx, viewer } = useApp();
  const [open, setOpen] = useState(false);
  const { models, selectedIds } = viewer;
  return (
    <>
      <div className="viewer-frame">
        <iframe
          ref={viewer.iframeRef}
          onLoad={viewer.onIframeLoad}
          title="Minivisor 3D Trimble Connect"
          src={
            ctx.connectedToTrimble && ctx.projectId
              ? `https://web.connect.trimble.com/?isEmbedded=true&projectId=${encodeURIComponent(ctx.projectId)}`
              : "about:blank"
          }
          allow="fullscreen"
        />
        {!ctx.connectedToTrimble && (
          <div className="viewer-offline">El modelo 3D se ve al abrir la extensión dentro de Trimble Connect.</div>
        )}
      </div>
      <div className="viewer-tools">
        <button className="btn btn-sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          Seleccionar Modelos ({selectedIds.length}/{models.length}) ▾
        </button>
        <button
          className="btn btn-sm btn-primary"
          disabled={selectedIds.length === 0}
          onClick={() => {
            setOpen(false);
            void viewer.apply();
          }}
        >
          Cargar en Visor ({selectedIds.length})
        </button>
        <span className="muted push">Vista 3D limpia · Selección fuera del visor</span>
      </div>
      {open && (
        <div className="model-list">
          {models.length === 0 ? (
            <span className="muted">
              {viewer.hasToken
                ? "No se encontraron archivos 3D (.ifc, .trb, .rvt, .skp) en este proyecto."
                : "Acepta el permiso de acceso de Validador BIM en Trimble Connect para listar tus modelos."}
            </span>
          ) : (
            models.map((m) => (
              <label key={m.id} className="check">
                <input type="checkbox" checked={selectedIds.includes(m.id)} onChange={() => viewer.toggle(m.id)} />
                {m.name}
              </label>
            ))
          )}
        </div>
      )}
    </>
  );
}
