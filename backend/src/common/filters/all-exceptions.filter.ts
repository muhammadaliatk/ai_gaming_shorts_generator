import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import { MulterError } from 'multer';

interface ErrorBody {
  statusCode: number;
  code: string;
  message: string;
  details?: unknown;
  path: string;
  timestamp: string;
}

/**
 * Centralized error handler. Every error leaves the API in the same shape:
 * { statusCode, code, message, details?, path, timestamp }.
 * Internal error messages are never leaked for 5xx responses.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();

    const body = this.toBody(exception, req.originalUrl ?? req.url);
    if (body.statusCode >= 500) {
      this.logger.error(
        `${req.method} ${req.originalUrl} -> ${body.statusCode} ${body.code}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    } else {
      this.logger.warn(`${req.method} ${req.originalUrl} -> ${body.statusCode} ${body.code}: ${body.message}`);
    }
    if (res.headersSent) return;
    res.status(body.statusCode).json(body);
  }

  private toBody(exception: unknown, path: string): ErrorBody {
    const base = { path, timestamp: new Date().toISOString() };

    if (exception instanceof MulterError) {
      const tooLarge = exception.code === 'LIMIT_FILE_SIZE';
      return {
        ...base,
        statusCode: tooLarge ? HttpStatus.PAYLOAD_TOO_LARGE : HttpStatus.BAD_REQUEST,
        code: tooLarge ? 'FILE_TOO_LARGE' : `UPLOAD_${exception.code}`,
        message: tooLarge ? 'Uploaded file exceeds the maximum allowed size' : exception.message,
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const response = exception.getResponse();
      if (typeof response === 'object' && response !== null) {
        const r = response as Record<string, unknown>;
        // class-validator errors arrive as { message: string[] }
        const rawMessage = r.message;
        const message = Array.isArray(rawMessage)
          ? 'Request validation failed'
          : String(rawMessage ?? exception.message);
        return {
          ...base,
          statusCode: status,
          code: typeof r.code === 'string' ? r.code : this.defaultCode(status),
          message,
          details: Array.isArray(rawMessage) ? { errors: rawMessage } : r.details,
        };
      }
      return { ...base, statusCode: status, code: this.defaultCode(status), message: String(response) };
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2025') {
        return { ...base, statusCode: 404, code: 'NOT_FOUND', message: 'Resource not found' };
      }
      if (exception.code === 'P2002') {
        return { ...base, statusCode: 409, code: 'CONFLICT', message: 'Resource already exists' };
      }
    }
    if (exception instanceof Prisma.PrismaClientInitializationError) {
      return { ...base, statusCode: 503, code: 'DATABASE_UNAVAILABLE', message: 'Database is unavailable' };
    }

    return {
      ...base,
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred',
    };
  }

  private defaultCode(status: number): string {
    switch (status) {
      case 400:
        return 'BAD_REQUEST';
      case 401:
        return 'UNAUTHORIZED';
      case 403:
        return 'FORBIDDEN';
      case 404:
        return 'NOT_FOUND';
      case 409:
        return 'CONFLICT';
      case 413:
        return 'FILE_TOO_LARGE';
      case 415:
        return 'UNSUPPORTED_MEDIA_TYPE';
      case 422:
        return 'UNPROCESSABLE';
      case 429:
        return 'RATE_LIMITED';
      case 503:
        return 'SERVICE_UNAVAILABLE';
      default:
        return status >= 500 ? 'INTERNAL_ERROR' : 'ERROR';
    }
  }
}
