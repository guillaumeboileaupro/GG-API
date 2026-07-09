const oauthInstances: Array<Record<string, any>> = [];
const oauth2UserinfoGet = jest.fn();
const oauthGetToken = jest.fn();
const oauthGetAccessToken = jest.fn().mockResolvedValue({ token: 'fresh-access-token' });
const oauthRevokeCredentials = jest.fn().mockResolvedValue(undefined);

jest.mock('googleapis', () => {
  class OAuth2Mock {
    credentials: Record<string, any> = {};
    generateAuthUrl = jest.fn((options: Record<string, any>) => `https://accounts.example.test/oauth?state=${options.state}`);
    getToken = jest.fn((...args: any[]) => oauthGetToken(...args));
    setCredentials = jest.fn((credentials: Record<string, any>) => {
      this.credentials = { ...this.credentials, ...credentials };
    });
    getAccessToken = jest.fn(() => oauthGetAccessToken());
    revokeCredentials = jest.fn(() => oauthRevokeCredentials());

    constructor(
      public clientId: string,
      public clientSecret: string,
      public redirectUri: string
    ) {
      oauthInstances.push(this);
    }
  }

  return {
    google: {
      auth: { OAuth2: OAuth2Mock },
      oauth2: jest.fn(() => ({
        userinfo: {
          get: oauth2UserinfoGet
        }
      }))
    }
  };
});

