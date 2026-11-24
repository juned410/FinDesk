import { Router } from 'express';

export function healthRouter(checkDb: () => Promise<boolean>): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const dbUp = await checkDb().catch(() => false);
    res.status(dbUp ? 200 : 503).json({
      status: dbUp ? 'ok' : 'degraded',
      database: dbUp ? 'up' : 'down',
      time: new Date().toISOString(),
    });
  });

  return router;
}
