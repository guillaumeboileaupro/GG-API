import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';

function extractMessage(error: unknown): string {
  if (!error || typeof error !== 'object') return '';
  const asAny = error as any;
  if (typeof asAny.message === 'string') return asAny.message;
  if (asAny.response) {
    const response = asAny.response;
    if (typeof response === 'string') return response;
    if (typeof response?.message === 'string') return response.message;
    if (Array.isArray(response?.message)) return response.message.join(' ');
  }
  if (typeof asAny?.response?.data?.error === 'string') return asAny.response.data.error;
  if (typeof asAny?.error === 'string') return asAny.error;
  return '';
}

export function rethrowGoogleAuthError(error: unknown): never {
  const message = extractMessage(error).toLowerCase();
  const asAny = error as any;
  const code = asAny?.code ?? asAny?.response?.status ?? asAny?.status;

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
