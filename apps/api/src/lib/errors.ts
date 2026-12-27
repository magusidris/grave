export interface FieldError {
  path: string;
  message: string;
  summary?: string;
}

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly errors?: FieldError[];
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    options: { errors?: FieldError[]; details?: Record<string, unknown> } = {},
  ) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.errors = options.errors;
    this.details = options.details;
  }
}

export const badRequest = (code: string, message: string, details?: Record<string, unknown>) =>
  new AppError(400, code, message, { details });

export const unauthorized = (message = "Sesi tidak ditemukan. Silakan masuk kembali.") =>
  new AppError(401, "UNAUTHENTICATED", message);

export const forbidden = (message = "Anda tidak memiliki izin untuk tindakan ini.") =>
  new AppError(403, "FORBIDDEN", message);

export const notFound = (message = "Data tidak ditemukan.") =>
  new AppError(404, "NOT_FOUND", message);

export const conflict = (code: string, message: string, details?: Record<string, unknown>) =>
  new AppError(409, code, message, { details });

export const unprocessable = (
  code: string,
  message: string,
  errors?: FieldError[],
  details?: Record<string, unknown>,
) => new AppError(422, code, message, { errors, details });

export function validationError(errors: FieldError[], message = "Periksa kembali isian Anda.") {
  return new AppError(422, "VALIDATION_ERROR", message, { errors });
}

export const tooManyRequests = (message: string, retryAfterSeconds: number) =>
  new AppError(429, "RATE_LIMITED", message, { details: { retryAfterSeconds } });
