import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';

type UnknownRecord = Record<string, JsonValue>;

const toRecord = (value: JsonValue): UnknownRecord =>
  value && typeof value === 'object' ? (value as UnknownRecord) : {};

function extractMessage(error: JsonValue): string {
  const source = toRecord(error);
  const directMessage = source['message'];
  if (typeof directMessage === 'string') return directMessage;
  const response = source['response'];
  if (response) {
    if (typeof response === 'string') return response;
    const responseRecord = toRecord(response);
    const responseMessage = responseRecord['message'];
    if (typeof responseMessage === 'string') return responseMessage;
    if (Array.isArray(responseMessage)) return responseMessage.join(' ');
    const responseData = toRecord(responseRecord['data']);
    const responseDataError = responseData['error'];
    if (typeof responseDataError === 'string') return responseDataError;
  }
  const sourceError = source['error'];
  if (typeof sourceError === 'string') return sourceError;
  return '';
}

export function rethrowGoogleAuthError(error: JsonValue): never {
  const message = extractMessage(error).toLowerCase();
  const source = toRecord(error);
  const response = toRecord(source['response']);
  const code = source['code'] ?? response['status'] ?? source['status'];

  if (message.includes('google_not_configured') || message.includes('not configured')) {
    throw new ServiceUnavailableException({ error: 'google_not_configured' });
  }

  if (message.includes('not connected')) {
    throw new UnauthorizedException({ error: 'google_not_connected' });
  }

  if (
    code === 401 ||
    code === 403 ||
    message.includes('invalid_grant') ||
    message.includes('expired') ||
    message.includes('token') ||
    message.includes('scope missing') ||
    message.includes('reconnect google')
  ) {
    throw new UnauthorizedException({ error: 'google_reconnect_required' });
  }

  throw error;
}
