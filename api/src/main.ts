import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express from 'express';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { AppModule } from './app.module.js';
import { configureApp, setupSwagger } from './app.js';

async function bootstrap() {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be set (32+ characters)');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  configureApp(app);
  if (process.env.SWAGGER !== 'off') setupSwagger(app);
  // The React app (web/dist) is served by the same server: one origin, no CORS in production.
  const web = resolve(process.env.WEB_DIR ?? '../web/dist');
  if (existsSync(`${web}/index.html`)) {
    app.use(express.static(web, { index: false, maxAge: '1h' }));
    app.use((req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/') || req.path.startsWith('/ws')) return next();
      res.sendFile(`${web}/index.html`);
    });
  }
  app.set('trust proxy', 1);
  await app.listen(Number(process.env.PORT ?? 3000));
}
await bootstrap();
