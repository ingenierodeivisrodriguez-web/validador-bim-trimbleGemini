import { useApp } from "../appContext";

export function ReportTabs({ current }: { current: "report" | "history" }) {
  const { go } = useApp();
  return (
    <div className="tabs" role="group" aria-label="Informes">
      <button aria-pressed={current === "report"} onClick={() => go({ name: "report" })}>Vista Previa Actual</button>
      <button aria-pressed={current === "history"} onClick={() => go({ name: "history" })}>Historial Guardado</button>
    </div>
  );
}
