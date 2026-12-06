import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.js';

test('health answers and protected routes need a token', async () => {
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = configureApp(mod.createNestApplication({ rawBody: true }));
  await app.init();
  await request(app.getHttpServer()).get('/api/v1/health').expect(200, { status: 'ok' });
  const r = await request(app.getHttpServer()).get('/api/v1/auth/me').expect(401);
  expect(r.body.code).toBe('UNAUTHENTICATED');
  await app.close();
});
