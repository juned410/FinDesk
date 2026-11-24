import { Router } from 'express';
import { FINANCIAL_ACCOUNT_KINDS } from '@findesk/shared';
import { z } from 'zod';
import { clientInfo } from '../../middleware/auth';
import { parseBody, parseParams, parseQuery } from '../../middleware/validate';
import { idParam, isoDate, moneyString, optionalText, scopeSchema } from '../../lib/schemas';
import type { AccountsService } from './service';

const last4 = z
  .string()
  .trim()
  .regex(/^\d{4}$/, 'Enter only the last 4 digits')
  .nullish()
  .or(z.literal('').transform(() => null))
  .transform((v) => v ?? null);

const ifsc = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'IFSC looks like HDFC0001234')
  .nullish()
  .or(z.literal('').transform(() => null))
  .transform((v) => v ?? null);

const CreateBody = z.object({
  kind: z.enum(FINANCIAL_ACCOUNT_KINDS),
  name: z.string().trim().min(1, 'Enter a name').max(100),
  institution: optionalText(100),
  last4,
  ifsc,
  scope: scopeSchema,
  openingBalance: moneyString.default('0'),
  openingDate: isoDate,
  notes: optionalText(500),
});

const UpdateBody = z
  .object({
    name: z.string().trim().min(1).max(100),
    institution: optionalText(100),
    last4,
    ifsc,
    openingBalance: moneyString,
    openingDate: isoDate,
    notes: optionalText(500),
  })
  .partial();

const ListQuery = z.object({ includeClosed: z.enum(['true', 'false']).optional() });

export function accountsRouter(accounts: AccountsService): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const q = parseQuery(ListQuery, req);
    res.json({
      items: await accounts.list(req.auth!.user.id, { includeClosed: q.includeClosed === 'true' }),
    });
  });

  router.post('/', async (req, res) => {
    const body = parseBody(CreateBody, req);
    res.status(201).json(await accounts.create(req.auth!.user.id, body, clientInfo(req).ip));
  });

  router.get('/:id', async (req, res) => {
    const { id } = parseParams(idParam, req);
    res.json(await accounts.get(req.auth!.user.id, id));
  });

  router.patch('/:id', async (req, res) => {
    const { id } = parseParams(idParam, req);
    const body = parseBody(UpdateBody, req);
    res.json(await accounts.update(req.auth!.user.id, id, body, clientInfo(req).ip));
  });

  router.post('/:id/close', async (req, res) => {
    const { id } = parseParams(idParam, req);
    res.json(await accounts.setActive(req.auth!.user.id, id, false, clientInfo(req).ip));
  });

  router.post('/:id/reopen', async (req, res) => {
    const { id } = parseParams(idParam, req);
    res.json(await accounts.setActive(req.auth!.user.id, id, true, clientInfo(req).ip));
  });

  return router;
}
