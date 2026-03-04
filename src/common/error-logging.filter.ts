import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { Request, Response } from 'express';
import { ErrorLogService } from './error-log.service';

@Catch()
@Injectable()
export class ErrorLoggingFilter implements ExceptionFilter {
  constructor(private readonly errorLogs: ErrorLogService) {}

  catch(exception: JsonValue, host: ArgumentsHost): void {
    if (host.getType() !== 'http') {
      this.logNonHttpError(exception);
      return;
    }

    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();

    const status = this.getStatusCode(exception);
    const responseBody =
      exception instanceof HttpException
        ? this.normalizeHttpExceptionBody(status, exception.getResponse())
        : { statusCode: status, message: 'Internal server error' };

    this.errorLogs.append({
      source: 'http',
      message: this.extractMessage(exception, responseBody),
      name: exception instanceof Error ? exception.name : undefined,
      code: this.extractCode(responseBody),
      statusCode: status,
      method: req.method,
      path: req.originalUrl || req.url || '',
      requestId: this.requestId(req),
      userId: this.userId(req),
      ip: req.ip || req.socket?.remoteAddress || undefined,
      userAgent: this.stringHeader(req.headers['user-agent']),
      stack: exception instanceof Error ? exception.stack : undefined
    });

    if (res.headersSent) {
      return;
    }
    res.status(status).json(responseBody);
  }

  private logNonHttpError(exception: JsonValue): void {
    this.errorLogs.append({
      source: 'process',
      message: this.rawMessage(exception),
      name: exception instanceof Error ? exception.name : undefined,
      stack: exception instanceof Error ? exception.stack : undefined
    });
  }

  private getStatusCode(exception: JsonValue): number {
    if (exception instanceof HttpException) {
      return exception.getStatus();
    }
    return HttpStatus.INTERNAL_SERVER_ERROR;
  }

  private normalizeHttpExceptionBody(status: number, response: string | object): Record<string, JsonValue> {
    if (typeof response === 'string') {
      return { statusCode: status, message: response };
    }
    if (response && typeof response === 'object') {
      return response as Record<string, JsonValue>;
    }
    return { statusCode: status, message: 'Request failed' };
  }

  private extractMessage(exception: JsonValue, responseBody: Record<string, JsonValue>): string {
    const messageFromBody = responseBody.message;
    if (typeof messageFromBody === 'string' && messageFromBody.trim()) {
      return messageFromBody.trim();
    }
    if (Array.isArray(messageFromBody) && messageFromBody.length) {
      const first = messageFromBody[0];
      if (typeof first === 'string' && first.trim()) {
        return first.trim();
      }
    }
    return this.rawMessage(exception);
  }

  private extractCode(responseBody: Record<string, JsonValue>): string | undefined {
    const explicitCode = responseBody.code;
    if (typeof explicitCode === 'string' && explicitCode.trim()) {
      return explicitCode.trim();
    }
    const error = responseBody.error;
    if (typeof error === 'string' && error.trim()) {
      return error.trim();
    }
    return undefined;
  }

  private rawMessage(exception: JsonValue): string {
    if (exception instanceof Error) {
      return exception.message || exception.name || 'Unhandled error';
    }
    if (typeof exception === 'string' && exception.trim()) {
      return exception.trim();
    }
    return 'Unhandled error';
  }

  private requestId(req: Request): string | undefined {
    const value = (req as Request & { requestId?: string }).requestId;
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  private userId(req: Request): string | undefined {
    const user = (req as Request & { user?: { userId?: string; sub?: string } }).user;
    if (user?.userId && typeof user.userId === 'string') {
      return user.userId;
    }
    if (user?.sub && typeof user.sub === 'string') {
      return user.sub;
    }
    return undefined;
  }

  private stringHeader(value: string | string[] | undefined): string | undefined {
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
    if (Array.isArray(value) && value.length && typeof value[0] === 'string' && value[0].trim()) {
      return value[0].trim();
    }
    return undefined;
  }
}
