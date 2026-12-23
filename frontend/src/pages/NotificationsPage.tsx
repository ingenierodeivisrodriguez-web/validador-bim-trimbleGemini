import { useEffect, useState } from "react";
import { useApp } from "../appContext";
import { Badge, Card, Check, Confirm, Field, Modal, PageHeader, Switch } from "../components/ui";
import { api } from "../services/apiClient";
import { formatDate } from "../services/view";
import type { Channel, EventType, NotificationLog, NotificationRule, RuleInput } from "../types";

const CHANNELS: Record<Channel, { name: string; note: string }> = {
  GMAIL: { name: "Gmail", note: "Correo a miembros del proyecto" },
  WEBHOOK: { name: "Webhook", note: "Mensaje a Teams, Slack u otro sistema" },
  TODO: { name: "To-Do", note: "Tarea en Trimble Connect" },
};
const EVENTS: Record<EventType, string> = {
  HITO_PROXIMO: "Hito próximo o vencido", AVANCE_BAJO: "Avance bajo", HALLAZGOS_ABIERTOS: "Hallazgos abiertos",
  CAMBIOS_SIN_REVALIDAR: "Cambios sin revalidar", RESUMEN_AVANCE: "Resumen de avance",
};
const DAYS = ["L", "M", "X", "J", "V", "S", "D"];
const DAY_NAMES = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const EMPTY: RuleInput = {
  name: "", channel: "GMAIL", eventType: "HITO_PROXIMO", conditions: { daysBefore: 5 }, recipients: [], webhookUrl: null, weekdays: [1, 2, 3, 4, 5], isActive: true,
};
interface Data { channels: Record<Channel, boolean>; automatic: boolean; rules: NotificationRule[]; logs: NotificationLog[] }

