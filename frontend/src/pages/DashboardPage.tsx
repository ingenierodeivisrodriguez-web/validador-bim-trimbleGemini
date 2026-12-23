import { useState } from "react";
import { useApp } from "../appContext";
import { ChecklistItemModal, MilestoneModal } from "../components/PlanningModals";
import { Badge, Card, Confirm, ProgressBar } from "../components/ui";
import { Viewer3D } from "../components/Viewer3D";
import { api } from "../services/apiClient";
import {
  disciplinesAtRisk, formatDate, formatPercent, formatPoints, plural, priorityDisciplines, progressTone,
} from "../services/view";
import type { ChecklistItem, DashboardData, MilestoneItem } from "../types";

const MILESTONE_STATUS = { COMPLETADO: "Completado", EN_CURSO: "En curso", PENDIENTE: "Pendiente" };

export function DashboardPage({ data }: { data: DashboardData }) {
  const { go, role, run, reload, notify, busy, openTodo } = useApp();
  const [showAll, setShowAll] = useState(false);
  const [showRisk, setShowRisk] = useState(false);
  const [filter, setFilter] = useState<string | null>(null);
  const [approving, setApproving] = useState<MilestoneItem | null>(null);
  const [milestone, setMilestone] = useState<MilestoneItem | "new" | null>(null);
  const [editing, setEditing] = useState<ChecklistItem | "new" | null>(null);

  const { disciplines, checklist, milestones, changesSummary } = data;
  const risk = disciplinesAtRisk(disciplines, milestones);
  const shown = showAll ? disciplines : priorityDisciplines(disciplines);
  const nameOf = (code: string) => disciplines.find((d) => d.code === code)?.name ?? code;
  const items = filter ? checklist.filter((c) => c.discipline === filter) : checklist;
  const canEdit = role !== "LECTOR_GERENCIA";
  const isCoordinator = role === "COORDINADOR_BIM";

  const toggleStatus = (item: ChecklistItem) =>
    run(async () => {
      await api(`/checklist/${item.id}`, "PATCH", { status: item.status === "CUMPLE" ? "OBSERVACION" : "CUMPLE" });
      await reload();
    });
  const approve = async (milestone: MilestoneItem) => {
    const ok = await run(async () => {
      await api(`/milestones/${milestone.id}/approve`, "POST");
      await reload();
    });
    if (ok) notify(`Hito ${milestone.name} aprobado.`);
    setApproving(null);
  };

  return (
    <>
      <div className="pills">
        {data.alerts.filter((a) => a.severity !== "danger").map((a) => {
          const item = checklist.find((c) => c.id === a.targetId);
          return (
            <div key={a.id} className={`pill pill-${a.severity}`}>
              <span>⚠ {a.text}</span>
              {item && (
                <button className="link" onClick={() => (item.sourceType === "IA_CRUCE" ? go({ name: "ai-audit", item }) : setFilter(item.discipline))}>
                  {a.actionLabel ?? "Revisar"}
                </button>
              )}
            </div>
          );
        })}
        {risk && risk.atRisk.length > 0 && (
          <div className="pill pill-danger">
            <span>
              <b>Hito en riesgo:</b> {plural(risk.atRisk.length, "disciplina", "disciplinas")} &lt;{risk.milestone.gateMinPercent}%
            </span>
            <button className="link" aria-expanded={showRisk} onClick={() => setShowRisk((s) => !s)}>
              {showRisk ? "Ocultar" : "Ver detalle"}
            </button>
          </div>
        )}
      </div>
      {showRisk && risk && (
        <Card title={`${risk.milestone.name}: por debajo del ${risk.milestone.gateMinPercent}%`}>
          <div className="chips">
            {risk.atRisk.map((d) => (
              <Badge key={d.code} tone={d.isCritical ? "bad" : "warn"}>
                {d.name}: {formatPercent(d.percent)}{d.isCritical ? " · Crítica" : ""}
              </Badge>
            ))}
          </div>
        </Card>
      )}

      <div className="grid-2">
        <Card
          title={`Minivisor 3D - ${data.projectName}`}
          extra={
            <button className="btn btn-sm" onClick={() => go({ name: "compare" })}>
              ⇄ {changesSummary.toVersion} vs {changesSummary.fromVersion}:{" "}
              {plural(changesSummary.pendingRevalidation, "cambio", "cambios")} por revalidar (Abrir Comparador)
            </button>
          }
        >
          <Viewer3D />
        </Card>

        <div className="stack">
          <Card title={`Avance Total: ${data.globalPercent}%`} extra={
            <span className="muted">
              D {formatPercent(data.designPercent)} · M {formatPercent(data.modelPercent)} · Brecha {formatPoints(data.gapPercent)}
            </span>
          }>
            <div className="progress-row">
              <div className="ring" style={{ background: `conic-gradient(var(--accent) ${data.globalPercent * 3.6}deg, var(--track) 0deg)` }}>
                <span>{data.globalPercent}%</span>
              </div>
              <div className="stack grow">
                <div className="row">
                  <span className="muted">{showAll ? "Todas las disciplinas" : "Prioridad / En riesgo"}</span>
                  {disciplines.length > 4 && (
                    <button className="btn btn-sm push" aria-expanded={showAll} onClick={() => setShowAll((s) => !s)}>
                      {showAll ? "Ver menos ▴" : `Ver todas (${disciplines.length}) ▾`}
                    </button>
                  )}
                </div>
                {shown.map((d) => (
                  <div key={d.code}>
                    <div className="row bar-label">
                      <span>{d.name}{d.isCritical && <small className="muted"> · Crítica</small>}</span>
                      <b className="push">{formatPercent(d.percent)}</b>
                    </div>
                    <ProgressBar value={d.percent} tone={progressTone(d.percent)} />
                    <small className="muted">
                      D {formatPercent(d.designPercent)} · M {formatPercent(d.modelPercent)} · Brecha {formatPoints(d.gapPercent)}
                    </small>
                  </div>
                ))}
              </div>
            </div>
          </Card>

          <Card title="Lista de Verificación de Calidad & IA (Modelo vs. PDF)" extra={<>
            <Badge>{plural(items.length, "elemento", "elementos")}</Badge>
            {isCoordinator && disciplines.length > 0 && <button className="btn btn-sm btn-primary" onClick={() => setEditing("new")}>+ Nuevo ítem</button>}
          </>}>
            <div className="chips chips-scroll" role="group" aria-label="Filtrar por disciplina">
              <button className="chip" aria-pressed={filter === null} onClick={() => setFilter(null)}>Todas</button>
              {disciplines.map((d) => (
                <button key={d.code} className="chip" aria-pressed={filter === d.code} onClick={() => setFilter(d.code)}>{d.name}</button>
              ))}
            </div>
            <div className="list scroll">
              {items.length === 0 && (disciplines.length > 0
                ? <p className="muted">{filter ? "Esta disciplina no tiene ítems en la lista." : "La lista está vacía."}</p>
                : <div className="row wrap">
                    <span className="muted">El proyecto aún no tiene disciplinas.</span>
                    {isCoordinator && <button className="btn btn-sm" onClick={() => go({ name: "admin" })}>Ir a Configuración</button>}
                  </div>)}
              {items.map((item) => (
                <div key={item.id} className="list-row">
                  <div className="grow">
                    <h3><span aria-hidden>{item.status === "CUMPLE" ? "✅" : item.status === "PENDIENTE" ? "🕓" : "⚠️"}</span> {item.title}</h3>
                    <p className="muted">
                      {nameOf(item.discipline)}{item.description && ` · ${item.description}`}
                      {item.evidencePdfName && ` · ${item.evidencePdfName}${item.evidencePdfPage ? ` (pág. ${item.evidencePdfPage})` : ""}`}
                    </p>
                  </div>
                  <div className="row">
                    {item.sourceType === "IA_CRUCE" && (
                      <button className="btn btn-sm" onClick={() => go({ name: "ai-audit", item })}>Ver Cruce IA</button>
                    )}
                    {canEdit && item.status !== "CUMPLE" && (
                      <button className="btn btn-sm" onClick={() => openTodo(item)}>{item.linkedTodoId ? "To-Do creado" : "+ To-Do 3D"}</button>
                    )}
                    {canEdit ? (
                      <button className="btn btn-sm" disabled={busy} onClick={() => toggleStatus(item)}
                        title={item.status === "CUMPLE" ? "Volver a marcar con observación" : "Marcar como Cumple"}>
                        {item.status === "CUMPLE" ? "Reabrir" : "Aprobar"}
                      </button>
                    ) : <Badge tone={item.status === "CUMPLE" ? "ok" : "warn"}>{item.status === "CUMPLE" ? "Cumple" : "Abierto"}</Badge>}
                    {isCoordinator && <button className="btn btn-sm" aria-label={`Editar ${item.title}`} onClick={() => setEditing(item)}>Editar</button>}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>

      <Card title="Línea de Tiempo de Hitos"
        extra={isCoordinator && <button className="btn btn-sm btn-primary" onClick={() => setMilestone("new")}>+ Nuevo hito</button>}>
        {milestones.length === 0 && <p className="muted">El proyecto aún no tiene hitos.</p>}
        <div className="timeline">
          {milestones.map((ms) => (
            <div key={ms.id} className={`milestone ms-${ms.status}`}>
              <h3>{ms.name}</h3>
              <p className="muted">{MILESTONE_STATUS[ms.status]} · Meta {ms.gateMinPercent}%{ms.dueDate && ` · ${formatDate(ms.dueDate)}`}</p>
              {ms.isGateLocked && <p className="lock" title={ms.lockReason}>🔒 Bloqueado. {ms.lockReason}</p>}
              {isCoordinator && ms.status !== "COMPLETADO" && (
                <div className="row">
                  {ms.status === "EN_CURSO" && !ms.isGateLocked && (
                    <button className="btn btn-sm btn-primary" onClick={() => setApproving(ms)}>Aprobar hito</button>
                  )}
                  <button className="btn btn-sm" aria-label={`Editar ${ms.name}`} onClick={() => setMilestone(ms)}>Editar</button>
                </div>
              )}
            </div>
          ))}
        </div>
      </Card>
      {milestone && <MilestoneModal initial={milestone === "new" ? null : milestone} onClose={() => setMilestone(null)} />}
      {editing && (
        <ChecklistItemModal initial={editing === "new" ? null : editing} disciplines={disciplines} defaultDiscipline={filter} onClose={() => setEditing(null)} />
      )}
      {approving && (
        <Confirm title={`Aprobar ${approving.name}`} action="Aprobar hito" onClose={() => setApproving(null)} onConfirm={() => approve(approving)}>
          El hito quedará completado con tu nombre y no se puede reabrir desde la app.
        </Confirm>
      )}
    </>
  );
}
