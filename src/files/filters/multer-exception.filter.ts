import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus } from '@nestjs/common';
import { Request, Response } from 'express';
import { MulterError } from 'multer';
import { appConfig } from '../../common/config';
import { ErrorLogService } from '../../common/error-log.service';

@Catch(MulterError)
export class MulterExceptionFilter implements ExceptionFilter {
  constructor(private readonly errorLogs?: ErrorLogService) {}

  catch(exception: MulterError, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const request = http.getRequest<Request>();
    const status =
      exception.code === 'LIMIT_FILE_SIZE' ? HttpStatus.PAYLOAD_TOO_LARGE : HttpStatus.BAD_REQUEST;

    this.errorLogs?.append({
      source: 'http',
      message: exception.message || 'Invalid upload request',
      name: 'MulterError',
      code: exception.code,
      statusCode: status,
      method: request?.method,
      path: request?.originalUrl || request?.url || '',
      requestId: (request as Request & { requestId?: string } | undefined)?.requestId,
      stack: exception.stack
    });

    if (exception.code === 'LIMIT_FILE_SIZE') {
      response.status(HttpStatus.PAYLOAD_TOO_LARGE).json({
        statusCode: HttpStatus.PAYLOAD_TOO_LARGE,
        message: `File exceeds max upload size (${appConfig.filesMaxUploadBytes} bytes)`,
        error: 'Payload Too Large'
      });
      return;
    }

    response.status(HttpStatus.BAD_REQUEST).json({
      statusCode: HttpStatus.BAD_REQUEST,
      message: exception.message || 'Invalid upload request',
      error: 'Bad Request'
    });
  }
}
