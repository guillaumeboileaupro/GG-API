import { ArgumentsHost, HttpStatus } from '@nestjs/common';
import { MulterError } from 'multer';
import { MulterExceptionFilter } from './multer-exception.filter';

describe('MulterExceptionFilter', () => {
  const buildHost = (
    response: { status: jest.Mock; json: jest.Mock },
    request: { method?: string; url?: string; originalUrl?: string; requestId?: string } = {}
  ): ArgumentsHost =>
    ({
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => request
      })
    }) as unknown as ArgumentsHost;

  it('returns 413 for size limit errors', () => {
    const filter = new MulterExceptionFilter();
    const response = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn()
    };

    filter.catch(new MulterError('LIMIT_FILE_SIZE'), buildHost(response));

    expect(response.status).toHaveBeenCalledWith(HttpStatus.PAYLOAD_TOO_LARGE);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: HttpStatus.PAYLOAD_TOO_LARGE,
        error: 'Payload Too Large'
      })
    );
  });

  it('returns 400 for generic multer errors', () => {
    const filter = new MulterExceptionFilter();
    const response = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn()
    };

    filter.catch(new MulterError('LIMIT_UNEXPECTED_FILE', 'files'), buildHost(response));

    expect(response.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: HttpStatus.BAD_REQUEST,
        error: 'Bad Request'
      })
    );
  });

  it('appends structured error logs and falls back to request.url when originalUrl is missing', () => {
    const errorLogs = { append: jest.fn() };
    const filter = new MulterExceptionFilter(errorLogs as any);
    const response = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn()
    };
    const request = {
      method: 'POST',
      url: '/upload/files',
      requestId: 'req-1'
    };
    const exception = new MulterError('LIMIT_UNEXPECTED_FILE', 'files');

    filter.catch(exception, buildHost(response, request));

    expect(errorLogs.append).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'http',
        name: 'MulterError',
        code: 'LIMIT_UNEXPECTED_FILE',
        statusCode: HttpStatus.BAD_REQUEST,
        method: 'POST',
        path: '/upload/files',
        requestId: 'req-1',
        stack: exception.stack
      })
    );
  });

  it('uses default messages and an empty path when request metadata is missing', () => {
    const errorLogs = { append: jest.fn() };
    const filter = new MulterExceptionFilter(errorLogs as any);
    const response = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn()
    };
    const exception = new MulterError('LIMIT_UNEXPECTED_FILE', 'files');
    exception.message = '';

    filter.catch(exception, buildHost(response, {}));

    expect(errorLogs.append).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Invalid upload request',
        path: '',
        requestId: undefined
      })
    );
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Invalid upload request'
      })
    );
  });
});
