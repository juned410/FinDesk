import { Router } from 'express';
import { PAYMENT_MODES, SCOPES, TXN_KINDS, TXN_SCOPES } from '@findesk/shared';
import { z } from 'zod';
import { clientInfo } from '../../middleware/auth';
import { parseBody, parseParams, parseQuery } from '../../middleware/validate';
import { idParam, isoDate, optionalText, positiveMoney, scopeSchema } from '../../lib/schemas';
import type { TransactionsService } from './service';

const SplitBody = z.object({
  scope: scopeSchema,
  categoryId: z.coerce.number().int().positive(),
  amount: positiveMoney,
  memo: optionalText(300),
});

const TxnBody = z
  .object({
    kind: z.enum(['INCOME', 'EXPENSE', 'TRANSFER']),
    txnDate: isoDate,
    amount: positiveMoney,
    financialAccountId: z.coerce.number().int().positive(),
    toFinancialAccountId: z.coerce
      .number()
      .int()
      .positive()
      .nullish()
      .transform((v) => v ?? null),
    categoryId: z.coerce
      .number()
      .int()
      .positive()
      .nullish()
      .transform((v) => v ?? null),
    scope: z.enum(TXN_SCOPES).default('PERSONAL'),
    splits: z.array(SplitBody).max(20).default([]),
    paymentMode: z
      .enum(PAYMENT_MODES)
      .nullish()
      .transform((v) => v ?? null),
    counterparty: optionalText(150),
    description: optionalText(500),
    reference: optionalText(100),
    notes: optionalText(1000),
  })
  .superRefine((v, ctx) => {
    if (v.kind === 'TRANSFER') {
      if (!v.toFinancialAccountId) {
        ctx.addIssue({
          code: 'custom',
          path: ['toFinancialAccountId'],
          message: 'Choose the account the money goes to',
        });
      } else if (v.toFinancialAccountId === v.financialAccountId) {
        ctx.addIssue({
          code: 'custom',
          path: ['toFinancialAccountId'],
          message: 'Choose two different accounts',
        });
      }
      if (v.scope === 'SPLIT')
        ctx.addIssue({ code: 'custom', path: ['scope'], message: 'A transfer cannot be split' });
    } else if (v.scope === 'SPLIT') {
      if (v.splits.length < 2)
        ctx.addIssue({
          code: 'custom',
          path: ['splits'],
          message: 'A split needs at least two parts',
        });
    } else if (!v.categoryId) {
      ctx.addIssue({ code: 'custom', path: ['categoryId'], message: 'Choose a category' });
    }
  });

const ListQuery = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  accountId: z.coerce.number().int().positive().optional(),
  categoryId: z.coerce.number().int().positive().optional(),
  kind: z.enum(TXN_KINDS).optional(),
  scope: z.enum(SCOPES).optional(),
  status: z.enum(['ACTIVE', 'REVERSED', 'ALL']).default('ACTIVE'),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

const ReverseBody = z.object({ reason: z.string().trim().max(300).default('') });

export function transactionsRouter(txns: TransactionsService): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    res.json(await txns.list(req.auth!.user.id, parseQuery(ListQuery, req)));
  });

  router.post('/', async (req, res) => {
    res
      .status(201)
      .json(await txns.create(req.auth!.user.id, parseBody(TxnBody, req), clientInfo(req).ip));
  });

  router.get('/:id', async (req, res) => {
    const { id } = parseParams(idParam, req);
    res.json(await txns.get(req.auth!.user.id, id));
  });

  router.put('/:id', async (req, res) => {
    const { id } = parseParams(idParam, req);
    res.json(await txns.update(req.auth!.user.id, id, parseBody(TxnBody, req), clientInfo(req).ip));
  });

  router.post('/:id/reverse', async (req, res) => {
    const { id } = parseParams(idParam, req);
    const { reason } = parseBody(ReverseBody, req);
    res.json(await txns.reverse(req.auth!.user.id, id, reason, clientInfo(req).ip));
  });

  return router;
}
