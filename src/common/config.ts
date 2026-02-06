import * as dotenv from "dotenv";
import * as path from "path";

const envName = process.env.NODE_ENV === "production" ? ".env.production" : ".env.local";
const shouldLoadEnv =
  !process.env.MONGO_URI &&
  !process.env.REDIS_HOST &&
  !process.env.SKIP_DOTENV;
if (shouldLoadEnv) {
  dotenv.config({ path: path.resolve(process.cwd(), envName) });
}

export const appConfig = {
  nodeEnv: process.env.NODE_ENV ?? 'local',
  port: parseInt(process.env.PORT ?? "3000", 10),
  mongoUri: process.env.MONGO_URI ?? process.env.MONGO_URL ?? "mongodb://mongo:27017/personal_cloud",
  jwtSecret: process.env.JWT_SECRET ?? "change_me",
  // Use numeric seconds to avoid jwt library treating a string as milliseconds.
  jwtExpiresIn: parseInt(process.env.JWT_EXPIRES_IN ?? "86400", 10),
  refreshSecret: process.env.JWT_REFRESH_SECRET ?? process.env.REFRESH_SECRET ?? "change_me_too",
  // Same here: keep refresh duration in seconds.
  refreshExpiresIn: parseInt(process.env.REFRESH_EXPIRES_IN ?? "604800", 10),
  sessionSecret: process.env.SESSION_SECRET ?? "change_me_session",
  googleClientId: process.env.GOOGLE_CLIENT_ID ?? "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
  googleRedirectUri: process.env.GOOGLE_REDIRECT_URI ?? "http://localhost:3000/mail/google/callback",
  appPublicUrl: process.env.APP_PUBLIC_URL ?? "http://localhost:4200",
  baseUrl: process.env.BASE_URL ?? "http://localhost:3000",
  redisHost: process.env.REDIS_HOST ?? "redis",
  redisPort: parseInt(process.env.REDIS_PORT ?? "6379", 10),
  storageBackend: process.env.STORAGE_BACKEND ?? "localfs",
  storageBasePath: process.env.LOCALFS_BASE_PATH ?? path.resolve(process.cwd(), "data"),
  thumbnailsPath: process.env.THUMBNAILS_PATH ?? path.join(process.env.LOCALFS_BASE_PATH ?? path.resolve(process.cwd(), "data"), "thumbnails"),
  resetPasswordUrl: process.env.RESET_PASSWORD_URL ?? "http://localhost:4200/reset-password",
  resetPasswordExpiresMinutes: parseInt(process.env.RESET_PASSWORD_EXPIRES_MINUTES ?? "15", 10),
  resetDebugReturnCode: (process.env.RESET_DEBUG_RETURN_CODE ?? (process.env.NODE_ENV === 'production' ? 'false' : 'true')) === 'true',
  smtpHost: process.env.SMTP_HOST ?? "",
  smtpPort: parseInt(process.env.SMTP_PORT ?? "587", 10),
  smtpUser: process.env.SMTP_USER ?? "",
  smtpPass: process.env.SMTP_PASS ?? "",
  smtpSecure: (process.env.SMTP_SECURE ?? "false") === "true",
  smtpFrom: process.env.SMTP_FROM ?? "no-reply@localhost",
  corsOrigin: process.env.CORS_ORIGIN ?? ""
};