function RuleModal({ initial, base, onSaved, onClose }: { initial: NotificationRule | null; base: string; onSaved: () => Promise<void>; onClose: () => void }) {
  const { dashboard, run, busy } = useApp();
  const [form, setForm] = useState<RuleInput>(initial ?? EMPTY);
  const [recipients, setRecipients] = useState((initial?.recipients ?? []).join(", "));
  const set = (changes: Partial<RuleInput>) => setForm((f) => ({ ...f, ...changes }));
  const condition = (changes: RuleInput["conditions"]) => set({ conditions: { ...form.conditions, ...changes } });
  const byDiscipline = form.eventType === "AVANCE_BAJO" || form.eventType === "HALLAZGOS_ABIERTOS";
  const chosen = form.conditions.disciplines ?? [];

  const save = async () => {
    const { name, channel, eventType, conditions: c, weekdays, isActive } = form;
    const conditions = {
      ...(eventType === "HITO_PROXIMO" ? { daysBefore: c.daysBefore } : {}),
      ...(eventType === "AVANCE_BAJO" && c.minPercent ? { minPercent: c.minPercent } : {}),
      ...(byDiscipline && chosen.length ? { disciplines: chosen } : {}),
      ...(c.repeat ? { repeat: true } : {}),
    };
    const body = {
      name, channel, eventType, conditions, weekdays, isActive,
      recipients: channel === "WEBHOOK" ? [] : recipients.split(/[\s,;]+/).filter(Boolean),
      webhookUrl: channel === "WEBHOOK" ? form.webhookUrl : null,
    };
    const ok = await run(async () => {
      await api(`${base}/rules${initial ? `/${initial.id}` : ""}`, initial ? "PATCH" : "POST", body);
      await onSaved();
    });
    if (ok) onClose();
  };
  return (
    <Modal title={initial ? "Editar regla" : "Nueva regla de alerta"} onClose={onClose} footer={<>
      <button className="btn push" onClick={onClose}>Cancelar</button>
      <button className="btn btn-primary" disabled={busy || !form.name.trim() || form.weekdays.length === 0} onClick={save}>Guardar regla</button>
    </>}>
      <Field label="Nombre"><input value={form.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} /></Field>
      <div className="grid-2">
        <Field label="Qué avisa">
          <select value={form.eventType} onChange={(e) => set({ eventType: e.target.value as EventType, conditions: { ...form.conditions, daysBefore: form.conditions.daysBefore ?? 5 } })}>
            {Object.entries(EVENTS).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </Field>
        <Field label="Canal">
          <select value={form.channel} onChange={(e) => set({ channel: e.target.value as Channel })}>
            {Object.entries(CHANNELS).map(([code, c]) => <option key={code} value={code}>{c.name}</option>)}
          </select>
        </Field>
        {form.eventType === "HITO_PROXIMO" && <Field label="Días antes del hito"><input type="number" min={0} max={90} value={form.conditions.daysBefore ?? 5} onChange={(e) => condition({ daysBefore: Number(e.target.value) })} /></Field>}
        {form.eventType === "AVANCE_BAJO" && <Field label="Avisar por debajo de (%)" hint="Vacío: el mínimo del hito en curso">
          <input type="number" min={1} max={100} value={form.conditions.minPercent ?? ""} onChange={(e) => condition({ minPercent: e.target.value ? Number(e.target.value) : undefined })} /></Field>}
      </div>
      {form.channel === "WEBHOOK"
        ? <Field label="Dirección del webhook (https)"><input type="url" value={form.webhookUrl ?? ""} onChange={(e) => set({ webhookUrl: e.target.value })} /></Field>
        : <Field label="Destinatarios" hint="Correos separados por comas. Deben ser miembros del proyecto en Trimble."><textarea rows={2} value={recipients} onChange={(e) => setRecipients(e.target.value)} /></Field>}
      {byDiscipline && (
        <fieldset><legend>Disciplinas (sin marcar: todas)</legend><div className="grid-2 tight">
          {dashboard?.disciplines.map((d) => <Check key={d.code} label={d.name} checked={chosen.includes(d.code)}
            onChange={(on) => condition({ disciplines: on ? [...chosen, d.code] : chosen.filter((c) => c !== d.code) })} />)}
        </div></fieldset>
      )}
      <fieldset><legend>Días de envío</legend><div className="chips">
        {DAYS.map((d, i) => <button key={i} type="button" className="chip" aria-label={DAY_NAMES[i]} aria-pressed={form.weekdays.includes(i + 1)}
          onClick={() => set({ weekdays: form.weekdays.includes(i + 1) ? form.weekdays.filter((x) => x !== i + 1) : [...form.weekdays, i + 1].sort() })}>{d}</button>)}
      </div></fieldset>
      {form.eventType !== "RESUMEN_AVANCE" && <Check label="Repetir cada día programado aunque nada haya cambiado" checked={form.conditions.repeat ?? false} onChange={(repeat) => condition({ repeat })} />}
    </Modal>
  );
}

export function NotificationsPage() {
  const { ctx, demo, run, busy, notify } = useApp();
  const [data, setData] = useState<Data | null>(null);
  const [editing, setEditing] = useState<NotificationRule | "new" | null>(null);
  const [deleting, setDeleting] = useState<NotificationRule | null>(null);
  const base = `/notifications/${encodeURIComponent(ctx.projectId)}`;
  const load = async () => setData(await api<Data>(base));
  useEffect(() => { void run(load); }, [base]);

  const test = (rule: NotificationRule) => run(async () => {
    const res = await api(`${base}/rules/${rule.id}/test`, "POST");
    await load();
    notify(!res.ok ? `La prueba falló: ${res.error ?? "sin detalle"}` : res.simulated ? "Prueba simulada: en modo demostración no se envía nada." : "Prueba enviada.");
  });
  const remove = async (rule: NotificationRule) => {
    await run(async () => { await api(`${base}/rules/${rule.id}`, "DELETE"); await load(); });
    setDeleting(null);
  };

  return (
    <>
      <PageHeader title="Alertas y Notificaciones"><button className="btn btn-primary" onClick={() => setEditing("new")}>+ Nueva regla</button></PageHeader>
      {data && <>
        <div className="grid-3">
          {(Object.keys(CHANNELS) as Channel[]).map((c) => (
            <Card key={c} title={CHANNELS[c].name} extra={<Badge tone={data.channels[c] ? "ok" : "warn"}>{data.channels[c] ? "Disponible" : "Sin configurar"}</Badge>}>
              <span className="muted">{CHANNELS[c].note} · {data.rules.filter((r) => r.channel === c && r.isActive).length} reglas activas</span>
            </Card>
          ))}
        </div>
        <div className="info-banner">
          {demo ? "Modo demostración: ninguna alerta se envía de verdad."
            : data.automatic ? "Las alertas se revisan una vez al día, entre las 7:00 y las 7:59 a. m. (hora de Colombia)."
            : "El envío automático no está activo: falta configurar CRON_SECRET en el servidor. Puedes enviar pruebas."}
        </div>
        <Card title={`Reglas programadas (${data.rules.length})`}>
          <div className="list">
            {data.rules.length === 0 && <p className="muted">Todavía no hay reglas.</p>}
            {data.rules.map((r) => (
              <div key={r.id} className="list-row">
                <Switch label={`Regla ${r.name} activa`} checked={r.isActive} disabled={busy}
                  onChange={(isActive) => run(async () => { await api(`${base}/rules/${r.id}`, "PATCH", { isActive }); await load(); })} />
                <div className="grow">
                  <h3>{r.name} <Badge tone="info">{CHANNELS[r.channel].name}</Badge></h3>
                  <p className="muted">
                    {EVENTS[r.eventType]}{r.conditions.daysBefore !== undefined ? ` · ${r.conditions.daysBefore} días antes` : ""}{r.conditions.minPercent ? ` · menos de ${r.conditions.minPercent}%` : ""}
                    {" · "}{r.weekdays.length === 7 ? "Todos los días" : r.weekdays.map((d) => DAYS[d - 1]).join(" ")}
                    {r.recipients.length > 0 && ` · ${r.recipients.join(", ")}`}
                  </p>
                </div>
                <div className="row">
                  <button className="btn btn-sm" disabled={busy} onClick={() => test(r)}>Enviar prueba</button>
                  <button className="btn btn-sm" onClick={() => setEditing(r)}>Editar</button>
                  <button className="btn btn-sm btn-danger" onClick={() => setDeleting(r)}>Borrar</button>
                </div>
              </div>
            ))}
          </div>
        </Card>
        <Card title="Últimos envíos">
          {data.logs.length === 0 ? <p className="muted">Todavía no hay envíos.</p> : (
            <div className="table-wrap scroll"><table>
              <thead><tr><th>Fecha</th><th>Canal</th><th>Destino</th><th>Asunto</th><th>Resultado</th></tr></thead>
              <tbody>{data.logs.map((l) => (
                <tr key={l.id}><td className="nowrap">{formatDate(l.createdAt)}</td><td>{CHANNELS[l.channel].name}</td><td className="path">{l.recipient ?? "–"}</td><td>{l.subject ?? "–"}</td>
                  <td><Badge tone={l.status === "ENVIADO" ? "ok" : "bad"}>{l.status === "ENVIADO" ? "Enviado" : "Error"}</Badge>{l.errorMessage && <small className="muted"> {l.errorMessage}</small>}</td></tr>
              ))}</tbody>
            </table></div>
          )}
        </Card>
      </>}
      {editing && <RuleModal initial={editing === "new" ? null : editing} base={base} onSaved={load} onClose={() => setEditing(null)} />}
      {deleting && <Confirm title="Borrar regla" action="Borrar regla" onClose={() => setDeleting(null)} onConfirm={() => remove(deleting)}>
        Se borra "{deleting.name}" y no se puede deshacer. Si solo quieres detenerla por un tiempo, apaga su interruptor.
      </Confirm>}
    </>
  );
}
