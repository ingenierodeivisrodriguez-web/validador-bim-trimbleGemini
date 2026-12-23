import { useEffect, useMemo, useState } from "react";
import { useApp } from "../appContext";
import { Badge, Card, PageHeader, Tone } from "../components/ui";
import { Viewer3D } from "../components/Viewer3D";
import { api } from "../services/apiClient";
import { zoomToElement } from "../services/trimbleWorkspace";
import { plural } from "../services/view";
import type { ChangeType, ModelChange } from "../types";

const TYPES: Array<{ type: ChangeType; label: string; one: string; tone: Tone }> = [
  { type: "AGREGADO", label: "Agregados", one: "Agregado", tone: "ok" },
  { type: "MODIFICADO", label: "Modificados", one: "Modificado", tone: "warn" },
  { type: "PARAMETRO", label: "Parámetros", one: "Parámetro", tone: "info" },
  { type: "ELIMINADO", label: "Eliminados", one: "Eliminado", tone: "bad" },
];
const pairOf = (c: ModelChange) => `${c.modelName} · ${c.fromVersion} → ${c.toVersion}`;

export function CompareVersionsPage() {
  const { ctx, demo, role, viewer, run, busy, notify, reload } = useApp();
  const [changes, setChanges] = useState<ModelChange[] | null>(null);
  const [pair, setPair] = useState("");
  const [type, setType] = useState<ChangeType | null>(null);
  const [tab, setTab] = useState<"todos" | "pendientes" | "revalidados">("todos");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showProperties, setShowProperties] = useState(false);
  const [modelId, setModelId] = useState("");
  const coordinator = role === "COORDINADOR_BIM";
  const path = `/compare-versions/${encodeURIComponent(ctx.projectId)}`;

  function show(list: ModelChange[], preferred?: ModelChange) {
    setChanges(list);
    setPair(preferred ? pairOf(preferred) : list[0] ? pairOf(list[0]) : "");
    setSelectedId(null);
  }
  useEffect(() => {
    void run(async () => show((await api<{ changes: ModelChange[] }>(path)).changes));
  }, [path]);

  const pairs = useMemo(() => [...new Set((changes ?? []).map(pairOf))], [changes]);
  const ofPair = (changes ?? []).filter((c) => pairOf(c) === pair);
  const pending = ofPair.filter((c) => !c.revalidated).length;
  const byType = type ? ofPair.filter((c) => c.changeType === type) : ofPair;
  const visible = byType.filter((c) => tab === "todos" || c.revalidated === (tab === "revalidados"));
  const selected = ofPair.find((c) => c.id === selectedId) ?? null;
  const models = viewer.models.length || !demo ? viewer.models : [{ id: "demo", name: "ESTRUCTURA.rvt" }];

  const compare = () => run(async () => {
    const result = await api<{ changes: ModelChange[]; warnings: string[] }>(path, "POST", { modelId });
    const all = await api<{ changes: ModelChange[] }>(path);
    show(all.changes, result.changes[0]);
    notify([result.changes.length ? `Comparación lista: ${plural(result.changes.length, "cambio", "cambios")}.` : "Las dos últimas versiones no tienen diferencias.", ...result.warnings].join(" "));
    await reload();
  });
  const revalidate = (change: ModelChange) => run(async () => {
    await api(`/compare-versions/${change.id}/revalidate`, "PATCH");
    setChanges((list) => list!.map((c) => (c.id === change.id ? { ...c, revalidated: true } : c)));
    await reload();
  });
  const zoom = async (change: ModelChange) => {
    setSelectedId(change.id);
    notify((await zoomToElement(change.elementId)).message);
  };

  return (
    <>
      <PageHeader title="Comparador de Versiones 3D" badge={<Badge tone={pending ? "warn" : "ok"}>{plural(pending, "pendiente", "pendientes")} por revalidar</Badge>}>
        {pairs.length > 0 && (
          <select aria-label="Comparación guardada" value={pair} onChange={(e) => { setPair(e.target.value); setSelectedId(null); }}>
            {pairs.map((p) => <option key={p}>{p}</option>)}
          </select>
        )}
      </PageHeader>
      {coordinator && (
        <Card>
          <div className="row wrap">
            <b>Nueva comparación</b>
            <select aria-label="Modelo por comparar" value={modelId} onChange={(e) => setModelId(e.target.value)}>
              <option value="">Elige un modelo…</option>
              {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
            <button className="btn btn-primary" disabled={!modelId || busy} onClick={compare}>
              {busy ? "Trabajando…" : "Comparar sus dos últimas versiones"}
            </button>
          </div>
        </Card>
      )}

      <div className="grid-4">
        {TYPES.map((t) => (
          <button key={t.type} className={`card type-card top-${t.tone}`} aria-pressed={type === t.type} onClick={() => setType(type === t.type ? null : t.type)}>
            {t.label} · {ofPair.filter((c) => c.changeType === t.type).length}
          </button>
        ))}
      </div>

      <div className="grid-2 grid-wide">
        <Card title={`Visor de Cambios 3D${ofPair[0] ? ` (${ofPair[0].fromVersion} vs. ${ofPair[0].toVersion})` : ""}`}>
          <Viewer3D />
          <div className="row wrap">
            {TYPES.map((t) => <Badge key={t.type} tone={t.tone}>{t.one}</Badge>)}
            <button className="btn btn-primary push" aria-expanded={showProperties} onClick={() => setShowProperties((s) => !s)}>
              Propiedades {showProperties ? "▴" : "▾"}
            </button>
          </div>
          {showProperties && (
            <div className="panel">
              {!selected ? <p className="muted">Elige un cambio de la lista para ver sus propiedades.</p> : (
                <>
                  <h3>Propiedades del elemento seleccionado · {selected.elementName}</h3>
                  <p className="muted">{selected.category} · ID {selected.elementId} · {selected.modelName}</p>
                  {selected.properties.length === 0 ? <p className="muted">El modelo no trae propiedades para este elemento.</p> : (
                    <div className="table-wrap scroll">
                      <table>
                        <thead><tr><th>Grupo</th><th>Propiedad</th><th>{selected.fromVersion}</th><th>{selected.toVersion}</th></tr></thead>
                        <tbody>
                          {selected.properties.map((p) => (
                            <tr key={`${p.group}/${p.name}`} className={p.previous !== p.current ? "changed" : ""}>
                              <td>{p.group}</td><td>{p.name}</td><td>{p.previous ?? "–"}</td><td>{p.current ?? "–"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </Card>

        <Card title="Cambios Detectados" extra={<span className="muted">({visible.length})</span>}>
          <div className="tabs" role="group" aria-label="Estado de los cambios">
            <button aria-pressed={tab === "todos"} onClick={() => setTab("todos")}>Todos ({byType.length})</button>
            <button aria-pressed={tab === "pendientes"} onClick={() => setTab("pendientes")}>Pendientes ({byType.filter((c) => !c.revalidated).length})</button>
            <button aria-pressed={tab === "revalidados"} onClick={() => setTab("revalidados")}>Revalidados ({byType.filter((c) => c.revalidated).length})</button>
          </div>
          <div className="list scroll tall">
            {changes?.length === 0 && <p className="muted">Todavía no hay comparaciones guardadas en este proyecto.</p>}
            {ofPair.length > 0 && visible.length === 0 && <p className="muted">No hay cambios con este filtro.</p>}
            {visible.map((c) => {
              const t = TYPES.find((x) => x.type === c.changeType)!;
              return (
                <div key={c.id} className={`change ${c.id === selectedId ? "selected" : ""}`}>
                  <button className="change-main" aria-pressed={c.id === selectedId} onClick={() => setSelectedId(c.id)}>
                    <Badge tone={t.tone}>{t.one}</Badge> <b>{c.elementName}</b>
                    <span className="muted">{c.previousValue ? `${c.detailSummary}: ${c.previousValue} → ${c.newValue}` : c.detailSummary}</span>
                  </button>
                  <div className="row">
                    <button className="btn btn-sm" onClick={() => zoom(c)}>Zoom 3D</button>
                    <span className="push">
                      {c.revalidated ? <Badge tone="ok">✓ Revalidado</Badge>
                        : coordinator ? <button className="btn btn-sm" disabled={busy} onClick={() => revalidate(c)}>Revalidar</button>
                        : <Badge tone="warn">Pendiente</Badge>}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      </div>
    </>
  );
}
