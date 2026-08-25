import * as dotenv from "dotenv";
import * as path from "path";
import { validateSecretsOrThrow } from "./config.validation";

const envName = process.env.NODE_ENV === "production" ? ".env.production" : ".env.local";
const shouldLoadEnv =
  !process.env.MONGO_URI &&
  !process.env.REDIS_HOST &&
  !process.env.SKIP_DOTENV;
if (shouldLoadEnv) {
  dotenv.config({ path: path.resolve(process.cwd(), envName) });
}

const oauthHostPort = process.env.API_HOST_PORT ?? "6000";
const toBool = (value: string | undefined, fallback: boolean): boolean => {
  if (value === undefined || value === null || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
};

const parseScopes = (value: string): string[] =>
  Array.from(
    new Set(
      value
        .split(/[,\s]+/)
        .map((scope) => scope.trim())
        .filter(Boolean)
    )
  );

const parseOrigins = (value: string): string[] =>
  value
    .split(/[,\s]+/)
    .map((origin) => origin.trim())
    .filter(Boolean);

const parseDurationSeconds = (value: string | undefined, fallbackSeconds: number): number => {
  const raw = (value || "").trim().toLowerCase();
  if (!raw) return fallbackSeconds;

  const match = raw.match(/^(\d+)\s*(ms|s|m|h|d)?$/i);
  if (!match) return fallbackSeconds;

  const amount = parseInt(match[1], 10);
  const unit = (match[2] || "s").toLowerCase();
  if (!Number.isFinite(amount) || amount < 0) return fallbackSeconds;

  if (unit === "ms") {
    return Math.max(1, Math.floor(amount / 1000));
  }

  const factorByUnit: Record<string, number> = {
    s: 1,
    m: 60,
    h: 3600,
    d: 86400
  };

  const factor = factorByUnit[unit];
  if (!factor) return fallbackSeconds;
  return amount * factor;
};

const isLocalOrigin = (value: string): boolean => {
  const normalized = (value || "").trim().toLowerCase();
  if (!normalized) return false;
  return (
    normalized.includes("localhost") ||
    normalized.includes("127.0.0.1") ||
    normalized.includes("0.0.0.0")
  );
};

const isHttpsUrl = (value: string): boolean => {
  const normalized = (value || "").trim().toLowerCase();
  if (!normalized) return false;
  return normalized.startsWith("https://");
};

const isPlaceholderLike = (value: string): boolean => {
  const normalized = (value || "").trim().toLowerCase();
  if (!normalized) return true;
  return (
    normalized.includes("change_me") ||
    normalized.includes("replace") ||
    normalized.includes("example") ||
    normalized.includes("default") ||
    normalized.includes("not_configured") ||
    normalized.includes("todo")
  );
};

const hasMongoAuthCredentials = (uri: string): boolean => {
  const normalized = (uri || "").trim();
  if (!normalized) return false;
  return /^mongodb(\+srv)?:\/\/[^:/@]+:[^@]+@/i.test(normalized);
};

const encodeMongoCredential = (value: string): string => {
  const raw = (value || "").trim();
  if (!raw) return "";
  try {
    return encodeURIComponent(decodeURIComponent(raw));
  } catch {
    return encodeURIComponent(raw);
  }
};

const sanitizeMongoUri = (uri: string): string => {
  const normalized = (uri || "").trim();
  if (!normalized) return normalized;
  const match = normalized.match(/^(mongodb(?:\+srv)?:\/\/)([^@]+)@(.*)$/i);
  if (!match) return normalized;
  const [, prefix, credentialPart, suffix] = match;
  const separator = credentialPart.indexOf(":");
  if (separator < 0) return normalized;
  const username = credentialPart.slice(0, separator);
  const password = credentialPart.slice(separator + 1);
  if (!username || !password) return normalized;
  return `${prefix}${encodeMongoCredential(username)}:${encodeMongoCredential(password)}@${suffix}`;
};

export const appConfig = {
  nodeEnv: process.env.NODE_ENV ?? 'local',
  isProd: (process.env.NODE_ENV ?? 'local') === 'production',
  enforceAuthSecrets: toBool(process.env.ENFORCE_AUTH_SECRETS, (process.env.NODE_ENV ?? "local") !== "test"),
  port: parseInt(process.env.PORT ?? "3000", 10),
  trustProxy: toBool(process.env.TRUST_PROXY, true),
  mongoUri: sanitizeMongoUri(process.env.MONGO_URI ?? process.env.MONGO_URL ?? "mongodb://mongo:27017/gg_project"),
  jwtSecret: process.env.JWT_SECRET ?? "",
  // Accept both raw seconds ("900") and duration strings ("15m", "24h").
  jwtExpiresIn: parseDurationSeconds(process.env.JWT_EXPIRES_IN, 86400),
  refreshSecret:
    process.env.JWT_REFRESH_SECRET ?? process.env.REFRESH_SECRET ?? "",
  refreshExpiresIn: parseDurationSeconds(process.env.REFRESH_EXPIRES_IN, 604800),
  sessionSecret: process.env.SESSION_SECRET ?? "",
  jwtIssuer: process.env.JWT_ISSUER ?? "gg-project-api",
  jwtAudience: process.env.JWT_AUDIENCE ?? "gg-project-web",
  refreshIssuer: process.env.JWT_REFRESH_ISSUER ?? "gg-project-api-refresh",
  refreshAudience: process.env.JWT_REFRESH_AUDIENCE ?? "gg-project-refresh",
  jwtClockToleranceSec: parseInt(process.env.JWT_CLOCK_TOLERANCE_SEC ?? "30", 10),
  googleClientId: process.env.GOOGLE_CLIENT_ID ?? "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
  googleRedirectUri:
    process.env.GOOGLE_REDIRECT_URI ?? `http://localhost:${oauthHostPort}/auth/google/callback`,
  googleContactsRedirectUri:
    process.env.GOOGLE_CONTACTS_REDIRECT_URI ??
    `http://localhost:${oauthHostPort}/contacts/google/callback`,
  googleScopes: parseScopes(
    process.env.GOOGLE_SCOPES ??
      [
        "openid",
        "email",
        "profile",
        "https://www.googleapis.com/auth/drive.metadata.readonly",
        "https://www.googleapis.com/auth/calendar.readonly",
        "https://www.googleapis.com/auth/contacts.readonly",
        "https://www.googleapis.com/auth/gmail.modify"
      ].join(" ")
  ),
  linkedinClientId: process.env.LINKEDIN_CLIENT_ID ?? "",
  linkedinClientSecret: process.env.LINKEDIN_CLIENT_SECRET ?? "",
  linkedinRedirectUri:
    process.env.LINKEDIN_REDIRECT_URI ?? `http://localhost:${oauthHostPort}/cv/linkedin/callback`,
  linkedinScopes: parseScopes(
    process.env.LINKEDIN_SCOPES ?? ["openid", "profile", "email"].join(" ")
  ),
  appPublicUrl: process.env.APP_PUBLIC_URL ?? "http://localhost:4200",
  frontendBaseUrl: process.env.FRONTEND_BASE_URL ?? process.env.APP_PUBLIC_URL ?? "http://localhost:4200",
  baseUrl: process.env.BASE_URL ?? "http://localhost:3000",
  corsAllowedOrigins: parseOrigins(
    process.env.CORS_ALLOWED_ORIGINS ?? [process.env.FRONTEND_BASE_URL, process.env.APP_PUBLIC_URL, process.env.CORS_ORIGIN]
      .filter(Boolean)
      .join(",")
  ),
  forceHttps: toBool(process.env.FORCE_HTTPS, true),
  enableSecurityHeaders: toBool(process.env.ENABLE_SECURITY_HEADERS, true),
  enableSwaggerInProd: toBool(process.env.ENABLE_SWAGGER_IN_PROD, false),
  enableCsrfProtection: toBool(process.env.ENABLE_CSRF_PROTECTION, true),
  strictOriginCheck: toBool(process.env.STRICT_ORIGIN_CHECK, (process.env.NODE_ENV ?? 'local') === 'production'),
  requireAdminMfa: toBool(process.env.REQUIRE_ADMIN_MFA, (process.env.NODE_ENV ?? 'local') === 'production'),
  csrfCookieName: process.env.CSRF_COOKIE_NAME ?? "pc_csrf",
  csrfHeaderName: (process.env.CSRF_HEADER_NAME ?? "x-xsrf-token").toLowerCase(),
  csrfCookieTtlSec: parseInt(process.env.CSRF_COOKIE_TTL_SEC ?? "7200", 10),
  apiBodyLimit: process.env.API_BODY_LIMIT ?? "2mb",
  oauthStateTtlMs: parseInt(process.env.OAUTH_STATE_TTL_MS ?? "600000", 10),
  oauthPkceRequired: true,
  rateLimitWindowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS ?? "60000", 10),
  rateLimitMax: parseInt(process.env.RATE_LIMIT_MAX ?? "240", 10),
  rateLimitAuthWindowMs: parseInt(process.env.RATE_LIMIT_AUTH_WINDOW_MS ?? "900000", 10),
  rateLimitAuthMax: parseInt(process.env.RATE_LIMIT_AUTH_MAX ?? "40", 10),
  rateLimitOauthWindowMs: parseInt(process.env.RATE_LIMIT_OAUTH_WINDOW_MS ?? "600000", 10),
  rateLimitOauthMax: parseInt(process.env.RATE_LIMIT_OAUTH_MAX ?? "30", 10),
  rateLimitContactWindowMs: parseInt(process.env.RATE_LIMIT_CONTACT_WINDOW_MS ?? "900000", 10),
  rateLimitContactMax: parseInt(process.env.RATE_LIMIT_CONTACT_MAX ?? "15", 10),
  securityAlertWindowMs: parseInt(process.env.SECURITY_ALERT_WINDOW_MS ?? "600000", 10),
  securityAlertThreshold: parseInt(process.env.SECURITY_ALERT_THRESHOLD ?? "8", 10),
  securityEventsTtlSec: parseInt(process.env.SECURITY_EVENTS_TTL_SEC ?? "15552000", 10),
  redisHost: process.env.REDIS_HOST ?? "redis",
  redisPort: parseInt(process.env.REDIS_PORT ?? "6379", 10),
  redisPassword: process.env.REDIS_PASSWORD ?? "",
  storageBackend: process.env.STORAGE_BACKEND ?? "localfs",
  storageBasePath: process.env.LOCALFS_BASE_PATH ?? path.resolve(process.cwd(), "data"),
  storageRoot: process.env.STORAGE_ROOT ?? '/data',
  uploadTmpDir: process.env.UPLOAD_TMP_DIR ?? '/tmp/gg-project-uploads',
  filesMaxUploadBytes: parseInt(process.env.FILES_MAX_UPLOAD_BYTES ?? "104857600", 10),
  filesMaxZipEntries: parseInt(process.env.FILES_MAX_ZIP_ENTRIES ?? "4000", 10),
  filesMaxZipUncompressedBytes: parseInt(process.env.FILES_MAX_ZIP_UNCOMPRESSED_BYTES ?? "524288000", 10),
  filesAllowedMimeTypes: parseScopes(process.env.FILES_ALLOWED_MIME_TYPES ?? ""),
  thumbnailsPath: process.env.THUMBNAILS_PATH ?? path.join(process.env.LOCALFS_BASE_PATH ?? path.resolve(process.cwd(), "data"), "thumbnails"),
  photoAiServiceUrl: process.env.PHOTO_AI_SERVICE_URL ?? "",
  photoAiServiceToken: process.env.PHOTO_AI_SERVICE_TOKEN ?? "",
  photoAiTimeoutMs: parseInt(process.env.PHOTO_AI_TIMEOUT_MS ?? "5000", 10),
  photoAiAutoAnalyzeOnSearch: toBool(process.env.PHOTO_AI_AUTO_ANALYZE_ON_SEARCH, false),
  photoAiSearchAnalyzeLimit: parseInt(process.env.PHOTO_AI_SEARCH_ANALYZE_LIMIT ?? "8", 10),
  resetPasswordUrl: process.env.RESET_PASSWORD_URL ?? "http://localhost:4200/reset-password",
  resetPasswordExpiresMinutes: parseInt(process.env.RESET_PASSWORD_EXPIRES_MINUTES ?? "15", 10),
  resetDebugReturnCode: (process.env.RESET_DEBUG_RETURN_CODE ?? "false") === "true",
  bootstrapAdminEnabled: toBool(process.env.BOOTSTRAP_ADMIN_ENABLED, false),
  bootstrapAdminEmail: process.env.ADMIN_EMAIL ?? '',
  bootstrapAdminPassword: process.env.ADMIN_PASSWORD ?? '',
  bootstrapAdminDisplayName: process.env.ADMIN_DISPLAY_NAME ?? 'Admin',
  googleTokenEncryptionSalt: process.env.GOOGLE_TOKEN_ENCRYPTION_SALT ?? '',
  smtpHost: process.env.SMTP_HOST ?? "",
  smtpPort: parseInt(process.env.SMTP_PORT ?? "587", 10),
  smtpUser: process.env.SMTP_USER ?? "",
  smtpPass: process.env.SMTP_PASS ?? "",
  smtpSecure: (process.env.SMTP_SECURE ?? "false") === "true",
  smtpFrom: process.env.SMTP_FROM ?? "no-reply@localhost",
  contactTo: process.env.CONTACT_TO ?? "",
  contactPublicEmail: process.env.CONTACT_PUBLIC_EMAIL ?? "",
  contactPublicPhone: process.env.CONTACT_PUBLIC_PHONE ?? "",
  contactPublicLocation: process.env.CONTACT_PUBLIC_LOCATION ?? "",
  contactPublicAvailability: process.env.CONTACT_PUBLIC_AVAILABILITY ?? "",
  contactPublicGithub: process.env.CONTACT_PUBLIC_GITHUB ?? "",
  contactPublicLinkedin: process.env.CONTACT_PUBLIC_LINKEDIN ?? "",
  contactRateLimitMax: parseInt(process.env.CONTACT_RATE_LIMIT_MAX ?? "5", 10),
  contactRateLimitWindowMs: parseInt(process.env.CONTACT_RATE_LIMIT_WINDOW_MS ?? "900000", 10),
  weatherProvider: process.env.WEATHER_PROVIDER ?? "weatherapi",
  weatherProviderBaseUrl: process.env.WEATHER_PROVIDER_BASE_URL ?? "https://api.weatherapi.com/v1",
  weatherApiKey: process.env.WEATHER_API_KEY ?? "",
  meteoFranceBaseUrl: process.env.METEOFRANCE_BASE_URL ?? "https://webservice.meteofrance.com",
  meteoFranceApiKey: process.env.METEOFRANCE_API_KEY ?? "",
  weatherDefaultCity: process.env.WEATHER_DEFAULT_CITY ?? "",
  weatherDefaultCountry: process.env.WEATHER_DEFAULT_COUNTRY ?? "",
  vaultwardenSyncEnabled: toBool(process.env.VAULTWARDEN_SYNC_ENABLED, true),
  vaultwardenSyncAutoProvision: toBool(process.env.VAULTWARDEN_SYNC_AUTO_PROVISION, true),
  vaultwardenBaseUrl: process.env.VAULTWARDEN_BASE_URL ?? "http://vaultwarden",
  vaultwardenSyncTimeoutMs: parseInt(process.env.VAULTWARDEN_SYNC_TIMEOUT_MS ?? "8000", 10),
  cvOrcidId: process.env.CV_ORCID_ID ?? "",
  cvOrcidUrl: process.env.CV_ORCID_URL ?? "",
  cvSubtitle: process.env.CV_SUBTITLE ?? "",
  cvLocation: process.env.CV_LOCATION ?? "",
  cvContactSummary: process.env.CV_CONTACT_SUMMARY ?? "",
  cvAuthorFullName: process.env.CV_AUTHOR_FULL_NAME ?? "",
  cvAuthorFirstName: process.env.CV_AUTHOR_FIRST_NAME ?? "",
  cvAuthorLastName: process.env.CV_AUTHOR_LAST_NAME ?? "",
  cvDiscipline: process.env.CV_DISCIPLINE ?? "",
  cvSpecialization: process.env.CV_SPECIALIZATION ?? "",
  cvKeywords: (process.env.CV_KEYWORDS ?? "").split(",").map(k => k.trim()).filter(Boolean),
  cvWikidataId: process.env.CV_WIKIDATA_ID ?? "",
  cvWikidataUrl: process.env.CV_WIKIDATA_URL ?? "",
  cvUniversityProfileUrl: process.env.CV_UNIVERSITY_PROFILE_URL ?? "",
  cvLisaThesisUrl: process.env.CV_LISA_THESIS_URL ?? "",
  cvNasaAdsUrl: process.env.CV_NASA_ADS_URL ?? "",
  cvInspireHepUrl: process.env.CV_INSPIREHEP_URL ?? "",
  cvGoogleScholarUrl: process.env.CV_GOOGLE_SCHOLAR_URL ?? "",
  cvArxivUrl: process.env.CV_ARXIV_URL ?? "",
  cvCurrentAffiliation: process.env.CV_CURRENT_AFFILIATION ?? "",
  cvCurrentAffiliationCity: process.env.CV_CURRENT_AFFILIATION_CITY ?? "",
  cvCurrentRole: process.env.CV_CURRENT_ROLE ?? "",
  cvCurrentAffiliationStart: process.env.CV_CURRENT_AFFILIATION_START ?? "",
  cvThesisTitle: process.env.CV_THESIS_TITLE ?? "",
  cvThesisDefenseDate: process.env.CV_THESIS_DEFENSE_DATE ?? "",
  cvThesisAcademiaUrl: process.env.CV_THESIS_ACADEMIA_URL ?? "",
  cvGithubUsername: process.env.CV_GITHUB_USERNAME ?? "",
  cvGithubUrl: process.env.CV_GITHUB_URL ?? "",
  githubApiToken: process.env.GITHUB_API_TOKEN ?? "",
  halApiBaseUrl: process.env.HAL_API_BASE_URL ?? "https://api.archives-ouvertes.fr",
  thesesApiBaseUrl: process.env.THESES_API_BASE_URL ?? "https://theses.fr/api/v1",
  cvHalUrl: process.env.CV_HAL_URL ?? "",
  cvThesesUrl: process.env.CV_THESES_URL ?? "",
  cvLinkedinUrl: process.env.CV_LINKEDIN_URL ?? "",
  cvResearchGateUrl: process.env.CV_RESEARCHGATE_URL ?? "",
  cvPdfPath: process.env.CV_PDF_PATH ?? "/assets/cv/Guillaume-Boileau-CV.pdf",
  corsOrigin: process.env.CORS_ORIGIN ?? ""
};

