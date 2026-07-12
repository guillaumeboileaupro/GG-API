import { ArgumentsHost, BadRequestException, HttpStatus } from '@nestjs/common';
import { ErrorLoggingFilter } from './error-logging.filter';

describe('ErrorLoggingFilter', () => {
  const buildHttpHost = (
    response: { status: jest.Mock; json: jest.Mock; headersSent?: boolean },
    request: {
      method?: string;
      url?: string;
      originalUrl?: string;
      requestId?: string;
      ip?: string;
      socket?: { remoteAddress?: string };
      headers?: Record<string, string>;
      user?: { userId?: string; sub?: string };
    } = {}
  ): ArgumentsHost =>
    ({
      getType: () => 'http',
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => ({
          headers: {},
          socket: {},
          ...request
        })
      })
    }) as unknown as ArgumentsHost;

  const buildProcessHost = (): ArgumentsHost =>
    ({
      getType: () => 'rpc'
    }) as unknown as ArgumentsHost;

  it('logs structured HTTP exceptions with request context and returns the normalized response', () => {
    const errorLogs = { append: jest.fn() };
    const filter = new ErrorLoggingFilter(errorLogs as any);
    const response = {
      headersSent: false,
      status: jest.fn().mockReturnThis(),
      json: jest.fn()
    };
    const request = {
      method: 'POST',
      originalUrl: '/auth/login',
      requestId: 'req-1',
      ip: '127.0.0.1',
      socket: { remoteAddress: '127.0.0.1' },
      headers: { 'user-agent': 'jest' },
      user: { userId: 'user-1' }
    };
    const exception = new BadRequestException({ message: ['invalid payload'], error: 'Bad Request', code: 'bad_input' });

    filter.catch(exception, buildHttpHost(response, request));

    expect(errorLogs.append).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'http',
        message: 'invalid payload',
        name: 'BadRequestException',
        code: 'bad_input',
        statusCode: HttpStatus.BAD_REQUEST,
        method: 'POST',
        path: '/auth/login',
        requestId: 'req-1',
        userId: 'user-1',
        ip: '127.0.0.1',
        userAgent: 'jest',
        stack: exception.stack
      })
    );
    expect(response.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        message: ['invalid payload'],
        code: 'bad_input',
        error: 'Bad Request'
      })
    );
  });

  it('logs non-HTTP errors as process errors', () => {
    const errorLogs = { append: jest.fn() };
    const filter = new ErrorLoggingFilter(errorLogs as any);
    const error = new Error('worker crashed');

    filter.catch(error, buildProcessHost());

    expect(errorLogs.append).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'process',
        message: 'worker crashed',
        name: 'Error',
        stack: error.stack
      })
    );
  });

  it('does not write the response body twice when headers are already sent', () => {
    const errorLogs = { append: jest.fn() };
    const filter = new ErrorLoggingFilter(errorLogs as any);
    const response = {
      headersSent: true,
      status: jest.fn().mockReturnThis(),
      json: jest.fn()
    };
    const exception = new Error('boom');

    filter.catch(exception, buildHttpHost(response, { method: 'GET', url: '/boom' }));

    expect(errorLogs.append).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'http',
        message: 'Internal server error',
        name: 'Error',
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        method: 'GET',
        path: '/boom'
      })
    );
    expect(response.status).not.toHaveBeenCalled();
    expect(response.json).not.toHaveBeenCalled();
  });
});
