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
});
