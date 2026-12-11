import test from 'node:test';
import assert from 'node:assert/strict';
import * as schema from '../db/schema.js';
import { accessPolicy, AccessDenied, sanitizeMutation } from '../functions/_access-policy.js';
import { timingSafeEqualStr } from '../functions/_auth-security.js';
import { normalizeAndValidatePlate, validateMutationPayload } from '../functions/_input-validation.js';
import {
  parseCookieHeader,
  extractSessionAuth,
  buildSessionCookieHeader,
  buildClearSessionCookieHeader,
  isSafeMutationFromBrowser,
} from '../functions/_session-cookie.js';
import { escapeHtml, safeImageUrl } from '../artifacts/praticosys/src/utils/htmlEscape.js';

function createFakeDb(fixtures: Record<string, any[]>) {
  return {
    select() {
      return {
        from(table: any) {
          if (table === schema.examSchedules) return Promise.resolve(fixtures.schedules ?? []);
          if (table === schema.instructors) return Promise.resolve(fixtures.instructors ?? []);
          if (table === schema.drivingSchools) return Promise.resolve(fixtures.schools ?? []);
          if (table === schema.examiners) return Promise.resolve(fixtures.examiners ?? []);
          if (table === schema.cnhbrasilRequests) return Promise.resolve(fixtures.cnh ?? []);
          if (table === schema.cfcRequests) return Promise.resolve(fixtures.cfc ?? []);
          if (table === schema.pcdRequests) return Promise.resolve(fixtures.pcd ?? []);
          if (table === schema.cfcScheduleSlots) return Promise.resolve(fixtures.cfcSlots ?? []);
          if (table === schema.pcdScheduleSlots) return Promise.resolve(fixtures.pcdSlots ?? []);
          if (table === schema.bancaResults) return Promise.resolve(fixtures.bancaResults ?? []);
          if (table === schema.cities) return Promise.resolve(fixtures.cities ?? []);
          return Promise.resolve([]);
        },
      };
    },
  };
}

