const strongSecret = "s".repeat(32);
const strongRedisPassword = "redis-password-with-32-characters";

type ConfigModule = typeof import("./config");

const originalEnv = process.env;

const loadConfig = (overrides: NodeJS.ProcessEnv = {}): ConfigModule => {
  jest.resetModules();
  process.env = {
    ...originalEnv,
    SKIP_DOTENV: "1",
    ...overrides
  };
  return require("./config") as ConfigModule;
};

const buildValidProdEnv = (overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
  NODE_ENV: "production",
  JWT_SECRET: strongSecret,
  JWT_REFRESH_SECRET: strongSecret,
  SESSION_SECRET: strongSecret,
  FRONTEND_BASE_URL: "https://app.example.com",
  APP_PUBLIC_URL: "https://app.example.com",
  BASE_URL: "https://api.example.com",
  CORS_ALLOWED_ORIGINS: "https://app.example.com https://admin.example.com",
  REDIS_PASSWORD: strongRedisPassword,
  MONGO_URI: "mongodb://user:prod-pass@mongo:27017/personal_cloud",
  ...overrides
});

describe("appConfig", () => {
  afterEach(() => {
    jest.resetModules();
    process.env = originalEnv;
  });

  it("parses duration, scope and default redirect settings in local mode", () => {
    const { appConfig } = loadConfig({
      NODE_ENV: "local",
      ENFORCE_AUTH_SECRETS: "false",
      API_HOST_PORT: "7777",
      JWT_EXPIRES_IN: "15m",
      REFRESH_EXPIRES_IN: "1500ms",
      GOOGLE_SCOPES: "openid email openid,email",
      LINKEDIN_SCOPES: "openid, profile email",
      FILES_ALLOWED_MIME_TYPES: "image/png image/jpeg,image/png"
    });

    expect(appConfig.jwtExpiresIn).toBe(900);
    expect(appConfig.refreshExpiresIn).toBe(1);
    expect(appConfig.googleRedirectUri).toBe("http://localhost:7777/auth/google/callback");
    expect(appConfig.googleContactsRedirectUri).toBe("http://localhost:7777/contacts/google/callback");
    expect(appConfig.linkedinRedirectUri).toBe("http://localhost:7777/cv/linkedin/callback");
    expect(appConfig.googleScopes).toEqual(["openid", "email"]);
    expect(appConfig.linkedinScopes).toEqual(["openid", "profile", "email"]);
    expect(appConfig.filesAllowedMimeTypes).toEqual(["image/png", "image/jpeg"]);
  });

  it("falls back to default durations and sanitizes mongo credentials", () => {
    const { appConfig } = loadConfig({
      NODE_ENV: "local",
      ENFORCE_AUTH_SECRETS: "false",
      JWT_EXPIRES_IN: "not-a-duration",
      REFRESH_EXPIRES_IN: "3d",
      MONGO_URI: "mongodb://user:pa ss@mongo:27017/personal_cloud"
    });

    expect(appConfig.jwtExpiresIn).toBe(86400);
    expect(appConfig.refreshExpiresIn).toBe(259200);
    expect(appConfig.mongoUri).toBe("mongodb://user:pa%20ss@mongo:27017/personal_cloud");
  });

  it("builds CORS origins from frontend and app public URLs when none are provided", () => {
    const { appConfig } = loadConfig({
      NODE_ENV: "local",
      ENFORCE_AUTH_SECRETS: "false",
      FRONTEND_BASE_URL: "https://app.example.com",
      APP_PUBLIC_URL: "https://public.example.com"
    });

    expect(appConfig.corsAllowedOrigins).toEqual([
      "https://app.example.com",
      "https://public.example.com"
    ]);
  });

  it("rejects production startup when CORS origins are empty", () => {
    expect(() =>
      loadConfig(
        buildValidProdEnv({
          CORS_ALLOWED_ORIGINS: "",
          CORS_ORIGIN: ""
        })
      )
    ).toThrow(/CORS_ALLOWED_ORIGINS or CORS_ORIGIN must be configured in production/);
  });

  it("rejects insecure production URLs and weak redis passwords", () => {
    expect(() =>
      loadConfig(
        buildValidProdEnv({
          FRONTEND_BASE_URL: "http://app.example.com"
        })
      )
    ).toThrow(/FRONTEND_BASE_URL must use https in production/);

    expect(() =>
      loadConfig(
        buildValidProdEnv({
          REDIS_PASSWORD: "change_me"
        })
      )
    ).toThrow(/REDIS_PASSWORD must be configured with 20\+ non-placeholder chars in production/);
  });

  it("requires secure Google OAuth production settings when OAuth is enabled", () => {
    expect(() =>
      loadConfig(
        buildValidProdEnv({
          GOOGLE_CLIENT_ID: "google-client-id",
          GOOGLE_CLIENT_SECRET: "google-client-secret",
          GOOGLE_TOKEN_ENCRYPTION_SALT: strongSecret,
          GOOGLE_REDIRECT_URI: "http://localhost:6000/auth/google/callback",
          GOOGLE_CONTACTS_REDIRECT_URI: "https://contacts.example.com/contacts/google/callback"
        })
      )
    ).toThrow(/Google OAuth redirect URIs must not use localhost\/loopback in production/);

    expect(() =>
      loadConfig(
        buildValidProdEnv({
          GOOGLE_CLIENT_ID: "google-client-id",
          GOOGLE_CLIENT_SECRET: "google-client-secret",
          GOOGLE_TOKEN_ENCRYPTION_SALT: ""
        })
      )
    ).toThrow(/GOOGLE_TOKEN_ENCRYPTION_SALT is required in production when Google OAuth is enabled/);
  });
});
