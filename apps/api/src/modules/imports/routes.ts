import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { badRequest } from '../../lib/errors';
import { idParam, scopeSchema } from '../../lib/schemas';
import { clientInfo } from '../../middleware/auth';
import { parseBody, parseParams } from '../../middleware/validate';
import { DATE_FORMATS } from './parse';
import type { ImportsService } from './service';

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED = /\.(csv|txt|xls|xlsx)$/i;

// Kept in memory only - statements are parsed and never written to disk.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 10 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED.test(file.originalname)) cb(null, true);
    else cb(badRequest('Upload a CSV, XLS or XLSX statement'));
  },
});

const column = z.string().trim().min(1).max(100);
const MappingSchema = z.object({
  headerRow: z.coerce.number().int().min(1).max(200),
  dateColumn: column,
  dateFormat: z.enum(DATE_FORMATS),
  descriptionColumn: column,
  amountMode: z.enum(['DEBIT_CREDIT', 'SIGNED', 'AMOUNT_WITH_TYPE']),
  debitColumn: column.nullable(),
  creditColumn: column.nullable(),
  amountColumn: column.nullable(),
  typeColumn: column.nullable(),
  balanceColumn: column.nullable(),
  referenceColumn: column.nullable(),
});

const PreviewFields = z.object({
  accountId: z.coerce.number().int().positive(),
  mapping: z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (!v) return undefined;
      try {
        return MappingSchema.parse(JSON.parse(v));
      } catch {
        ctx.addIssue({ code: 'custom', message: 'Column choices are invalid' });
        return z.NEVER;
      }
    }),
});

const CommitBody = z.object({
  rows: z
    .array(
      z.object({
        rowId: z.number().int().positive(),
        kind: z.enum(['INCOME', 'EXPENSE', 'TRANSFER']),
        categoryId: z.number().int().positive().nullable(),
        scope: scopeSchema,
        otherAccountId: z.number().int().positive().nullable(),
        remember: z.boolean().default(false),
      }),
    )
    .max(5000),
});

export function importsRouter(imports: ImportsService): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    res.json({ items: await imports.list(req.auth!.user.id) });
  });

  router.post('/preview', upload.single('file'), async (req, res) => {
    if (!req.file) throw badRequest('Choose a statement file');
    const fields = PreviewFields.parse(req.body);
    res.status(201).json(
      await imports.preview(req.auth!.user.id, {
        accountId: fields.accountId,
        fileName: req.file.originalname,
        buffer: req.file.buffer,
        mapping: fields.mapping,
      }),
    );
  });

  router.get('/:id', async (req, res) => {
    const { id } = parseParams(idParam, req);
    res.json(await imports.batchView(req.auth!.user.id, id));
  });

  router.post('/:id/commit', async (req, res) => {
    const { id } = parseParams(idParam, req);
    const { rows } = parseBody(CommitBody, req);
    res.json(await imports.commit(req.auth!.user.id, id, rows, clientInfo(req).ip));
  });

  router.post('/:id/cancel', async (req, res) => {
    const { id } = parseParams(idParam, req);
    await imports.cancel(req.auth!.user.id, id);
    res.status(204).end();
  });

  return router;
}

export function categoryRulesRouter(imports: ImportsService): Router {
  const router = Router();
  router.get('/', async (req, res) => {
    res.json({ items: await imports.listRules(req.auth!.user.id) });
  });
  router.patch('/:id', async (req, res) => {
    const { id } = parseParams(idParam, req);
    const { isActive } = parseBody(z.object({ isActive: z.boolean() }), req);
    await imports.setRuleActive(req.auth!.user.id, id, isActive);
    res.status(204).end();
  });
  return router;
}
