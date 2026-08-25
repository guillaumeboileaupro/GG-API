import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import cookieParser = require('cookie-parser');
import { promises as fs } from 'fs';
import { json, urlencoded } from 'express';
import { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { appConfig } from './common/config';
import {
  configureSecurityEventRecorder,
  csrfProtectionMiddleware,
  httpsEnforcementMiddleware,
  originEnforcementMiddleware,
  requestIdMiddleware,
  rateLimitMiddleware,
  securityHeadersMiddleware
} from './common/security.middleware';
import { ErrorLogService } from './common/error-log.service';
import { SecurityEventService } from './common/security-event.service';

let processErrorHandlersRegistered = false;

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const errorLogs = app.get(ErrorLogService);
  const securityEvents = app.get(SecurityEventService);
  registerProcessErrorHandlers(errorLogs);
  configureSecurityEventRecorder((event) => {
    void securityEvents.appendWithSpikeAlert(event, {
      spikeType: `${event.type || 'security_event'}_spike`
    });
  });
  const expressApp = app.getHttpAdapter().getInstance();
  expressApp.disable('x-powered-by');

  await fs.mkdir(appConfig.uploadTmpDir, { recursive: true });

  if (appConfig.trustProxy) {
    expressApp.set('trust proxy', 1);
  }

  app.use(json({ limit: appConfig.apiBodyLimit }));
  app.use(urlencoded({ extended: true, limit: appConfig.apiBodyLimit }));
  app.use(cookieParser());
  app.use(requestIdMiddleware);
  app.use(httpsEnforcementMiddleware);
  app.use(securityHeadersMiddleware);
  app.use(originEnforcementMiddleware);
  app.use(rateLimitMiddleware);
  app.use(csrfProtectionMiddleware);

  const allowedOrigins = new Set<string>(
    (appConfig.corsAllowedOrigins.length
      ? appConfig.corsAllowedOrigins
      : [appConfig.frontendBaseUrl, appConfig.appPublicUrl, appConfig.corsOrigin]
    )
      .map((origin) => origin.trim())
      .filter(Boolean)
  );

  if (!appConfig.isProd) {
    [
      'http://localhost:4200',
      'http://127.0.0.1:4200',
      'http://app.localhost',
      'http://app.user.localhost',
      'http://app.localhost:18080',
      'http://app.localhost:18081'
    ].forEach((origin) => allowedOrigins.add(origin));
  }

  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    if (req.method === 'OPTIONS' && origin && !allowedOrigins.has(origin)) {
      return res.status(403).json({ message: 'CORS origin denied' });
    }
    next();
  });

  type CorsOriginCallback = (err: Error | null, allow?: boolean) => void;
  const corsOriginHandler = (origin: string | undefined, callback: CorsOriginCallback) => {
    // Allow non-browser requests
    if (!origin) return callback(null, true);
    if (allowedOrigins.has(origin)) {
      return callback(null, true);
    }
    // Return a clean CORS denial instead of bubbling as a 500.
    return callback(null, false);
  };

  app.enableCors({
    origin: corsOriginHandler,
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-XSRF-TOKEN', 'X-Request-Id'],
    optionsSuccessStatus: 204
  });

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true
    })
  );

  if (!appConfig.isProd || appConfig.enableSwaggerInProd) {
    const { DocumentBuilder, SwaggerModule } = await import('@nestjs/swagger');
    const config = new DocumentBuilder()
      .setTitle('Personal Cloud API')
      .setVersion('1.0')
      .addBearerAuth()
      .build();

    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('docs', app, document);
  }

  await app.listen(appConfig.port, '0.0.0.0');
}

bootstrap();

const registerProcessErrorHandlers = (errorLogs: ErrorLogService): void => {
  if (processErrorHandlersRegistered) {
    return;
  }
  processErrorHandlersRegistered = true;

  process.on('uncaughtExceptionMonitor', (error) => {
    errorLogs.append({
      source: 'process',
      message: error?.message || 'uncaughtException',
      name: error?.name || 'Error',
      stack: error?.stack
    });
  });

  process.on('unhandledRejection', (reason) => {
    if (reason instanceof Error) {
      errorLogs.append({
        source: 'process',
        message: reason.message || 'unhandledRejection',
        name: reason.name,
        stack: reason.stack
      });
      return;
    }

    const message =
      typeof reason === 'string'
        ? reason
        : (() => {
            try {
              return JSON.stringify(reason);
            } catch {
              return String(reason);
            }
          })();

    errorLogs.append({
      source: 'process',
      message: message || 'unhandledRejection'
    });
  });
};
