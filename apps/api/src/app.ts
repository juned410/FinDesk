import express, { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import type { Env } from './config/env';
import type { Logger } from './lib/logger';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { loadSession, requireAuth, requireJsonForMutations } from './middleware/auth';
import { accountsRouter } from './modules/accounts/routes';
import { createAccountsService } from './modules/accounts/service';
import { authRouter } from './modules/auth/routes';
import { categoriesRouter } from './modules/categories/routes';
import { createCategoriesService } from './modules/categories/service';
import { categoryRulesRouter, importsRouter } from './modules/imports/routes';
import { createImportsService } from './modules/imports/service';
import { transactionsRouter } from './modules/transactions/routes';
import { createTransactionsService } from './modules/transactions/service';
import { createAuthService } from './modules/auth/service';
import { healthRouter } from './modules/health/routes';

export interface AppDeps {
  config: Env;
  logger: Logger;
  checkDb: () => Promise<boolean>;
  db: PrismaClient;
  /** Clock override for tests */
  now?: () => Date;
}

export function createApp({ config, logger, checkDb, db, now }: AppDeps) {
  const app = express();
  const auth = createAuthService({ db, config, now });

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
  api.use(requireJsonForMutations);
  api.use('/health', healthRouter(checkDb));
  api.use(loadSession(auth, config));
  api.use('/auth', authRouter(auth, config));
  // Everything below requires a fully signed-in user (password + 2FA) and a CSRF token.
  api.use(requireAuth);
  // Feature routers (each one is protected by requireAuth above).
  api.use('/accounts', accountsRouter(createAccountsService(db, now)));
  api.use('/categories', categoriesRouter(createCategoriesService(db)));
  const transactions = createTransactionsService(db, now);
  const imports = createImportsService(db, transactions);
  api.use('/transactions', transactionsRouter(transactions));
  api.use('/imports', importsRouter(imports));
  api.use('/category-rules', categoryRulesRouter(imports));
  app.use('/api/v1', api);

  app.use(notFoundHandler);
  app.use(errorHandler(logger));

  return app;
}
