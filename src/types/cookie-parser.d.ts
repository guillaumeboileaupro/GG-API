declare module 'cookie-parser' {
  import { RequestHandler } from 'express';

  type CookieParser = (secret?: string | string[], options?: unknown) => RequestHandler;
  const cookieParser: CookieParser;

  export = cookieParser;
}
