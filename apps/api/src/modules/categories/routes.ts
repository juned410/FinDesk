import { Router } from 'express';
import { CATEGORY_KINDS, CATEGORY_SCOPES } from '@findesk/shared';
import { z } from 'zod';
import { clientInfo } from '../../middleware/auth';
import { parseBody, parseParams, parseQuery } from '../../middleware/validate';
import { idParam } from '../../lib/schemas';
import type { CategoriesService } from './service';

const CreateBody = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(100),
  kind: z.enum(CATEGORY_KINDS),
  scope: z.enum(CATEGORY_SCOPES),
});
const UpdateBody = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  isActive: z.boolean().optional(),
});
const ListQuery = z.object({ includeArchived: z.enum(['true', 'false']).optional() });

export function categoriesRouter(categories: CategoriesService): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const q = parseQuery(ListQuery, req);
    res.json({
      items: await categories.list(req.auth!.user.id, {
        includeArchived: q.includeArchived === 'true',
      }),
    });
  });

  router.post('/', async (req, res) => {
    res
      .status(201)
      .json(
        await categories.create(req.auth!.user.id, parseBody(CreateBody, req), clientInfo(req).ip),
      );
  });

  router.patch('/:id', async (req, res) => {
    const { id } = parseParams(idParam, req);
    res.json(
      await categories.update(
        req.auth!.user.id,
        id,
        parseBody(UpdateBody, req),
        clientInfo(req).ip,
      ),
    );
  });

  return router;
}
