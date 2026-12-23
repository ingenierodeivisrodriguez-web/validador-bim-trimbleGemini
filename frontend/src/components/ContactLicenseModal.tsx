import { useEffect, useState } from "react";
import { useApp } from "../appContext";
import { api, ApiError } from "../services/apiClient";
import { formatCop, formatDate, plural } from "../services/view";
import type { LicenseRequest, PlanCode } from "../types";
import { Badge, Field, Modal } from "./ui";
import { PAYMENT_LABELS, REQUEST_LABELS } from "./licenseLabels";

interface Plans {
  months: number;
  wompiAvailable: boolean;
  plans: Array<{ planCode: PlanCode; minProjects: number; maxProjects: number; pricePerProjectInCents: number }>;
}
const CONTACT = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_CONTACT_EMAIL;

export function ContactLicenseModal({ onClose }: { onClose: () => void }) {
  const { ctx, dashboard, demo, run, busy, setError } = useApp();
  const [plans, setPlans] = useState<Plans | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [requests, setRequests] = useState<LicenseRequest[]>([]);
  const [planCode, setPlanCode] = useState<PlanCode>("PROYECTO");
  const [count, setCount] = useState(5);
  const [company, setCompany] = useState("");
  const [projectName, setProjectName] = useState(dashboard?.projectName ?? "");
  const [notes, setNotes] = useState("");
  const [method, setMethod] = useState<"WOMPI" | "MANUAL">("MANUAL");
  const [done, setDone] = useState<{ request: LicenseRequest; checkoutUrl: string | null } | null>(null);

  const loadRequests = async () =>
    setRequests((await api<{ requests: LicenseRequest[] }>(`/licenses/requests?projectId=${encodeURIComponent(ctx.projectId)}`)).requests);
  useEffect(() => {
    setError(null);
    api<Plans>("/licenses/plans")
      .then((p) => { setPlans(p); if (p.wompiAvailable || demo) setMethod("WOMPI"); })
      .catch((err: ApiError) => setUnavailable(err.message));
    loadRequests().catch(() => undefined); // Only informative
  }, []);

  const plan = plans?.plans.find((p) => p.planCode === planCode);
  const projects = planCode === "PROYECTO" ? 1 : count;
  const submit = () => run(async () => {
    setDone(await api("/licenses/requests", "POST", {
      projectId: ctx.projectId, projectName, companyName: company, planCode, requestedProjects: projects, paymentMethod: method,
      ...(notes.trim() ? { notes } : {}),
    }));
    await loadRequests();
  });

  return (
    <Modal title="Contacto y Licencias" onClose={onClose} wide footer={<>
      {CONTACT && <a href={`mailto:${CONTACT}`}>Escribir a {CONTACT}</a>}
      <button className="btn push" onClick={onClose}>Cerrar</button>
      {!done && <button className="btn btn-primary" disabled={busy || !plan || !company.trim() || !projectName.trim()} onClick={submit}>
        {busy ? "Enviando…" : method === "WOMPI" ? "Continuar al pago" : "Enviar solicitud"}
      </button>}
    </>}>
      {done ? (
        <div className="info-banner" role="status">
          <b>Solicitud registrada.</b> Referencia: {done.request.paymentReference}.{" "}
          {done.checkoutUrl
            ? <>El pago se hace en la página de Wompi: <a className="btn btn-primary btn-sm" href={done.checkoutUrl} target="_blank" rel="noreferrer">Pagar {formatCop(done.request.amountInCents)}</a></>
            : done.request.paymentMethod === "WOMPI" ? "En modo demostración no se abre Wompi ni se cobra nada."
            : "Queda por verificar: el acceso se habilita cuando el administrador de la app confirme tu pago."}
        </div>
      ) : unavailable ? <div className="info-banner">{unavailable}</div> : plans && (
        <>
          {demo && <p className="muted">Precios de ejemplo del modo demostración.</p>}
          <div className="grid-2">
            {plans.plans.map((p) => (
              <button key={p.planCode} className="card plan" aria-pressed={planCode === p.planCode}
                onClick={() => { setPlanCode(p.planCode); setCount(Math.max(p.minProjects, count)); }}>
                <b>{p.planCode === "PROYECTO" ? "Plan Proyecto" : "Plan Empresa"}</b>
                <span>{p.planCode === "PROYECTO" ? "1 proyecto" : `${p.minProjects} a ${p.maxProjects} proyectos`} · usuarios ilimitados</span>
                <span className="muted">{formatCop(p.pricePerProjectInCents)} por proyecto · {plans.months} meses</span>
              </button>
            ))}
          </div>
          <div className="grid-2">
            <Field label="Empresa"><input value={company} maxLength={200} onChange={(e) => setCompany(e.target.value)} /></Field>
            <Field label="Proyecto"><input value={projectName} maxLength={200} onChange={(e) => setProjectName(e.target.value)} /></Field>
            {plan && planCode === "EMPRESA" && (
              <Field label="Cantidad de proyectos">
                <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
                  {Array.from({ length: plan.maxProjects - plan.minProjects + 1 }, (_, i) => plan.minProjects + i).map((n) => <option key={n}>{n}</option>)}
                </select>
              </Field>
            )}
            <Field label="Forma de pago">
              <select value={method} onChange={(e) => setMethod(e.target.value as "WOMPI" | "MANUAL")}>
                {(plans.wompiAvailable || demo) && <option value="WOMPI">Wompi (en línea)</option>}
                <option value="MANUAL">Pago manual (transferencia)</option>
              </select>
            </Field>
          </div>
          <Field label="Nota (opcional)" hint={method === "MANUAL" ? "Por ejemplo, el número de comprobante de la transferencia." : undefined}>
            <textarea rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          {plan && <p><b>Total: {formatCop(plan.pricePerProjectInCents * projects)}</b> <span className="muted">por {plural(projects, "proyecto", "proyectos")}, {plans.months} meses</span></p>}
        </>
      )}
      {requests.length > 0 && (
        <>
          <h3>Mis solicitudes de este proyecto</h3>
          <div className="list">
            {requests.map((r) => (
              <div key={r.id} className="list-row">
                <span className="grow">{formatDate(r.createdAt)} · {r.planCode === "EMPRESA" ? "Plan Empresa" : "Plan Proyecto"} · {formatCop(r.amountInCents)}</span>
                <Badge tone={REQUEST_LABELS[r.status].tone}>{REQUEST_LABELS[r.status].text}</Badge>
                <Badge tone={PAYMENT_LABELS[r.paymentStatus].tone}>{PAYMENT_LABELS[r.paymentStatus].text}</Badge>
              </div>
            ))}
          </div>
        </>
      )}
    </Modal>
  );
}
