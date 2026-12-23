import { createContext, useContext } from "react";
import type { TrimbleContextInfo } from "./services/trimbleWorkspace";
import type { ChecklistItem, DashboardData, UserRole } from "./types";
import type { ViewerState } from "./components/useViewer";

export type Screen =
  | { name: "dashboard" | "compare" | "admin" | "report" | "history" | "notifications" | "super-admin" }
  | { name: "ai-audit"; item?: ChecklistItem }
  | { name: "report-compare"; from: string; to: string };

export interface AppState {
  ctx: TrimbleContextInfo;
  demo: boolean;
  dashboard: DashboardData | null;
  role: UserRole;
  viewer: ViewerState;
  /** Hay una acción en curso: los botones que guardan quedan inactivos. */
  busy: boolean;
  error: string | null;
  go: (screen: Screen) => void;
  notify: (message: string) => void;
  setError: (message: string | null) => void;
  reload: () => Promise<void>;
  /** Ejecuta una acción, muestra su error y dice si terminó bien. */
  run: (action: () => Promise<void>) => Promise<boolean>;
  openTodo: (item: ChecklistItem, pdfFileId?: string) => void;
  openLicenses: () => void;
}

export const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const app = useContext(AppContext);
  if (!app) throw new Error("AppContext no disponible");
  return app;
}
