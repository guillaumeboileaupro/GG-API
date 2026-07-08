import { validateSecretsOrThrow } from "./config.validation";

const strongSecret = "x".repeat(32);

describe("validateSecretsOrThrow", () => {
  it("throws in production when placeholders are used", () => {
    expect(() =>
      validateSecretsOrThrow(
        {
          isProd: true,
          jwtSecret: "change_me",
          refreshSecret: "change_me_too",
          sessionSecret: "change_me_session"
        },
        {
          JWT_SECRET: "change_me",
          REFRESH_SECRET: "change_me_too",
          SESSION_SECRET: "change_me_session"
        }
      )
    ).toThrow(/Refusing to start in production/);
  });

  it("throws in production when secrets are shorter than 32 chars", () => {
    expect(() =>
      validateSecretsOrThrow(
        {
          isProd: true,
          jwtSecret: "short_secret_value",
          refreshSecret: "also_short_secret",
          sessionSecret: "tiny_secret"
        },
        {
          JWT_SECRET: "short_secret_value",
          REFRESH_SECRET: "also_short_secret",
          SESSION_SECRET: "tiny_secret"
        }
      )
    ).toThrow(/minimum 32/);
  });

  it("throws in production when required env vars are missing", () => {
    expect(() =>
      validateSecretsOrThrow(
        {
          isProd: true,
          jwtSecret: "dev_only_change_me_jwt_secret",
          refreshSecret: "dev_only_change_me_refresh_secret",
          sessionSecret: "dev_only_change_me_session_secret"
        },
        {}
      )
    ).toThrow(/is missing/);
  });

  it("does not throw in production when secrets are valid", () => {
    expect(() =>
      validateSecretsOrThrow(
        {
          isProd: true,
          jwtSecret: strongSecret,
          refreshSecret: strongSecret,
          sessionSecret: strongSecret
        },
        {
          JWT_SECRET: strongSecret,
          REFRESH_SECRET: strongSecret,
          SESSION_SECRET: strongSecret
        }
      )
    ).not.toThrow();
  });

  it("does not throw in non-production with placeholder values", () => {
    expect(() =>
      validateSecretsOrThrow(
        {
          isProd: false,
          jwtSecret: "change_me",
          refreshSecret: "change_me_too",
          sessionSecret: "change_me_session"
        },
        {
          JWT_SECRET: "change_me",
          REFRESH_SECRET: "change_me_too",
          SESSION_SECRET: "change_me_session"
        }
      )
    ).not.toThrow();
  });

  it("enforces secrets in non-production when explicit enforcement is enabled", () => {
    expect(() =>
      validateSecretsOrThrow(
        {
          isProd: false,
          enforceSecrets: true,
          jwtSecret: "change_me",
          refreshSecret: "change_me_too",
          sessionSecret: "change_me_session"
        },
        {
          JWT_SECRET: "change_me",
          JWT_REFRESH_SECRET: "change_me_too",
          SESSION_SECRET: "change_me_session"
        }
      )
    ).toThrow(/Refusing to start/);
  });

  it("accepts JWT_REFRESH_SECRET as the refresh secret source", () => {
    expect(() =>
      validateSecretsOrThrow(
        {
          isProd: true,
          jwtSecret: strongSecret,
          refreshSecret: strongSecret,
          sessionSecret: strongSecret
        },
        {
          JWT_SECRET: strongSecret,
          JWT_REFRESH_SECRET: strongSecret,
          SESSION_SECRET: strongSecret
        }
      )
    ).not.toThrow();
  });

  it("rejects blank configured secrets even when the env variables exist", () => {
    expect(() =>
      validateSecretsOrThrow(
        {
          isProd: true,
          jwtSecret: "   ",
          refreshSecret: strongSecret,
          sessionSecret: strongSecret
        },
        {
          JWT_SECRET: strongSecret,
          REFRESH_SECRET: strongSecret,
          SESSION_SECRET: strongSecret
        }
      )
    ).toThrow(/JWT_SECRET uses a placeholder\/default value/);
  });
});
