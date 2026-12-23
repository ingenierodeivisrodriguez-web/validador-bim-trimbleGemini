import { useEffect, useState } from "react";
import { useApp } from "../appContext";
import { ReportTabs } from "../components/ReportTabs";
import { Badge, Card, Field, Kpi, Modal, PageHeader } from "../components/ui";
import { api, ApiError, downloadReport } from "../services/apiClient";
import { daysUntil, formatDate, formatPercent, formatPoints, today } from "../services/view";
import type { Goal, Snapshot } from "../types";

export function ReportHistoryPage() {
  const { ctx, role, run, busy, go, notify, setError } = useApp();
  const [data, setData] = useState<{ snapshots: Snapshot[]; goal: Goal | null } | null>(null);
  const [search, setSearch] = useState("");
  const [goal, setGoal] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [label, setLabel] = useState("");
  const [replace, setReplace] = useState(false);
  const path = `/report-snapshots/${encodeURIComponent(ctx.projectId)}`;
  const load = async () => setData(await api(path));
  useEffect(() => { void run(load); }, [path]);

  const snapshots = data?.snapshots ?? [];
  const goals = [...new Set(snapshots.flatMap((s) => (s.goal ? [s.goal.name] : [])))];
  const query = search.trim().toLowerCase();
  const rows = snapshots.filter((s) => (!goal || s.goal?.name === goal) && `${s.label} ${formatDate(s.cutDate)}`.toLowerCase().includes(query));
  const [latest, previous] = snapshots;

  const closeSave = () => { setSaving(false); setReplace(false); setLabel(""); };
  const save = async () => {
    let exists = false;
    const ok = await run(async () => {
      try {
        await api(path, "POST", { ...(label.trim() ? { label } : {}), replace });
      } catch (err) {
        if (!(err instanceof ApiError) || err.code !== "SNAPSHOT_EXISTS") throw err;
        exists = true;
        return;
      }
      await load();
    });
    if (exists) return setReplace(true);
    if (ok) { closeSave(); notify("Corte guardado."); }
  };
  const compare = () => {
    const [to, from] = snapshots.filter((s) => chosen.includes(s.id)); // Newest first
    go({ name: "report-compare", from: from.id, to: to.id });
  };
  const days = data?.goal ? daysUntil(data.goal.date) : null;

  return (
    <>
      <PageHeader title="Informes Ejecutivos Guardados">
        {role === "COORDINADOR_BIM" && <button className="btn btn-primary" onClick={() => { setError(null); setSaving(true); }}>+ Guardar Nuevo Corte</button>}
      </PageHeader>
      <ReportTabs current="history" />
      <div className="grid-3">
        <Kpi label="Cortes registrados" value={snapshots.length} note={latest && `Último: ${formatDate(latest.cutDate)}`} />
        <Kpi label="Cambio desde el corte anterior" value={latest && previous ? formatPoints(Math.round((latest.globalPercent - previous.globalPercent) * 10) / 10) : "–"} note="Avance global" />
        <Kpi label="Próxima meta" value={data?.goal ? `${data.goal.name} · ${data.goal.minPercent}%` : "Sin meta"}
          note={data?.goal && days !== null ? `${formatDate(data.goal.date)} · ${days >= 0 ? `faltan ${days} días` : `venció hace ${-days} días`}` : undefined} />
      </div>
      <Card>
        <div className="row wrap">
          <input type="search" aria-label="Buscar corte" placeholder="Buscar corte…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select aria-label="Filtrar por meta" value={goal} onChange={(e) => setGoal(e.target.value)}>
            <option value="">Todas las metas</option>{goals.map((g) => <option key={g}>{g}</option>)}
          </select>
          <button className="btn btn-primary push" disabled={chosen.length !== 2} onClick={compare}>Comparar seleccionados ({chosen.length})</button>
          <button className="btn" disabled={busy || !snapshots.length} onClick={() => run(() => downloadReport(ctx.projectId, "excel", { sections: ["HISTORICO"], date: today() }))}>Exportar todo</button>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Comparar</th><th>Nombre</th><th>Fecha</th><th>Meta vigente</th><th>Global</th><th>D / M</th><th>Brecha</th><th>Estado</th><th>Descargar</th></tr></thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id}>
                  <td><input type="checkbox" aria-label={`Comparar ${s.label}`} checked={chosen.includes(s.id)} disabled={!chosen.includes(s.id) && chosen.length === 2}
                    onChange={() => setChosen((list) => (list.includes(s.id) ? list.filter((x) => x !== s.id) : [...list, s.id]))} /></td>
                  <td><b>{s.label}</b></td>
                  <td className="nowrap">{formatDate(s.cutDate)}</td>
                  <td>{s.goal ? `${s.goal.name} (${s.goal.minPercent}%)` : "–"}</td>
                  <td>{s.globalPercent}%</td>
                  <td className="nowrap">{formatPercent(s.designPercent)} / {formatPercent(s.modelPercent)}</td>
                  <td><Badge tone={(s.gapPercent ?? 0) > 10 ? "warn" : "neutral"}>{formatPoints(s.gapPercent)}</Badge></td>
                  <td>{s === latest ? <Badge tone="info">Último corte</Badge> : <Badge>Archivado</Badge>}</td>
                  <td className="nowrap">
                    {(["pdf", "excel"] as const).map((kind) => (
                      <button key={kind} className="btn btn-sm" disabled={busy} aria-label={`Descargar ${kind === "pdf" ? "PDF" : "Excel"} de ${s.label}`}
                        onClick={() => run(() => downloadReport(ctx.projectId, kind, { snapshotId: s.id, date: s.cutDate }))}>{kind === "pdf" ? "PDF" : "Excel"}</button>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {data && rows.length === 0 && <p className="muted">{snapshots.length ? "Ningún corte coincide con el filtro." : "Todavía no hay cortes guardados."}</p>}
      </Card>
      {saving && (
        <Modal title="Guardar nuevo corte" onClose={closeSave} footer={<>
          <button className="btn push" onClick={closeSave}>Cancelar</button>
          <button className="btn btn-primary" disabled={busy} onClick={save}>{replace ? "Reemplazar el corte de hoy" : "Guardar corte"}</button>
        </>}>
          {replace && <div className="info-banner" role="alert">Ya hay un corte de hoy. Si continúas, este lo reemplaza y el anterior se pierde.</div>}
          <p>Se guarda el avance de hoy ({formatDate(today())}) con su informe completo.</p>
          <Field label="Nombre (opcional)"><input value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} /></Field>
        </Modal>
      )}
    </>
  );
}