const validateSecurityConfig = () => {
  validateSecretsOrThrow(
    {
      isProd: appConfig.isProd,
      enforceSecrets: appConfig.enforceAuthSecrets,
      jwtSecret: appConfig.jwtSecret,
      refreshSecret: appConfig.refreshSecret,
      sessionSecret: appConfig.sessionSecret
    },
    process.env
  );

  if (!appConfig.isProd) {
    return;
  }

  if (!appConfig.frontendBaseUrl) {
    throw new Error("FRONTEND_BASE_URL is required in production");
  }

  if (!isHttpsUrl(appConfig.frontendBaseUrl)) {
    throw new Error("FRONTEND_BASE_URL must use https in production");
  }
  if (!isHttpsUrl(appConfig.appPublicUrl)) {
    throw new Error("APP_PUBLIC_URL must use https in production");
  }
  if (!isHttpsUrl(appConfig.baseUrl)) {
    throw new Error("BASE_URL must use https in production");
  }

  const explicitOrigins = appConfig.corsAllowedOrigins.length
    ? appConfig.corsAllowedOrigins
    : [appConfig.corsOrigin].filter(Boolean);
  if (!explicitOrigins.length) {
    throw new Error("CORS_ALLOWED_ORIGINS or CORS_ORIGIN must be configured in production");
  }
  if (isLocalOrigin(appConfig.frontendBaseUrl)) {
    throw new Error("FRONTEND_BASE_URL must not point to localhost/loopback in production");
  }
  if (explicitOrigins.some((origin) => isLocalOrigin(origin))) {
    throw new Error("CORS origins must not include localhost/loopback in production");
  }
  if (explicitOrigins.some((origin) => !isHttpsUrl(origin))) {
    throw new Error("CORS origins must use https in production");
  }

  if (!appConfig.forceHttps) {
    throw new Error("FORCE_HTTPS must be true in production");
  }
  if (!appConfig.enableSecurityHeaders) {
    throw new Error("ENABLE_SECURITY_HEADERS must be true in production");
  }
  if (!appConfig.enableCsrfProtection) {
    throw new Error("ENABLE_CSRF_PROTECTION must be true in production");
  }
  if (!appConfig.strictOriginCheck) {
    throw new Error("STRICT_ORIGIN_CHECK must be true in production");
  }
  if (!appConfig.requireAdminMfa) {
    throw new Error("REQUIRE_ADMIN_MFA must be true in production");
  }
  if (!appConfig.trustProxy) {
    throw new Error("TRUST_PROXY must be true in production");
  }
  if (appConfig.resetDebugReturnCode) {
    throw new Error("RESET_DEBUG_RETURN_CODE must be false in production");
  }
  if (isPlaceholderLike(appConfig.redisPassword) || appConfig.redisPassword.length < 20) {
    throw new Error("REDIS_PASSWORD must be configured with 20+ non-placeholder chars in production");
  }
  if (!hasMongoAuthCredentials(appConfig.mongoUri)) {
    throw new Error("MONGO_URI must include username/password credentials in production");
  }

  if (appConfig.googleClientId && appConfig.googleClientSecret && !appConfig.googleTokenEncryptionSalt) {
    throw new Error("GOOGLE_TOKEN_ENCRYPTION_SALT is required in production when Google OAuth is enabled");
  }
  if (
    appConfig.googleClientId &&
    appConfig.googleClientSecret &&
    (isPlaceholderLike(appConfig.googleTokenEncryptionSalt) || appConfig.googleTokenEncryptionSalt.length < 32)
  ) {
    throw new Error("GOOGLE_TOKEN_ENCRYPTION_SALT must be 32+ non-placeholder chars in production");
  }
  if (
    appConfig.googleClientId &&
    appConfig.googleClientSecret &&
    (isLocalOrigin(appConfig.googleRedirectUri) || isLocalOrigin(appConfig.googleContactsRedirectUri))
  ) {
    throw new Error("Google OAuth redirect URIs must not use localhost/loopback in production");
  }
  if (
    appConfig.googleClientId &&
    appConfig.googleClientSecret &&
    (!isHttpsUrl(appConfig.googleRedirectUri) || !isHttpsUrl(appConfig.googleContactsRedirectUri))
  ) {
    throw new Error("Google OAuth redirect URIs must use https in production");
  }
};

validateSecurityConfig();
