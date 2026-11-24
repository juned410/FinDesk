import type { CookieOptions, Request, RequestHandler, Response } from 'express';
import type { Env } from '../config/env';
import { safeEqual } from '../lib/crypto';
import { AppError, forbidden, unauthorized } from '../lib/errors';
import type { AuthContext, AuthService, ClientInfo } from '../modules/auth/service';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

/** `__Host-` cookies must be Secure, path=/ and have no Domain - the strictest cookie scope. */
export const sessionCookieName = (config: Pick<Env, 'NODE_ENV'>) =>
  config.NODE_ENV === 'production' ? '__Host-fd_sid' : 'fd_sid';

export function sessionCookieOptions(config: Pick<Env, 'NODE_ENV'>, expires: Date): CookieOptions {
  return {
    httpOnly: true,
    secure: config.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    expires,
  };
}

export function setSessionCookie(
  res: Response,
  config: Pick<Env, 'NODE_ENV'>,
  token: string,
  expires: Date,
) {
  res.cookie(sessionCookieName(config), token, sessionCookieOptions(config, expires));
}

export function clearSessionCookie(res: Response, config: Pick<Env, 'NODE_ENV'>) {
  const { expires: _e, ...opts } = sessionCookieOptions(config, new Date(0));
  res.clearCookie(sessionCookieName(config), opts);
}

export const clientInfo = (req: Request): ClientInfo => ({
  ip: req.ip ?? null,
  userAgent: req.get('user-agent') ?? null,
});

/** Attaches req.auth when the request carries a valid session cookie. Never rejects. */
export function loadSession(auth: AuthService, config: Pick<Env, 'NODE_ENV'>): RequestHandler {
  return async (req, _res, next) => {
    const token = (req.cookies as Record<string, string | undefined> | undefined)?.[
      sessionCookieName(config)
    ];
    req.auth = (await auth.resolveSession(token)) ?? undefined;
    next();
  };
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Cross-site request protection for state-changing requests:
 * 1. they must be JSON - HTML forms on other sites cannot send application/json, and a
 *    cross-origin fetch with it needs a CORS preflight that our CORS policy refuses;
 * 2. requests made with a session must also echo the per-session CSRF token header.
 */
export const requireJsonForMutations: RequestHandler = (req, _res, next) => {
  // Multipart is allowed for file uploads: those routes need a session, so the CSRF header
  // check below still applies, and a cross-site form cannot set that header.
  if (MUTATING.has(req.method) && !req.is('application/json') && !req.is('multipart/form-data')) {
    next(new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Requests must be sent as JSON'));
    return;
  }
  next();
};

function checkCsrf(req: Request, ctx: AuthContext) {
  if (!MUTATING.has(req.method)) return;
  const sent = req.get('x-csrf-token') ?? '';
  if (!safeEqual(sent, ctx.csrfToken))
    throw forbidden('Security token missing or expired. Reload the page.');
}

/** Any session, including half-authenticated ones (between password and 2FA). */
export const requireSession: RequestHandler = (req, _res, next) => {
  if (!req.auth) return next(unauthorized());
  checkCsrf(req, req.auth);
  next();
};

/** Fully authenticated (password + 2FA). */
export const requireAuth: RequestHandler = (req, _res, next) => {
  if (!req.auth) return next(unauthorized());
  if (req.auth.state !== 'AUTHENTICATED') {
    return next(new AppError(401, req.auth.state, 'Finish signing in with your 2FA code'));
  }
  checkCsrf(req, req.auth);
  next();
};
