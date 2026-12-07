// Express session middleware — valida sessão por cookie HttpOnly ou Bearer token e injeta sessionUser.
import { db, users } from '@workspace/db';
import * as schema from '@workspace/db';
import type { Request, Response, NextFunction } from 'express';
import { readSessionUser } from '../../../../functions/_session-user.js';
import { accessPolicy, invalidateAccessGraph, sanitizeMutation, AccessDenied } from '../../../../functions/_access-policy.js';
import { extractSessionAuth, isSafeMutationFromBrowser } from '../../../../functions/_session-cookie.js';
import { writeSecurityEvent } from '../../../../functions/_auth-security.js';

const EXCLUDED = ['/auth', '/verify-otp', '/setup', '/test', '/health', '/session'];

function expressHeaderAccessor(req: Request) {
  return {
    get(name: string) {
      const value = req.headers[name.toLowerCase()];
      return Array.isArray(value) ? value.join('; ') : value ?? null;
    },
  };
}

export async function sessionAuth(req: Request, res: Response, next: NextFunction) {
  if (EXCLUDED.some(p => req.path === p || req.path.startsWith(p + '?'))) {
    return next();
  }

  const headers = expressHeaderAccessor(req);
  const { token, viaCookie } = extractSessionAuth(headers);
  const network = req.ip || req.socket.remoteAddress || 'unknown';
  const route = req.path.replace(/^\//, '').replace(/\/$/, '').toLowerCase();

  if (!token) {
    return res.status(401).json({ error: 'Não autenticado. Faça login novamente.' });
  }

  if (viaCookie && !isSafeMutationFromBrowser(headers, req.method)) {
    await writeSecurityEvent(db, { action: 'CSRF_BLOCKED', route, status: 403, network });
    return res.status(403).json({ error: 'Origem da requisição não autorizada.' });
  }

  try {
    const user = await readSessionUser(db, users, token);
    if (!user) {
      await writeSecurityEvent(db, { action: 'SESSION_INVALID', route, status: 401, network });
      return res.status(401).json({ error: 'Sessão expirada. Faça login novamente.' });
    }
    (req as any).sessionUser = user;
    const policy = await accessPolicy(db, schema, user);
    await policy.authorize(route, req.method, req.body ?? {}, req.query as any);
    // Mutações invalidam o cache do grafo de permissões para a próxima leitura.
    if (!['GET', 'HEAD'].includes(req.method)) invalidateAccessGraph();
    (req as any).authorizedRoute = route;
    if (['POST', 'PUT', 'PATCH'].includes(req.method)) req.body = sanitizeMutation(route, req.body ?? {}, schema);
    const originalJson = res.json.bind(res);
    res.json = ((payload: any) => {
      if (res.statusCode >= 500) return originalJson({ error: 'Não foi possível concluir a operação.' });
      if (res.statusCode >= 400) return originalJson(payload);
      void policy.project(payload, route).then(safe => {
        res.setHeader('Cache-Control', 'no-store');
        originalJson(safe);
      }).catch(() => { res.status(503); originalJson({ error: 'Não foi possível autorizar a resposta.' }); });
      return res;
    }) as any;
    return next();
  } catch (err: any) {
    if (err instanceof AccessDenied) {
      if (err.status === 401 || err.status === 403) {
        await writeSecurityEvent(db, {
          action: 'ACCESS_DENIED',
          route,
          status: err.status,
          actorId: (req as any).sessionUser?.id ?? null,
          actorRole: (req as any).sessionUser?.role ?? null,
          network,
          detail: err.message,
        });
      }
      return res.status(err.status).json({ error: err.message });
    }
    return res.status(503).json({ error: 'Não foi possível verificar as permissões. Tente novamente.' });
  }
}