test('htmlEscape escapes script tags, quotes, and dangerous image URLs', () => {
  const payload = `<img src=x onerror="alert('xss')" data-k=\`1\`>&`;
  const escaped = escapeHtml(payload);
  assert.equal(escaped.includes('<'), false);
  assert.equal(escaped.includes('>'), false);
  assert.equal(escaped.includes('"'), false);
  assert.equal(escaped.includes("'"), false);
  assert.equal(escaped.includes('`'), false);
  assert.ok(escaped.includes('&lt;img') && escaped.includes('&amp;'));

  assert.equal(safeImageUrl('javascript:alert(1)'), '');
  assert.equal(safeImageUrl('data:text/html,<script>alert(1)</script>'), '');
  assert.equal(safeImageUrl('//evil.example.com/a.png'), '');
  assert.equal(safeImageUrl('https://praticosys.com.br/logo.png'), 'https://praticosys.com.br/logo.png');
  assert.equal(safeImageUrl('/assets/logo.png'), '/assets/logo.png');
  assert.equal(safeImageUrl('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
});

test('timingSafeEqualStr enforces exact equality without empty-string bypass', () => {
  assert.equal(timingSafeEqualStr('segredo-forte-123', 'segredo-forte-123'), true);
  assert.equal(timingSafeEqualStr('segredo-forte-123', 'segredo-forte-124'), false);
  assert.equal(timingSafeEqualStr('segredo', 'segredo-maior'), false);
  assert.equal(timingSafeEqualStr('', ''), false);
  assert.equal(timingSafeEqualStr(null, 'abc'), false);
  assert.equal(timingSafeEqualStr(undefined, undefined), false);
});

test('normalizeAndValidatePlate accepts valid BR/Mercosul plates and rejects injection/SSRF input', () => {
  assert.deepEqual(normalizeAndValidatePlate('abc-1234'), { ok: true, plate: 'ABC1234' });
  assert.deepEqual(normalizeAndValidatePlate('bra2e19'), { ok: true, plate: 'BRA2E19' });
  assert.equal(normalizeAndValidatePlate('169.254.169.254').ok, false);
  assert.equal(normalizeAndValidatePlate('../../etc/passwd').ok, false);
  assert.equal(normalizeAndValidatePlate('ABC123').ok, false);
});

test('validateMutationPayload and sanitizeMutation reject invalid enums, negative numbers, and unsafe URLs', () => {
  assert.equal(validateMutationPayload('requests', { studentName: 'Ana', status: 'WAITING_SCHEDULING', practicalHours: 20 }), null);
  assert.ok(validateMutationPayload('requests', { status: 'INVALID_STATUS' }));
  assert.ok(validateMutationPayload('requests', { practicalHours: -5 }));
  assert.ok(validateMutationPayload('requests', { email: 'not-an-email' }));
  assert.ok(validateMutationPayload('settings', { logoUrl: 'javascript:alert(1)' }));
  assert.ok(validateMutationPayload('exam-locations', { mapsUrl: 'file:///etc/passwd' }));

  assert.throws(
    () => sanitizeMutation('requests', { status: 'INVALID_STATUS' }, schema),
    (err: any) => err instanceof AccessDenied && err.status === 400,
  );
  assert.throws(
    () => sanitizeMutation('requests', { unknownField: 123 }, schema),
    (err: any) => err instanceof AccessDenied && err.status === 400,
  );
  const cleaned = sanitizeMutation('requests', {
    studentName: 'Candidato Teste',
    status: 'IN_ANALYSIS',
    practicalHours: 0,
    vehiclePlate: 'ABC1D23',
  }, schema);
  assert.equal(cleaned.studentName, 'Candidato Teste');
  assert.equal(cleaned.vehiclePlate, 'ABC1D23');
});

test('session cookie helpers build HttpOnly cookies and enforce browser CSRF checks', () => {
  const httpsCookie = buildSessionCookieHeader('tok-123', true);
  assert.ok(httpsCookie.includes('praticosys_session=tok-123'));
  assert.ok(httpsCookie.includes('HttpOnly'));
  assert.ok(httpsCookie.includes('Secure'));
  assert.ok(httpsCookie.includes('SameSite=Lax'));
  assert.equal(httpsCookie.includes('SameSite=None'), false);

  const httpCookie = buildSessionCookieHeader('tok-123', false);
  assert.ok(httpCookie.includes('HttpOnly'));
  assert.ok(httpCookie.includes('SameSite=Lax'));
  assert.equal(httpCookie.includes('Secure'), false);

  const cleared = buildClearSessionCookieHeader(true);
  assert.ok(cleared.includes('Max-Age=0'));

  const parsed = parseCookieHeader('foo=1; praticosys_session=abc%2B123; bar=2');
  assert.equal(parsed.praticosys_session, 'abc+123');

  const reqWithCookie = new Headers({
    cookie: 'praticosys_session=cookie-tok',
    authorization: 'Bearer legacy-tok',
  });
  assert.deepEqual(extractSessionAuth(reqWithCookie), { token: 'cookie-tok', viaCookie: true });

  const reqWithBearerOnly = new Headers({ authorization: 'Bearer bearer-tok' });
  assert.deepEqual(extractSessionAuth(reqWithBearerOnly), { token: 'bearer-tok', viaCookie: false });

  assert.equal(isSafeMutationFromBrowser(new Headers(), 'GET'), true);
  assert.equal(isSafeMutationFromBrowser(new Headers({ 'x-requested-with': 'PraticoSys' }), 'POST'), true);
  assert.equal(isSafeMutationFromBrowser(new Headers({ origin: 'https://praticosys.com.br', host: 'praticosys.com.br' }), 'POST'), true);
  assert.equal(isSafeMutationFromBrowser(new Headers({ origin: 'https://evil.example', host: 'praticosys.com.br' }), 'POST'), false);
  assert.equal(isSafeMutationFromBrowser(new Headers({ 'x-requested-with': 'PraticoSys', origin: 'https://evil.example', host: 'praticosys.com.br' }), 'POST'), false);
  assert.equal(isSafeMutationFromBrowser(new Headers({ host: 'praticosys.com.br' }), 'POST'), false);
});

test('accessPolicy blocks EXAMINER from writing banca-results for an unassociated schoolId', async () => {
  const examiners = [{ id: 'ex-1', name: 'EXAMINADOR 1', categories: ['A', 'B'] }];
  const schools = [
    { id: 'school-a', name: 'CFC A' },
    { id: 'school-b', name: 'CFC B' },
  ];
  const schedules = [{ id: 'banca-1', type: 'COMMON', status: 'OPEN', examinerIds: ['ex-1'] }];
  const cfcSlots = [
    { id: 'slot-a', modulo: 'CFC', examType: 'COMMON', schoolId: 'school-a', scheduleId: 'banca-1', examinerId: 'ex-1', status: 'SCHEDULED' },
  ];
  const db = createFakeDb({ examiners, schools, schedules, cfcSlots });
  const policy = await accessPolicy(db, schema, { id: 'u-ex', role: 'EXAMINER', examinerId: 'ex-1' });

  await policy.authorize('banca-results', 'POST', {
    scheduleId: 'banca-1',
    schoolId: 'school-a',
    category: 'B',
    totalSlots: 10,
    usedSlots: 8,
    approved: 6,
    failed: 2,
    absent: 0,
    cancelled: 0,
  }, {});

  await assert.rejects(
    () => policy.authorize('banca-results', 'POST', {
      scheduleId: 'banca-1',
      schoolId: 'school-b',
      category: 'B',
      totalSlots: 10,
      usedSlots: 8,
      approved: 6,
      failed: 2,
      absent: 0,
      cancelled: 0,
    }, {}),
    AccessDenied,
  );
});

test('accessPolicy blocks INSTRUCTOR from editing finalized (DONE / WAITING_RESULT) requests', async () => {
  const instructors = [{ id: 'inst-1', name: 'INSTRUTOR UM' }];
  const cnh = [
    { id: 'req-done', modulo: 'CNH_BRASIL', examType: 'COMMON', instructor: 'inst-1', status: 'DONE' },
    { id: 'req-wait-res', modulo: 'CNH_BRASIL', examType: 'COMMON', instructor: 'inst-1', status: 'WAITING_RESULT' },
    { id: 'req-wait-sched', modulo: 'CNH_BRASIL', examType: 'COMMON', instructor: 'inst-1', status: 'WAITING_SCHEDULING' },
  ];
  const db = createFakeDb({ instructors, cnh });
  const policy = await accessPolicy(db, schema, { id: 'u-inst', role: 'INSTRUCTOR', instructorId: 'inst-1' });

  await assert.rejects(
    () => policy.authorize('requests', 'PUT', { id: 'req-done', observation: 'alterar' }, {}),
    AccessDenied,
  );
  await assert.rejects(
    () => policy.authorize('requests', 'PUT', { id: 'req-wait-res', observation: 'alterar' }, {}),
    AccessDenied,
  );
  await policy.authorize('requests', 'PUT', { id: 'req-wait-sched', observation: 'ok' }, {});
});
