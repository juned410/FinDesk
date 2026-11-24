import express, { Router } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import type { Env } from './config/env';
import type { Logger } from './lib/logger';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { healthRouter } from './modules/health/routes';

export interface AppDeps {
  config: Env;
  logger: Logger;
  checkDb: () => Promise<boolean>;
}

export function createApp({ config, logger, checkDb }: AppDeps) {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY ? 1 : false);

  app.use(helmet());
  app.use(cors({ origin: config.WEB_ORIGIN, credentials: true }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(
    pinoHttp({
      logger,
      // Never log request/response bodies - they contain financial data.
      autoLogging: { ignore: (req) => req.url === '/api/v1/health' },
    }),
  );

  const api = Router();
  api.use('/health', healthRouter(checkDb));
  // Feature routers are mounted here as they are built (auth, accounts, transactions, loans, ...).
  app.use('/api/v1', api);

  app.use(notFoundHandler);
  app.use(errorHandler(logger));

  return app;
}
