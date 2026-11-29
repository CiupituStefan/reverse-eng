import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { createApp } from './app.factory';
import { loadConfig } from './common/config';

async function bootstrap() {
  const config = loadConfig();
  const app = await createApp();
  await app.listen(config.port, process.env.HOST ?? '0.0.0.0');
  Logger.log(`Custos API listening on :${config.port} (docs at /api/docs)`, 'Bootstrap');
}

void bootstrap();
