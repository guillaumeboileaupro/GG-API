import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser = require('cookie-parser');
import { promises as fs } from 'fs';
import { json, urlencoded } from 'express';
import { AppModule } from './app.module';
import { appConfig } from './common/config';
import {
  csrfProtectionMiddleware,
  requestIdMiddleware,
  rateLimitMiddleware,
  securityHeadersMiddleware
} from './common/security.middleware';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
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
  app.use(securityHeadersMiddleware);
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

  app.enableCors({
    origin: (origin, callback) => {
      // Allow non-browser requests
      if (!origin) return callback(null, true);
      if (allowedOrigins.has(origin)) {
        return callback(null, true);
      }
      return callback(new Error('Not allowed by CORS'));
    },
    credentials: true
  });

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true
    })
  );

  if (!appConfig.isProd || appConfig.enableSwaggerInProd) {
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
