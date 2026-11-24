import { loadConfigFromEnvFile } from './config/env';
import { createLogger } from './lib/logger';
import { checkDatabase, prisma } from './lib/prisma';
import { createApp } from './app';

const config = loadConfigFromEnvFile();
const logger = createLogger(config.LOG_LEVEL, config.NODE_ENV === 'development');

const app = createApp({ config, logger, checkDb: () => checkDatabase(), db: prisma });

const server = app.listen(config.API_PORT, config.API_HOST, () => {
  logger.info(`FinDesk API listening on http://${config.API_HOST}:${config.API_PORT}`);
  void checkDatabase().then((up) =>
    up
      ? logger.info('Database connection OK')
      : logger.warn('Database is not reachable - start it with `npm run db:up`'),
  );
});

async function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down`);
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
