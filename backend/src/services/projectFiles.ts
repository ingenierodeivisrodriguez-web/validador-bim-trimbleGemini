import { Request } from "express";
import { AppError } from "../middleware/errorHandler";
import { findHostWithToken, findProjectHost } from "../middleware/identity";
import { getFile, TrimbleClient, TrimbleFile } from "./trimbleFiles";
import { getMasterTechnicalAccessToken } from "./trimbleAuth";

const masterForbidden = () =>
  new AppError(
    409, "MASTER_NO_ACCESS",
    "La Cuenta Técnica Maestra no tiene acceso a este proyecto o a sus carpetas. Invítala al proyecto en Trimble Connect."
  );

/** Para tareas automáticas, donde no hay un usuario conectado. */
export async function masterClientWithoutUser(projectId: string): Promise<TrimbleClient> {
  const token = await getMasterTechnicalAccessToken();
  return { host: await findHostWithToken(token, projectId), token, forbidden: masterForbidden };
}

export async function masterClient(req: Request, projectId: string): Promise<TrimbleClient> {
  const [host, token] = await Promise.all([findProjectHost(req, projectId), getMasterTechnicalAccessToken()]);
  return { host, token, forbidden: masterForbidden };
}

/**
 * Archivos elegidos a mano. La cuenta maestra ve más proyectos que el usuario,
 * así que primero se comprueba, con el token del propio usuario, que puede
 * abrirlos y que son de este proyecto.
 */
export async function requireUserFiles(
  req: Request, projectId: string, fileIds: string[], accepts: (name: string) => boolean, expected: string
): Promise<TrimbleFile[]> {
  const client: TrimbleClient = { host: await findProjectHost(req, projectId), token: req.trimbleToken! };
  return Promise.all(
    fileIds.map(async (id) => {
      const file = await getFile(client, id);
      if (!file || (file.projectId && file.projectId !== projectId)) {
        throw new AppError(404, "FILE_NOT_FOUND", "Un archivo elegido no existe en este proyecto.", { fileId: id });
      }
      if (!accepts(file.name)) {
        throw new AppError(400, "VALIDATION_ERROR", `${file.name} no es ${expected}.`, { fileId: id });
      }
      return file;
    })
  );
}
