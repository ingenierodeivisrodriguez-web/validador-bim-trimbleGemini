import { useEffect, useState } from "react";
import { useApp } from "../appContext";
import { Badge, Card, Kpi, PageHeader, Tone } from "../components/ui";
import { api } from "../services/apiClient";
import { formatDate, formatPercent, formatPoints } from "../services/view";
import type { Measure, PaceStatus, Snapshot, SnapshotComparison } from "../types";

const MEASURES: Array<[Measure, string]> = [["design", "D · Diseño PDF"], ["model", "M · Modelo BIM"], ["percent", "Avance total"]];
const STATUS: Record<PaceStatus, { text: string; tone: Tone }> = {
  LOGRADA: { text: "Meta lograda", tone: "ok" }, CUMPLE: { text: "Cumple", tone: "ok" }, AJUSTE: { text: "Requiere ajuste", tone: "warn" },
  BAJO: { text: "Ritmo bajo", tone: "bad" }, VENCIDA: { text: "Meta vencida", tone: "bad" },
};
const pace = (n: number | null) => (n === null ? "–" : `${n > 0 ? "+" : ""}${n} pts/sem`);

export function ReportComparePage({ from, to }: { from: string; to: string }) {
  const { ctx, run, go } = useApp();
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [data, setData] = useState<SnapshotComparison | null>(null);
  const [measure, setMeasure] = useState<Measure>("model");
  const base = `/report-snapshots/${encodeURIComponent(ctx.projectId)}`;
  useEffect(() => { void run(async () => setSnapshots((await api(base)).snapshots)); }, [base]);
  useEffect(() => {
    let active = true;
    void run(async () => {
      const result = await api<SnapshotComparison>(`${base}/compare?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
      if (active) setData(result);
    });
    return () => { active = false; };
  }, [base, from, to]);

  const pick = (label: string, value: string, change: (id: string) => void, allowed: (s: Snapshot) => boolean) => (
    <select aria-label={label} value={value} onChange={(e) => change(e.target.value)}>
      {snapshots.map((s) => <option key={s.id} value={s.id} disabled={!allowed(s)}>{formatDate(s.cutDate)} · {s.label}</option>)}
    </select>
  );
  const dateOf = (id: string) => snapshots.find((s) => s.id === id)?.cutDate ?? "";
  const total = data?.global[measure];
  const goal = data?.goal ?? null;

  return (
    <>
      <PageHeader title="Comparativo de Cortes">
        <button className="btn" onClick={() => go({ name: "history" })}>Ver historial</button>
      </PageHeader>
      <Card>
        <div className="row wrap">
          {pick("Corte inicial", from, (id) => go({ name: "report-compare", from: id, to }), (s) => s.cutDate < dateOf(to))}
          <span aria-hidden>→</span>
          {pick("Corte final", to, (id) => go({ name: "report-compare", from, to: id }), (s) => s.cutDate > dateOf(from))}
          <div className="tabs push" role="group" aria-label="Medida">
            {MEASURES.map(([code, label]) => <button key={code} aria-pressed={measure === code} onClick={() => setMeasure(code)}>{label}</button>)}
          </div>
        </div>
      </Card>
      {data && total && (
        <>
          <div className="grid-4">
            <Kpi label="Del proyecto" value={`${formatPercent(total.previous)} → ${formatPercent(total.current)}`} note={`${formatPoints(total.change)} en ${data.weeks} semanas`} />
            <Kpi label="Ritmo logrado" value={pace(total.pacePerWeek)} />
            <Kpi label="Ritmo necesario" value={pace(total.requiredPerWeek)} note={goal && `${goal.name}: ${goal.minPercent}% al ${formatDate(goal.date)}`} />
            <Kpi label="Estado" value={total.status ? <Badge tone={STATUS[total.status].tone}>{STATUS[total.status].text}</Badge> : "–"} />
          </div>
          <Card title={`${MEASURES.find(([m]) => m === measure)![1]} por disciplina`} extra={
            <div className="row legend">
              <span><i className="dot dot-prev" />{formatDate(data.from.cutDate)}</span>
              <span><i className="dot dot-now" />{formatDate(data.to.cutDate)}</span>
              {goal && <span><i className="goal-key" />Meta {goal.minPercent}%</span>}
            </div>
          }>
            <div className="dumbbells">
              {data.disciplines.map((d) => {
                const t = d[measure];
                const known = t.previous !== null && t.current !== null;
                const tip = `${d.name}: ${formatPercent(t.previous)} → ${formatPercent(t.current)} (${formatPoints(t.change)}, ${pace(t.pacePerWeek)})`;
                return (
                  <div key={d.code} className="dumbbell" tabIndex={0} aria-label={tip} data-tip={tip}>
                    <span>{d.name}</span>
                    <div className="axis">
                      {goal && <i className="goal" style={{ left: `${goal.minPercent}%` }} />}
                      {known && <i className="link-bar" style={{ left: `${Math.min(t.previous!, t.current!)}%`, width: `${Math.abs(t.current! - t.previous!)}%` }} />}
                      {t.previous !== null && <i className="dot dot-prev" style={{ left: `${t.previous}%` }} />}
                      {t.current !== null && <i className="dot dot-now" style={{ left: `${t.current}%` }} />}
                    </div>
                    <b>{formatPercent(t.current)}</b>
                  </div>
                );
              })}
              <div className="dumbbell scale" aria-hidden><span /><div className="axis-labels"><span>0%</span><span>50%</span><span>100%</span></div><b /></div>
            </div>
          </Card>
          <Card title="Detalle D / M y ritmo">
            <div className="table-wrap">
              <table>
                <thead><tr><th>Disciplina</th><th>D</th><th>M</th><th>Brecha D − M</th><th>Ritmo</th><th>Necesario</th><th>Estado</th></tr></thead>
                <tbody>
                  {data.disciplines.map((d) => {
                    const t = d[measure];
                    return (
                      <tr key={d.code}>
                        <td>{d.name}</td>
                        <td className="nowrap">{formatPercent(d.design.previous)} → {formatPercent(d.design.current)}</td>
                        <td className="nowrap">{formatPercent(d.model.previous)} → {formatPercent(d.model.current)}</td>
                        <td className="nowrap">{formatPoints(d.previousGap)} → {formatPoints(d.currentGap)}</td>
                        <td className="nowrap">{pace(t.pacePerWeek)}</td>
                        <td className="nowrap">{pace(t.requiredPerWeek)}</td>
                        <td>{t.status ? <Badge tone={STATUS[t.status].tone}>{STATUS[t.status].text}</Badge> : "–"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="muted">El ritmo y el estado corresponden a la medida elegida arriba.</p>
          </Card>
        </>
      )}
    </>
  );
}
