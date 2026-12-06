import 'reflect-metadata';
process.env.DATABASE_URL ??= 'postgresql://postgres@localhost:5432/horeca_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123456';
process.env.SWAGGER = 'off';
