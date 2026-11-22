import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Response } from 'express';
import { BizError } from './errors';

/**
 * 统一错误出口。
 * 约定 body：{ code, message, detail? }；HTTP 状态码见 errors.ts 的映射表。
 * 校验失败（class-validator）统一折成 VALIDATION_FAILED + 400，便于用例断言。
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exception');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest();

    if (exception instanceof BizError) {
      return res.status(exception.status).json({
        code: exception.code,
        message: exception.message,
        ...(exception.detail ? { detail: exception.detail } : {}),
        path: req.url,
        timestamp: new Date().toISOString(),
      });
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload: any = exception.getResponse();
      const message = typeof payload === 'string' ? payload : payload?.message;
      const isValidation = status === HttpStatus.BAD_REQUEST && Array.isArray(message);
      return res.status(status).json({
        code: isValidation ? 'VALIDATION_FAILED' : mapStatus(status),
        message: Array.isArray(message) ? message.join('；') : message || exception.message,
        path: req.url,
        timestamp: new Date().toISOString(),
      });
    }

    const err = exception as Error;
    this.logger.error(`${req.method} ${req.url} → ${err?.message}`, err?.stack);
    return res.status(500).json({
      code: 'INTERNAL_ERROR',
      message: '服务器内部错误', // 不回传堆栈与 SQL 片段（N-03）
      path: req.url,
      timestamp: new Date().toISOString(),
    });
  }
}

function mapStatus(status: number): string {
  if (status === 401) return 'UNAUTHORIZED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) return 'CONFLICT';
  if (status >= 500) return 'INTERNAL_ERROR';
  return 'BAD_REQUEST';
}
