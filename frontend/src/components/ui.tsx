import { ReactNode, useEffect, useId, useRef } from "react";
import { useApp } from "../appContext";

export type Tone = "ok" | "warn" | "bad" | "info" | "neutral" | "strong";

export const Badge = ({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) => (
  <span className={`badge badge-${tone}`}>{children}</span>
);

export function PageHeader({ title, badge, children, back = true }: {
  title: string; badge?: ReactNode; children?: ReactNode; back?: boolean;
}) {
  const { go } = useApp();
  return (
    <header className="page-header">
      {back && <button className="btn" onClick={() => go({ name: "dashboard" })}>← Volver al Tablero</button>}
      <h1>{title}</h1>
      {badge}
      <div className="header-actions">{children}</div>
    </header>
  );
}

export function Card({ title, extra, children, className = "" }: {
  title?: ReactNode; extra?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || extra) && <div className="card-title"><h2>{title}</h2>{extra}</div>}
      {children}
    </section>
  );
}

export const Kpi = ({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) => (
  <div className="card kpi"><span className="muted">{label}</span><strong>{value}</strong>{note && <span className="muted">{note}</span>}</div>
);

export function Switch({ checked, label, disabled, onChange }: {
  checked: boolean; label: string; disabled?: boolean; onChange: (value: boolean) => void;
}) {
  return (
    <button
      type="button" role="switch" aria-checked={checked} aria-label={label} title={label}
      className="switch" disabled={disabled} onClick={() => onChange(!checked)}
    />
  );
}

export const Field = ({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) => (
  <label className="field"><span>{label}</span>{children}{hint && <small className="muted">{hint}</small>}</label>
);

export const Check = ({ label, checked, onChange, disabled }: {
  label: ReactNode; checked: boolean; onChange: (value: boolean) => void; disabled?: boolean;
}) => (
  <label className="check">
    <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    {label}
  </label>
);

/** Muestra dentro el error de la acción, porque el aviso general queda tapado. */
export function Modal({ title, onClose, footer, children, wide }: {
  title: string; onClose: () => void; footer?: ReactNode; children: ReactNode; wide?: boolean;
}) {
  const { error } = useApp();
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previous?.focus?.();
    };
  }, []);
  return (
    <div className="modal-back">
      <div ref={box} className={`modal ${wide ? "modal-wide" : ""}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="modal-head">
          <h2 id={titleId}>{title}</h2>
          <button className="btn btn-sm" aria-label="Cerrar" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body">
          {error && <div className="error-banner" role="alert">{error}</div>}
          {children}
        </div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/** window.confirm no funciona dentro del iframe de Trimble Connect. */
export function Confirm({ title, children, action, onConfirm, onClose }: {
  title: string; children: ReactNode; action: string; onConfirm: () => void; onClose: () => void;
}) {
  const { busy } = useApp();
  return (
    <Modal
      title={title} onClose={onClose}
      footer={<>
        <button className="btn push" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" disabled={busy} onClick={onConfirm}>{action}</button>
      </>}
    >
      <div>{children}</div>
    </Modal>
  );
}

export const ProgressBar = ({ value, tone }: { value: number | null; tone: string }) => (
  <div className="bar-track"><div className={`bar-fill fill-${tone}`} style={{ width: `${value ?? 0}%` }} /></div>
);
