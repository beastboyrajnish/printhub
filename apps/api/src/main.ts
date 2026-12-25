import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { getEnvConfig } from './common/config/env';

async function bootstrap() {
  const env = getEnvConfig();
  const app = await NestFactory.create(AppModule, {
    logger: ['error', 'warn', 'log'],
    rawBody: true,
  });

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  app.enableCors({
    origin: env.corsOrigin.split(',').map((s) => s.trim()),
    credentials: true,
  });

  await app.listen(env.port);
  console.log(`Print Hub API running on http://localhost:${env.port}`);
}

bootstrap();
