declare module 'cookie-parser' {
  import { RequestHandler } from 'express';

  type CookieParser = (secret?: string | string[], options?: JsonValue) => RequestHandler;
  const cookieParser: CookieParser;

  export = cookieParser;
}
