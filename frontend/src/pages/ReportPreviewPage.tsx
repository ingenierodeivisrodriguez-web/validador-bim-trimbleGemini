import { useState } from "react";
import { useApp } from "../appContext";
import { ReportTabs } from "../components/ReportTabs";
import { Badge, Card, Check, Kpi, PageHeader, ProgressBar } from "../components/ui";
import { downloadReport } from "../services/apiClient";
import { currentMilestone, disciplinesAtRisk, formatDate, formatPercent, formatPoints, plural, progressTone, today } from "../services/view";
import type { DashboardData } from "../types";

const SECTIONS = [
  ["RESUMEN", "Resumen"], ["DISCIPLINAS", "Avance por disciplina"], ["HALLAZGOS", "Hallazgos"],
  ["CAMBIOS", "Cambios de versión"], ["HITOS", "Hitos"], ["HISTORICO", "Histórico"],
] as const;

export function ReportPreviewPage({ data }: { data: DashboardData }) {
  const { run, busy, go } = useApp();
  const [sections, setSections] = useState<string[]>(SECTIONS.map(([code]) => code));
  const has = (code: string) => sections.includes(code);
  const open = data.checklist.filter((c) => c.status !== "CUMPLE");
  const risk = disciplinesAtRisk(data.disciplines, data.milestones);
  const milestone = currentMilestone(data.milestones);
  const nameOf = (code: string) => data.disciplines.find((d) => d.code === code)?.name ?? code;
  const download = (kind: "pdf" | "excel") =>
    run(() => downloadReport(data.projectId, kind, { date: today(), ...(sections.length < SECTIONS.length ? { sections } : {}) }));

  return (
    <>
      <PageHeader title="Reporte Ejecutivo de Diseño BIM">
        <button className="btn" disabled={busy || !sections.length} onClick={() => download("excel")}>Descargar Excel (.xlsx)</button>
        <button className="btn btn-primary" disabled={busy || !sections.length} onClick={() => download("pdf")}>Descargar PDF</button>
      </PageHeader>
      <ReportTabs current="report" />
      <Card>
        <div className="row wrap" role="group" aria-label="Secciones del reporte">
          <b>Secciones del reporte:</b>
          {SECTIONS.map(([code, label]) => (
            <Check key={code} label={label} checked={has(code)} onChange={(on) => setSections((list) => SECTIONS.map(([c]) => c).filter((c) => (c === code ? on : list.includes(c))))} />
          ))}
        </div>
      </Card>
      <article className="card paper">
        <h2>Informe Ejecutivo de Validación BIM · {data.projectName}</h2>
        <p className="muted">Modelo: {data.modelName} · Emitido por {data.userEmail} · {formatDate(today())}</p>
        {sections.length === 0 && <p className="muted">Marca al menos una sección para descargar el informe.</p>}
        {has("RESUMEN") && (
          <div className="grid-4">
            <Kpi label="Avance global" value={`${data.globalPercent}%`} note={`D ${formatPercent(data.designPercent)} · M ${formatPercent(data.modelPercent)} · ${formatPoints(data.gapPercent)}`} />
            <Kpi label="Disciplinas en riesgo" value={`${risk?.atRisk.length ?? 0} / ${data.disciplines.length}`} note={risk ? `Bajo ${risk.milestone.gateMinPercent}%` : undefined} />
            <Kpi label="Hallazgos abiertos" value={open.length} />
            <Kpi label="Hito activo" value={milestone?.name ?? "Ninguno"} note={milestone?.dueDate && formatDate(milestone.dueDate)} />
          </div>
        )}
        {has("DISCIPLINAS") && <section><h3>Avance por disciplina</h3>
          <div className="grid-2 tight">
            {data.disciplines.map((d) => (
              <div key={d.code}>
                <div className="row bar-label"><span>{d.name}</span><b className="push">{formatPercent(d.percent)}</b></div>
                <ProgressBar value={d.percent} tone={progressTone(d.percent)} />
              </div>
            ))}
          </div></section>}
        {has("HITOS") && <section><h3>Estado de hitos</h3>
          <div className="table-wrap"><table><thead><tr><th>Hito</th><th>Fecha</th><th>Meta</th><th>Estado</th></tr></thead><tbody>
            {data.milestones.map((m) => <tr key={m.id}><td>{m.name}</td><td>{m.dueDate ? formatDate(m.dueDate) : "–"}</td><td>{m.gateMinPercent}%</td>
              <td>{m.status === "COMPLETADO" ? <Badge tone="ok">Completado</Badge> : m.isGateLocked ? <Badge tone="bad">Bloqueado</Badge> : <Badge tone="info">Abierto</Badge>}</td></tr>)}
          </tbody></table></div></section>}
        {has("HALLAZGOS") && <section><h3>Hallazgos abiertos ({open.length})</h3>
          <div className="table-wrap"><table><thead><tr><th>Hallazgo</th><th>Disciplina</th><th>Plano</th></tr></thead><tbody>
            {open.slice(0, 8).map((c) => <tr key={c.id}><td>{c.title}</td><td>{nameOf(c.discipline)}</td><td>{c.evidencePdfName ?? "–"}</td></tr>)}
          </tbody></table></div>
          {open.length > 8 && <p className="muted">Y {open.length - 8} más en el archivo descargado.</p>}</section>}
        {has("CAMBIOS") && <section><h3>Cambios de versión</h3>
          <p>{data.changesSummary.toVersion} frente a {data.changesSummary.fromVersion}: {plural(data.changesSummary.totalChanges, "cambio", "cambios")}, {data.changesSummary.pendingRevalidation} por revalidar.</p></section>}
        {has("HISTORICO") && <section><h3>Histórico</h3>
          <p>El archivo incluye los últimos cortes guardados. <button className="link" onClick={() => go({ name: "history" })}>Ver el historial</button></p></section>}
      </article>
    </>
  );
}
