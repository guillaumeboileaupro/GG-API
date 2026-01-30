import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { appConfig } from './common/config';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  const allowedOrigins: (string | RegExp)[] = [
    /^http:\/\/localhost(?::\d+)?$/,
    'http://app.localhost',
    'http://app.user.localhost',
    'http://app.localhost:18080',
    'http://app.localhost:18081'
  ];
  if (appConfig.corsOrigin) {
    allowedOrigins.push(appConfig.corsOrigin);
  }

  app.enableCors({
    origin: (origin, callback) => {
      // Allow non-browser requests
      if (!origin) return callback(null, true);
      if (allowedOrigins.some((o) => (o instanceof RegExp ? o.test(origin) : o === origin))) {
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

  const config = new DocumentBuilder()
    .setTitle('Personal Cloud API')
    .setVersion('1.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('docs', app, document);

  await app.listen(appConfig.port, '0.0.0.0');
}

bootstrap();
