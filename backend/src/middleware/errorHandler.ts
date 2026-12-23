import { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from "express";

/** Error with a message that is safe to show to the user. */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = "AppError";
  }
}

/** Express 4 does not catch rejected promises, so async routes go through here. */
export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new AppError(404, "NOT_FOUND", "Ruta no encontrada."));
};

function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  const known = (err ?? {}) as { type?: string; code?: string };
  if (known.type === "entity.parse.failed") {
    return new AppError(400, "INVALID_JSON", "El cuerpo de la petición no es JSON válido.");
  }
  if (known.type === "entity.too.large") {
    return new AppError(413, "PAYLOAD_TOO_LARGE", "Los archivos enviados superan el tamaño permitido.");
  }
  // PostgreSQL: text that is not a valid UUID or number
  if (known.code === "22P02") {
    return new AppError(400, "VALIDATION_ERROR", "Identificador inválido.");
  }
  return new AppError(500, "INTERNAL_ERROR", "Error interno del servidor.");
}

export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);
  const appError = toAppError(err);
  if (appError.status >= 500) {
    // The real cause stays in the server log; the client only gets the safe message.
    console.error(
      `[${appError.code}] ${req.method} ${req.path}:`,
      err instanceof Error ? err.stack : "error desconocido"
    );
  }
  res.status(appError.status).json({
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.details !== undefined ? { details: appError.details } : {}),
    },
  });
};
