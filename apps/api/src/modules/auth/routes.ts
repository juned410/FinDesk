import { Router, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import QRCode from 'qrcode';
import { z } from 'zod';
import type { Env } from '../../config/env';
import {
  clearSessionCookie,
  clientInfo,
  requireAuth,
  requireSession,
  setSessionCookie,
} from '../../middleware/auth';
import { parseBody, parseParams } from '../../middleware/validate';
import { passwordSchema } from './password';
import type { AuthContext, AuthService, IssuedSession } from './service';

const emailSchema = z.string().trim().toLowerCase().email('Enter a valid email').max(320);
const codeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Enter the 6-digit code');

const SetupBody = z.object({
  email: emailSchema,
  displayName: z.string().trim().min(1, 'Enter your name').max(100),
  password: passwordSchema,
});
const LoginBody = z.object({ email: emailSchema, password: z.string().min(1).max(128) });
const CodeBody = z.object({ code: codeSchema });
const ChangePasswordBody = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
  code: codeSchema,
});
const SessionParams = z.object({ id: z.string().regex(/^[0-9a-f]{64}$/) });

export const authView = (ctx: AuthContext) => ({
  state: ctx.state,
  user: { email: ctx.user.email, displayName: ctx.user.displayName },
  csrfToken: ctx.csrfToken,
  expiresAt: ctx.expiresAt.toISOString(),
});

export function authRouter(auth: AuthService, config: Env): Router {
  const router = Router();

  // Per-IP throttle on endpoints that check secrets; per-account lockout is in the service.
  const limiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => config.NODE_ENV === 'test',
    handler: (_req, res) => {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many attempts. Wait a few minutes.' },
      });
    },
  });

  const sendSession = (res: Response, issued: IssuedSession, status = 200) => {
    setSessionCookie(res, config, issued.token, issued.context.expiresAt);
    res.status(status).json(authView(issued.context));
  };

  router.get('/status', async (_req, res) => {
    res.json({ setupRequired: await auth.isSetupRequired() });
  });

  router.post('/setup', limiter, async (req, res) => {
    const body = parseBody(SetupBody, req);
    sendSession(res, await auth.setupOwner(body, clientInfo(req)), 201);
  });

  router.post('/login', limiter, async (req, res) => {
    const body = parseBody(LoginBody, req);
    // Starting a new login abandons any session this browser already had.
    if (req.auth) await auth.logout(req.auth, clientInfo(req));
    sendSession(res, await auth.login(body, clientInfo(req)));
  });

  router.get('/me', requireSession, (req, res) => {
    res.json(authView(req.auth!));
  });

  router.post('/2fa/verify', limiter, requireSession, async (req, res) => {
    const { code } = parseBody(CodeBody, req);
    sendSession(res, await auth.verifyTotpLogin(req.auth!, code, clientInfo(req)));
  });

  router.post('/2fa/setup', requireSession, async (req, res) => {
    const { secret, otpauthUrl } = await auth.beginTotpSetup(req.auth!);
    const qrDataUrl = await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 240 });
    res.json({ secret, otpauthUrl, qrDataUrl });
  });

  router.post('/2fa/enable', limiter, requireSession, async (req, res) => {
    const { code } = parseBody(CodeBody, req);
    sendSession(res, await auth.enableTotp(req.auth!, code, clientInfo(req)));
  });

  router.post('/logout', requireSession, async (req, res) => {
    await auth.logout(req.auth!, clientInfo(req));
    clearSessionCookie(res, config);
    res.status(204).end();
  });

  router.post('/logout-all', requireAuth, async (req, res) => {
    await auth.logoutAll(req.auth!, clientInfo(req));
    clearSessionCookie(res, config);
    res.status(204).end();
  });

  router.get('/sessions', requireAuth, async (req, res) => {
    res.json({ items: await auth.listSessions(req.auth!) });
  });

  router.post('/sessions/:id/revoke', requireAuth, async (req, res) => {
    const { id } = parseParams(SessionParams, req);
    await auth.revokeSession(req.auth!, id, clientInfo(req));
    res.status(204).end();
  });

  router.post('/change-password', limiter, requireAuth, async (req, res) => {
    const body = parseBody(ChangePasswordBody, req);
    await auth.changePassword(req.auth!, body, clientInfo(req));
    res.status(204).end();
  });

  return router;
}
