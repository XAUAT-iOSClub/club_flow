export type ErrorCode =
  | 'CF-4001'
  | 'CF-4010'
  | 'CF-4030'
  | 'CF-4090'
  | 'CF-4101'
  | 'CF-4102'
  | 'CF-4103'
  | 'CF-4104'
  | 'CF-4105'
  | 'CF-4106'
  | 'CF-4290'
  | 'CF-5000'
  | 'CF-5030'
  | 'CF-5042';

export class AppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export function unauthorized(message = '未登录或 token 无效'): AppError {
  return new AppError(401, 'CF-4010', message);
}

export function forbidden(message = '权限不足'): AppError {
  return new AppError(403, 'CF-4030', message);
}

export function badRequest(message: string, details?: Record<string, unknown>): AppError {
  return new AppError(400, 'CF-4001', message, details);
}

export function notFound(message = '资源不存在', details?: Record<string, unknown>): AppError {
  return new AppError(404, 'CF-4104', message, details);
}

export function conflict(code: ErrorCode, message: string, details?: Record<string, unknown>): AppError {
  return new AppError(409, code, message, details);
}

export function unprocessable(code: ErrorCode, message: string, details?: Record<string, unknown>): AppError {
  return new AppError(422, code, message, details);
}

export function payloadTooLarge(message = '请求体过大'): AppError {
  return new AppError(413, 'CF-4101', message);
}

export function unavailable(message = '依赖不可用'): AppError {
  return new AppError(503, 'CF-5030', message);
}

export interface ErrorResponseBody {
  error: {
    code: string;
    message: string;
    requestId: string;
    details?: Record<string, unknown>;
  };
}

export function toErrorBody(error: AppError, requestId: string): ErrorResponseBody {
  return {
    error: {
      code: error.code,
      message: error.message,
      requestId,
      ...(error.details ? { details: error.details } : {}),
    },
  };
}
