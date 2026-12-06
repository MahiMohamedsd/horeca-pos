import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp, setupSwagger } from './app.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { rawBody: true });
  configureApp(app);
  if (process.env.SWAGGER !== 'off') setupSwagger(app);
  await app.listen(Number(process.env.PORT ?? 3000));
}
await bootstrap();