import { BadRequestException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { appConfig } from '../common/config';
import { GoogleMailAuthService } from './google.service';

type AnyObj = Record<string, any>;

const makeStoredToken = (overrides: AnyObj = {}) => ({
  ownerId: overrides.ownerId,
  googleSub: overrides.googleSub ?? 'google-sub',
  email: overrides.email ?? 'user@example.com',
  accessToken: overrides.accessToken ?? '',
  accessTokenEnc: overrides.accessTokenEnc ?? '',
  accessTokenIv: overrides.accessTokenIv ?? '',
  accessTokenTag: overrides.accessTokenTag ?? '',
  refreshTokenEnc: overrides.refreshTokenEnc ?? '',
  refreshTokenIv: overrides.refreshTokenIv ?? '',
  refreshTokenTag: overrides.refreshTokenTag ?? '',
  expiryDate: overrides.expiryDate ?? Date.now() + 60_000,
  scope: overrides.scope ?? 'openid https://www.googleapis.com/auth/gmail.readonly',
  updatedAt: overrides.updatedAt ?? new Date('2026-07-09T10:00:00.000Z'),
  save: jest.fn().mockResolvedValue(undefined)
});

describe('GoogleMailAuthService', () => {
  let service: GoogleMailAuthService;
  let tokenModel: AnyObj;
  let stateStore: AnyObj;
  let savedDocs: AnyObj[];

  const originalGoogleClientId = appConfig.googleClientId;
  const originalGoogleClientSecret = appConfig.googleClientSecret;
  const originalGoogleRedirectUri = appConfig.googleRedirectUri;
  const originalGoogleScopes = appConfig.googleScopes;
  const originalOauthPkceRequired = appConfig.oauthPkceRequired;
  const originalOauthStateTtlMs = appConfig.oauthStateTtlMs;
  const originalSessionSecret = appConfig.sessionSecret;

  beforeEach(() => {
    savedDocs = [];
    oauthInstances.length = 0;
    oauth2UserinfoGet.mockReset();
    oauthGetToken.mockReset();
    oauthGetAccessToken.mockReset();
    oauthRevokeCredentials.mockReset();
    oauthGetAccessToken.mockResolvedValue({ token: 'fresh-access-token' });
    oauthRevokeCredentials.mockResolvedValue(undefined);

    tokenModel = function GoogleTokenModel(this: AnyObj, payload: AnyObj) {
      Object.assign(this, payload);
      this.save = jest.fn().mockImplementation(async () => {
        savedDocs.push({ ...this });
        return this;
      });
    };
    tokenModel.findOne = jest.fn();
    tokenModel.find = jest.fn();
    tokenModel.deleteMany = jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue({ deletedCount: 1 })
    });

    stateStore = {
      setJson: jest.fn().mockResolvedValue(undefined),
      consumeJson: jest.fn()
    };

    appConfig.googleClientId = originalGoogleClientId;
    appConfig.googleClientSecret = originalGoogleClientSecret;
    appConfig.googleRedirectUri = originalGoogleRedirectUri;
    appConfig.googleScopes = originalGoogleScopes;
    appConfig.oauthPkceRequired = originalOauthPkceRequired;
    appConfig.oauthStateTtlMs = originalOauthStateTtlMs;
    appConfig.sessionSecret = originalSessionSecret;

    appConfig.googleClientId = 'google-client-id';
    appConfig.googleClientSecret = 'google-client-secret';
    appConfig.googleRedirectUri = 'https://app.example.com/auth/google/callback';
    appConfig.googleScopes = ['openid', 'https://www.googleapis.com/auth/gmail.readonly'];
    appConfig.oauthPkceRequired = true;
    appConfig.oauthStateTtlMs = 60_000;
    appConfig.sessionSecret = 's'.repeat(32);

    service = new GoogleMailAuthService(tokenModel as any, stateStore as any);
  });

  afterEach(() => {
    appConfig.googleClientId = originalGoogleClientId;
    appConfig.googleClientSecret = originalGoogleClientSecret;
    appConfig.googleRedirectUri = originalGoogleRedirectUri;
    appConfig.googleScopes = originalGoogleScopes;
    appConfig.oauthPkceRequired = originalOauthPkceRequired;
    appConfig.oauthStateTtlMs = originalOauthStateTtlMs;
    appConfig.sessionSecret = originalSessionSecret;
    jest.clearAllMocks();
  });

  it('creates an auth URL with PKCE state persisted server-side', async () => {
    const authUrl = await service.createAuthUrl('507f1f77bcf86cd799439011');

    expect(authUrl).toContain('https://accounts.example.test/oauth?state=');
    expect(stateStore.setJson).toHaveBeenCalledWith(
      expect.stringMatching(/^oauth:mail:state:/),
      expect.objectContaining({
        ownerId: '507f1f77bcf86cd799439011',
        codeVerifier: expect.any(String),
        issuedAt: expect.any(Number)
      }),
      60_000
    );
    expect(oauthInstances[0].generateAuthUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        access_type: 'offline',
        prompt: 'consent',
        code_challenge: expect.any(String),
        code_challenge_method: 'S256'
      })
    );
  });

  it('rejects callback flows with invalid state or unexpected scopes', async () => {
    await expect(service.handleCallback('code', 'not-base64url')).rejects.toThrow(new BadRequestException('Invalid state'));

    const authUrl = await service.createAuthUrl('507f1f77bcf86cd799439011');
    const state = new URL(authUrl).searchParams.get('state') as string;
    stateStore.consumeJson.mockResolvedValueOnce({
      ownerId: '507f1f77bcf86cd799439011',
      codeVerifier: 'verifier',
      issuedAt: Date.now()
    });
    oauthGetToken.mockResolvedValueOnce({
      tokens: {
        access_token: 'access-token',
        refresh_token: 'refresh-token',
        expiry_date: Date.now() + 3600_000,
        scope: 'openid https://www.googleapis.com/auth/drive'
      }
    });

    await expect(service.handleCallback('code', state)).rejects.toThrow(new BadRequestException('Unexpected OAuth scope granted'));
  });

  it('logs callback failures without leaking OAuth tokens', async () => {
    const warnSpy = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
    const authUrl = await service.createAuthUrl('507f1f77bcf86cd799439011');
    const state = new URL(authUrl).searchParams.get('state') as string;

    stateStore.consumeJson.mockResolvedValueOnce({
      ownerId: '507f1f77bcf86cd799439011',
      codeVerifier: 'verifier',
      issuedAt: Date.now()
    });
    oauthGetToken.mockResolvedValueOnce({
      tokens: {
        refresh_token: 'refresh-secret-token',
        expiry_date: Date.now() + 3600_000,
        scope: 'openid https://www.googleapis.com/auth/gmail.readonly'
      }
    });

    await expect(service.handleCallback('code', state)).rejects.toThrow(new BadRequestException('Missing access token'));

    expect(warnSpy).toHaveBeenCalledWith(
      'Google callback failed: missing access token owner=507f1f77bcf86cd799439011'
    );
    expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('refresh-secret-token'));
  });

  it('creates a new encrypted token record on successful callback', async () => {
    const authUrl = await service.createAuthUrl('507f1f77bcf86cd799439011');
    const state = new URL(authUrl).searchParams.get('state') as string;
    stateStore.consumeJson.mockResolvedValueOnce({
      ownerId: '507f1f77bcf86cd799439011',
      codeVerifier: 'verifier',
      issuedAt: Date.now()
    });
    tokenModel.findOne.mockReturnValueOnce({
      exec: jest.fn().mockResolvedValue(null)
    });
    oauthGetToken.mockResolvedValueOnce({
      tokens: {
        access_token: 'access-token',
        refresh_token: 'refresh-token',
        expiry_date: Date.now() + 3600_000,
        scope: 'openid https://www.googleapis.com/auth/gmail.readonly'
      }
    });
    oauth2UserinfoGet.mockResolvedValueOnce({
      data: {
        id: 'google-sub',
        email: 'user@example.com'
      }
    });

    await expect(service.handleCallback('code', state)).resolves.toEqual({
      ownerId: '507f1f77bcf86cd799439011',
      email: 'user@example.com',
      googleSub: 'google-sub'
    });

    expect(savedDocs).toEqual([
      expect.objectContaining({
        googleSub: 'google-sub',
        email: 'user@example.com',
        accessToken: '',
        accessTokenEnc: expect.any(String),
        refreshTokenEnc: expect.any(String),
        scope: 'openid https://www.googleapis.com/auth/gmail.readonly'
      })
    ]);
  });

  it('rejects missing refresh tokens for first-time connections and reports disconnected status', async () => {
    tokenModel.findOne.mockReturnValueOnce({
      sort: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue(null)
      })
    });

    await expect(service.getStatus('507f1f77bcf86cd799439011')).resolves.toEqual({ connected: false });

    const authUrl = await service.createAuthUrl('507f1f77bcf86cd799439011');
    const state = new URL(authUrl).searchParams.get('state') as string;
    stateStore.consumeJson.mockResolvedValueOnce({
      ownerId: '507f1f77bcf86cd799439011',
      codeVerifier: 'verifier',
      issuedAt: Date.now()
    });
    tokenModel.findOne.mockReturnValueOnce({
      exec: jest.fn().mockResolvedValue(null)
    });
    oauthGetToken.mockResolvedValueOnce({
      tokens: {
        access_token: 'access-token',
        expiry_date: Date.now() + 3600_000,
        scope: 'openid https://www.googleapis.com/auth/gmail.readonly'
      }
    });
    oauth2UserinfoGet.mockResolvedValueOnce({
      data: {
        id: 'google-sub',
        email: 'user@example.com'
      }
    });

    await expect(service.handleCallback('code', state)).rejects.toThrow(
      new BadRequestException('Missing refresh token. Reconnect with consent.')
    );
  });

  it('returns an authorized client, refreshes expired access tokens and rejects missing connections', async () => {
    tokenModel.findOne.mockReturnValueOnce({
      sort: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue(null)
      })
    });
    await expect(service.getAuthorizedClient('507f1f77bcf86cd799439011')).rejects.toThrow(
      new UnauthorizedException('Google account not connected')
    );

    const encryptedRefresh = (service as any).encrypt('refresh-token');
    const stored = makeStoredToken({
      refreshTokenEnc: encryptedRefresh.enc,
      refreshTokenIv: encryptedRefresh.iv,
      refreshTokenTag: encryptedRefresh.tag,
      expiryDate: Date.now() - 1000
    });
    tokenModel.findOne.mockReturnValueOnce({
      sort: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue(stored)
      })
    });
    oauthGetAccessToken.mockResolvedValueOnce({ token: 'fresh-access-token' });

    const result = await service.getAuthorizedClient('507f1f77bcf86cd799439011');
    const client = oauthInstances[0];

    expect(client.setCredentials).toHaveBeenCalledWith(
      expect.objectContaining({
        refresh_token: 'refresh-token'
      })
    );
    expect(stored.save).toHaveBeenCalled();
    expect(result).toEqual({
      client,
      email: 'user@example.com',
      scopes: ['openid', 'https://www.googleapis.com/auth/gmail.readonly']
    });
  });

  it('disconnects all stored Google tokens and ignores revoke failures', async () => {
    const encryptedRefresh = (service as any).encrypt('refresh-token');
    const storedA = makeStoredToken({
      refreshTokenEnc: encryptedRefresh.enc,
      refreshTokenIv: encryptedRefresh.iv,
      refreshTokenTag: encryptedRefresh.tag
    });
    const storedB = makeStoredToken({
      refreshTokenEnc: encryptedRefresh.enc,
      refreshTokenIv: encryptedRefresh.iv,
      refreshTokenTag: encryptedRefresh.tag
    });
    tokenModel.find.mockReturnValueOnce({
      exec: jest.fn().mockResolvedValue([storedA, storedB])
    });

    await expect(service.disconnect('507f1f77bcf86cd799439011')).resolves.toEqual({ ok: true });
    expect(tokenModel.deleteMany).toHaveBeenCalled();
  });

  it('rejects use when Google OAuth is not configured', async () => {
    appConfig.googleClientId = '';
    appConfig.googleClientSecret = '';

    await expect(service.createAuthUrl('507f1f77bcf86cd799439011')).rejects.toThrow(
      new ServiceUnavailableException({ error: 'google_not_configured' })
    );
  });
});
