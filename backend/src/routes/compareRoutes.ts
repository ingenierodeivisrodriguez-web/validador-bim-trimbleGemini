import { Router } from "express";
import { env } from "../config/env";
import { demoChanges } from "../demo/demoData";
import { accessGuard, coordinatorGuard } from "../middleware/access";
import { AppError, asyncHandler } from "../middleware/errorHandler";
import { licenseGuard } from "../middleware/licenseGuard";
import { getChangesFromDb, getDisciplinesFromDb, saveChangesInDb, writeAuditLog } from "../services/db";
import { masterClient, requireUserFiles } from "../services/projectFiles";
import { isModelFile, listVersions } from "../services/trimbleFiles";
import { MAX_MODEL_ELEMENTS, ModelElement, readModelElements } from "../services/trimbleModels";
import { compareModelVersions } from "../services/versionCompare";
import { ModelChangeItem } from "../types/validator";

export const compareRouter = Router();

const MAX_CHANGES = 2000;
const invalid = (message: string) => new AppError(400, "VALIDATION_ERROR", message);

/** Los cambios vienen del más reciente al más antiguo: el primero dice qué versiones se compararon. */
const view = (changes: ModelChangeItem[]) => ({
  fromVersion: changes[0]?.fromVersion ?? "Rev. Anterior",
  toVersion: changes[0]?.toVersion ?? "Rev. Actual",
  changes,
});

compareRouter.get("/compare-versions/:projectId", licenseGuard, accessGuard, asyncHandler(async (req, res) => {
  return res.json(view(env.demoMode ? demoChanges : await getChangesFromDb(req.params.projectId)));
}));

/** Compara dos versiones de un modelo; sin indicarlas, las dos últimas. */
compareRouter.post("/compare-versions/:projectId", licenseGuard, coordinatorGuard, asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const { modelId, fromVersionId, toVersionId, discipline } = req.body ?? {};
  if (typeof modelId !== "string" || !modelId || modelId.length > 100) throw invalid("Debes elegir el modelo 3D.");
  if (env.demoMode) return res.json({ ...view(demoChanges), warnings: [] });

  if (discipline !== undefined && !(await getDisciplinesFromDb(projectId)).some((d) => d.code === discipline)) {
    throw invalid("La disciplina no está activa en el proyecto.");
  }
  const [model] = await requireUserFiles(req, projectId, [modelId], isModelFile, "un modelo 3D");
  const client = await masterClient(req, projectId);
  const versions = await listVersions(client, modelId);
  if (versions.length < 2) {
    throw new AppError(409, "NO_PREVIOUS_VERSION", `${model.name} solo tiene una versión: no hay con qué compararla.`);
  }
  const pick = (id: unknown, fallback: number) =>
    id === undefined ? versions[fallback] : versions.find((v) => v.versionId === id);
  const from = pick(fromVersionId, versions.length - 2);
  const to = pick(toVersionId, versions.length - 1);
  if (!from || !to || from.revision >= to.revision) {
    throw invalid("Elige dos versiones del modelo, primero la más antigua.");
  }

  const [before, after] = await Promise.all(
    [from, to].map((v) => readModelElements(client, modelId, { versionId: v.versionId, withProperties: true }))
  );
  // A partial list would report as deleted everything that was not read
  if (Math.max(before.total, after.total) > MAX_MODEL_ELEMENTS) {
    throw new AppError(413, "MODEL_TOO_LARGE", `El modelo supera los ${MAX_MODEL_ELEMENTS} elementos que admite el comparador.`);
  }
  const identified = (elements: ModelElement[]) => elements.filter((e) => e.elementId).length;
  if (identified(before.elements) === 0 || identified(after.elements) === 0) {
    throw new AppError(409, "MODEL_WITHOUT_IDS", "El modelo no trae identificadores estables para comparar sus elementos.");
  }

  const detected = compareModelVersions(before.elements, after.elements);
  const warnings: string[] = [];
  if (detected.length > MAX_CHANGES) {
    warnings.push(`Se guardaron ${MAX_CHANGES} de ${detected.length} cambios. Si son casi todos, el modelo se exportó con identificadores nuevos.`);
  }
  const unidentified = after.elements.length - identified(after.elements);
  if (unidentified > 0) warnings.push(`${unidentified} elementos sin identificador no se pudieron comparar.`);

  const label = (revision: number) => `Rev. ${String(revision).padStart(2, "0")}`;
  await saveChangesInDb(projectId, {
    modelFileId: modelId, modelName: model.name, discipline: discipline ?? null,
    fromVersion: label(from.revision), toVersion: label(to.revision),
  }, detected.slice(0, MAX_CHANGES));
  await writeAuditLog(projectId, req.userEmail, "COMPARAR_VERSIONES", {
    modelId, from: from.versionId, to: to.versionId, changes: detected.length,
  });
  const saved = (await getChangesFromDb(projectId)).filter(
    (c) => c.modelName === model.name && c.fromVersion === label(from.revision) && c.toVersion === label(to.revision)
  );
  return res.json({ fromVersion: label(from.revision), toVersion: label(to.revision), changes: saved, warnings });
}));
