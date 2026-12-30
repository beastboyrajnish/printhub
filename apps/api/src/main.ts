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

  const allowedOrigins = env.corsOrigin.split(',').map((s) => s.trim());
  app.enableCors({
    origin: (origin, callback) => {
      if (
        !origin ||
        allowedOrigins.includes(origin) ||
        /^https:\/\/([a-z0-9-]+-)?printhub-web\.rajnishkumargupta977\.workers\.dev$/i.test(
          origin,
        ) ||
        /^https:\/\/(www\.)?printthub\.in$/i.test(origin)
      ) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
  });

  await app.listen(env.port);
  console.log(`Print Hub API running on http://localhost:${env.port}`);
}

bootstrap();
