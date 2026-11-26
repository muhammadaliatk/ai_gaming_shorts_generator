import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp, setupSwagger } from './app.setup';
import { APP_CONFIG, AppConfig } from './config/configuration';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: false });
  const config = app.get<AppConfig>(APP_CONFIG);
  if (!config.engine.token || config.engine.token === 'change-me-local-dev-token') {
    Logger.warn('VIDEO_ENGINE_TOKEN is unset or still the example value - change it in .env', 'Bootstrap');
  }
  configureApp(app, config);
  setupSwagger(app);
  await app.listen(config.port, '127.0.0.1');
  Logger.log(`API listening on http://localhost:${config.port}/api  (docs: /api/docs)`, 'Bootstrap');
}

process.on('unhandledRejection', (reason) => {
  Logger.error(`Unhandled promise rejection: ${String(reason)}`, undefined, 'Process');
});

void bootstrap();
