import { ReactNode, useState } from "react";
import { useApp } from "../appContext";

/**
 * Minivisor limpio: los modelos se eligen y se cargan desde debajo, nunca dentro
 * del iframe. Solo se abre con modelos reales del proyecto. Con `marked`, la
 * pantalla trae su propia lista de archivos y aquí no se repite.
 */
export function Viewer3D({ marked, children }: { marked?: number; children?: ReactNode }) {
  const { ctx, viewer } = useApp();
  const [open, setOpen] = useState(false);
  const { models, selectedIds, loadedIds } = viewer;
  const picker = marked === undefined;
  return (
    <>
      <div className="viewer-frame">
        {ctx.connectedToTrimble && ctx.projectId && loadedIds.length > 0 ? (
          <iframe
            ref={viewer.iframeRef}
            onLoad={viewer.onIframeLoad}
            title="Minivisor 3D Trimble Connect"
            src={`https://web.connect.trimble.com/?isEmbedded=true&projectId=${encodeURIComponent(ctx.projectId)}`}
            allow="fullscreen"
          />
        ) : (
          <div className="viewer-offline">
            {!ctx.connectedToTrimble ? "El modelo 3D se ve al abrir la extensión dentro de Trimble Connect."
              : selectedIds.length > 0 ? "Pulsa \"Cargar en Visor\" para ver el modelo elegido."
              : "Elige un modelo 3D del proyecto para verlo aquí."}
          </div>
        )}
      </div>
      <div className="viewer-tools">
        {picker && (
          <button className="btn btn-sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            Seleccionar Modelos ({selectedIds.length}/{models.length}) ▾
          </button>
        )}
        <button
          className="btn btn-sm btn-primary"
          disabled={selectedIds.length === 0}
          onClick={() => {
            setOpen(false);
            void viewer.load();
          }}
        >
          Cargar en Visor ({marked ?? selectedIds.length})
        </button>
        {picker && <span className="muted push">Vista 3D limpia · Selección fuera del visor</span>}
        {children}
      </div>
      {picker && open && (
        <div className="model-list">
          {models.length === 0 ? (
            <span className="muted">
              {!viewer.hasToken ? "Acepta el permiso de acceso de Validador BIM en Trimble Connect para listar tus modelos."
                : viewer.filesStatus === "loading" ? "Cargando modelos del proyecto..."
                : "No se encontraron archivos 3D (.ifc, .trb, .rvt, .skp) en este proyecto."}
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
