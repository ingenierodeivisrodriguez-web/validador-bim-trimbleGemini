import { AppError } from "../middleware/errorHandler";
import { TrimbleClient, trimbleRequest } from "./trimbleFiles";

/** [minX, minY, minZ, maxX, maxY, maxZ] */
export type Bounds = number[];

export interface ModelElement {
  /** Id del programa de origen (GUID en IFC), estable entre versiones. Vacío si el modelo no lo trae. */
  elementId: string;
  category: string;
  name: string;
  bounds: Bounds;
  properties: Array<{ group: string; name: string; value: string }>;
}

interface Page<T> {
  items: T[];
  total?: number;
}
interface Point { x: number; y: number; z: number }
interface Entity {
  id?: string;
  type?: string;
  product?: { name?: string; objectType?: string };
  boundingBox?: { min: Point; max: Point };
  psets?: Array<{ idx: number; name?: string; values?: unknown[] }>;
}
interface PsetDefinition {
  idx: number;
  name: string;
  props?: Array<{ name: string }>;
}

const PAGE = 1000;
const PARALLEL = 4;
export const MAX_MODEL_ELEMENTS = 20_000;

/** app21.connect.trimble.com -> model-api21.connect.trimble.com, según GET /regions de Trimble. */
export function modelApiHost(coreHost: string): string {
  const region = /^https:\/\/app(\d*)\./.exec(coreHost)?.[1] || "11";
  return `https://model-api${region}.connect.trimble.com`;
}

async function readAll<T>(
  client: TrimbleClient, path: string, params: string[][], limit: number
): Promise<{ items: T[]; total: number }> {
  const load = async (offset: number) => {
    const query = new URLSearchParams([...params, ["top", String(PAGE)], ["offset", String(offset)]]);
    const page = await trimbleRequest<Page<T>>(client, "GET", `${path}?${query}`);
    if (!page) {
      throw new AppError(409, "MODEL_NOT_READY", "Trimble Connect aún no ha procesado este modelo o versión para el visor 3D.");
    }
    return page;
  };
  const first = await load(0);
  const total = first.total ?? first.items.length;
  const offsets: number[] = [];
  for (let offset = PAGE; offset < Math.min(total, limit); offset += PAGE) offsets.push(offset);
  const items = [...first.items];
  for (let i = 0; i < offsets.length; i += PARALLEL) {
    const pages = await Promise.all(offsets.slice(i, i + PARALLEL).map(load));
    for (const page of pages) items.push(...page.items);
  }
  return { items, total };
}

const asText = (value: unknown) =>
  typeof value === "number" ? String(Math.round(value * 1000) / 1000) : String(value);

/**
 * Elementos con geometría de un modelo (IFC, RVT...) ya procesado por Trimble.
 * `total` es el número de entidades del modelo; si supera MAX_MODEL_ELEMENTS
 * la lista viene incompleta.
 */
export async function readModelElements(
  client: TrimbleClient, fileId: string, options: { versionId?: string; withProperties?: boolean } = {}
): Promise<{ elements: ModelElement[]; total: number }> {
  const models: TrimbleClient = { ...client, host: modelApiHost(client.host) };
  const path = `/models/${encodeURIComponent(fileId)}`;
  const version = options.versionId ? [["versionId", options.versionId]] : [];
  const fields = ["id", "type", "product", "boundingBox", ...(options.withProperties ? ["psets", "psets.name"] : [])];

  const [entities, definitions] = await Promise.all([
    readAll<Entity>(models, `${path}/entities`, [...version, ...fields.map((f) => ["fields", f])], MAX_MODEL_ELEMENTS),
    options.withProperties
      ? readAll<PsetDefinition>(models, `${path}/psetdefs`, version, Infinity)
      : { items: [] as PsetDefinition[] },
  ]);
  const byIdx = new Map(definitions.items.map((d) => [d.idx, d]));

  // Levels, buildings and other containers have no geometry of their own
  const elements = entities.items.flatMap((e): ModelElement[] => {
    if (!e.boundingBox) return [];
    const { min, max } = e.boundingBox;
    return [{
      elementId: e.id ?? "",
      category: e.type ?? "",
      name: e.product?.name || e.product?.objectType || e.type || "Elemento",
      bounds: [min.x, min.y, min.z, max.x, max.y, max.z],
      properties: (e.psets ?? []).flatMap((set) => {
        const definition = byIdx.get(set.idx);
        return (set.values ?? []).flatMap((value, i) => {
          const name = definition?.props?.[i]?.name;
          return name && value !== null && value !== undefined && value !== ""
            ? [{ group: set.name ?? definition.name, name, value: asText(value) }]
            : [];
        });
      }),
    }];
  });
  return { elements, total: entities.total };
}
