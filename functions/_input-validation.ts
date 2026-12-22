import { z } from 'zod';

export const PLATE_RE = /^[A-Z]{3}[0-9]{4}$|^[A-Z]{3}[0-9][A-Z][0-9]{2}$|^[A-Z]{3}[0-9]{2}[A-Z][0-9]$/;

export function normalizeAndValidatePlate(raw: unknown): { ok: true; plate: string } | { ok: false; error: string } {
  const plate = String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!plate || plate.length < 7) {
    return { ok: false, error: 'Placa inválida.' };
  }
  if (!PLATE_RE.test(plate)) {
    return { ok: false, error: 'Formato de placa inválido.' };
  }
  return { ok: true, plate };
}

const optStr = (max = 500) => z.union([z.string().max(max), z.null()]).optional();
const optBool = () => z.union([z.boolean(), z.null()]).optional();
const optNonNegInt = (max = 10_000) => z.union([z.number().int().min(0).max(max), z.null()]).optional();
const optDateStr = () => z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}/).max(40), z.literal(''), z.null()]).optional();
const optTimeStr = () => z.union([z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/), z.literal(''), z.null()]).optional();
const optEmail = () => z.union([z.string().trim().email().max(254), z.literal(''), z.null()]).optional();

function isSafeMediaOrHttpUrl(val: unknown): boolean {
  if (val === null || val === undefined || val === '') return true;
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/')) return !trimmed.startsWith('//');
  if (/^https?:\/\//i.test(trimmed)) return true;
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(trimmed)) return true;
  return false;
}

function isSafeHttpUrl(val: unknown): boolean {
  if (val === null || val === undefined || val === '') return true;
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed) return true;
  return /^https?:\/\//i.test(trimmed);
}

const requestStatuses = ['IN_ANALYSIS', 'WAITING_SCHEDULING', 'WAITING_CONFIRMATION', 'SCHEDULED', 'WAITING_RESULT', 'RETEST', 'DONE', 'CANCELLED'] as const;
const userRoles = ['ADMIN', 'SUPERVISOR', 'OPERATOR', 'CONSULTANT', 'SCHOOL', 'EXAMINER', 'INSTRUCTOR'] as const;
const scheduleStatuses = ['OPEN', 'CLOSED', 'CONCLUDED', 'CANCELLED'] as const;

const requestSchema = z.object({
  id: optStr(120),
  studentName: optStr(200),
  socialName: optStr(200),
  cpf: optStr(32),
  phone: optStr(40),
  email: optEmail(),
  address: optStr(500),
  city: optStr(120),
  requestType: z.union([z.enum(['FIXA', 'EXTRA', 'REPOSICAO']), z.null()]).optional(),
  examType: z.union([z.enum(['COMMON', 'PCD']), z.literal(''), z.null()]).optional(),
  intendedCategory: optStr(40),
  source: optStr(40),
  schoolId: optStr(120),
  paidFee: optBool(),
  completedPracticalCourse: optBool(),
  practicalHours: optNonNegInt(1_000),
  hasVehicle: optBool(),
  cnhRestriction: optStr(200),
  instructor: optStr(300),
  vehiclePlate: optStr(20),
  disabilityType: optStr(300),
  specialNeeds: optStr(1_000),
  status: z.union([z.enum(requestStatuses), z.null()]).optional(),
  result: z.union([z.enum(['APTO', 'INAPTO', 'FALTOU', 'CANCELADO']), z.literal(''), z.null()]).optional(),
  scheduleId: optStr(120),
  scheduledDate: optDateStr(),
  scheduledTime: optTimeStr(),
  scheduledCategory: optStr(40),
  examinerId: optStr(120),
  attendanceConfirmed: optBool(),
  examinerCompleted: optBool(),
  cancellationReason: optStr(1_000),
  observation: optStr(2_000),
  categoryQuantities: z.union([z.record(z.string().max(20), z.number().int().min(0).max(500)), z.null()]).optional(),
  examHistory: z.union([z.array(z.any()).max(200), z.null()]).optional(),
  queueUpdatedAt: z.union([z.string().max(64), z.date(), z.null()]).optional(),
  checklistVehicle: optBool(),
  practicalCourseInserted: optBool(),
  taxaPaga: optBool(),
  scheduledBy: optStr(200),
  modulo: z.union([z.enum(['CNH_BRASIL', 'CFC', 'PCD']), z.null()]).optional(),
  semDuploComando: optBool(),
  rowColor: optStr(40),
  examModalityA: z.union([z.enum(['STANDARD', 'PCD', 'REABILITACAO']), z.null()]).optional(),
  examModalityB: z.union([z.enum(['STANDARD', 'PCD', 'REABILITACAO']), z.null()]).optional(),
  confirmedEdit: optBool(),
  extraEdit: optBool(),
  examGroup: optStr(40),
  registerInterest: optBool(),
  removeInterest: optBool(),
}).passthrough();

const scheduleSlotSchema = z.object({
  id: optStr(120),
  schoolId: optStr(120),
  examType: z.union([z.enum(['COMMON', 'PCD']), z.literal(''), z.null()]).optional(),
  requestType: z.union([z.enum(['FIXA', 'EXTRA', 'REPOSICAO']), z.null()]).optional(),
  intendedCategory: optStr(40),
  scheduledDate: optDateStr(),
  scheduledTime: optTimeStr(),
  examinerId: optStr(120),
  scheduleId: optStr(120),
  scheduledCategory: optStr(40),
  status: z.union([z.enum(requestStatuses), z.null()]).optional(),
  attendanceConfirmed: optBool(),
  cancellationReason: optStr(1_000),
  observation: optStr(2_000),
  categoryQuantities: z.union([z.record(z.string().max(20), z.number().int().min(0).max(500)), z.null()]).optional(),
  confirmedEdit: optBool(),
  extraEdit: optBool(),
  examGroup: optStr(40),
}).passthrough();

const userSchema = z.object({
  id: optStr(120),
  name: optStr(200),
  login: optStr(120),
  password: optStr(200),
  role: z.enum(userRoles).optional(),
  schoolId: optStr(120),
  examinerId: optStr(120),
  instructorId: optStr(120),
  allowedModules: z.union([z.array(z.string().max(40)).max(20), z.null()]).optional(),
  allowedLocationIds: z.union([z.array(z.string().max(120)).max(200), z.null()]).optional(),
  allowedCadastroTabs: z.union([z.array(z.string().max(40)).max(20), z.null()]).optional(),
  email: optEmail(),
  phone: optStr(40),
  twoFactorEnabled: optBool(),
  forcePasswordChange: optBool(),
  confirmSessionRevocation: optBool(),
}).passthrough();

const citySchema = z.object({
  id: optStr(120),
  name: z.string().trim().min(1).max(120),
}).passthrough();

const blockedDateSchema = z.object({
  id: optStr(120),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}/).max(40),
  description: optStr(500),
  holiday: optBool(),
}).passthrough();

const scheduleSchema = z.object({
  id: optStr(120),
  code: optStr(40),
  date: optDateStr(),
  time: optTimeStr(),
  examinerIds: z.union([z.array(z.string().max(120)).max(20), z.null()]).optional(),
  maxSlotsA: optNonNegInt(500),
  maxSlotsB: optNonNegInt(500),
  type: z.union([z.enum(['COMMON', 'PCD']), z.null()]).optional(),
  status: z.union([z.enum(scheduleStatuses), z.null()]).optional(),
  cancellationReason: optStr(1_000),
  locationId: optStr(120),
  sourceSchoolId: optStr(120),
}).passthrough();

const settingsSchema = z.object({
  agencyName: optStr(200),
  agencyAddress: optStr(500),
  logoUrl: z.union([
    z.string().max(2_500_000).refine(isSafeMediaOrHttpUrl, 'URL de logotipo inválida.'),
    z.null(),
  ]).optional(),
  maintenanceMode: optBool(),
  minDaysForScheduling: optNonNegInt(365),
  maxDailySlots: optNonNegInt(5_000),
  defaultMaxSlotsA: optNonNegInt(500),
  defaultMaxSlotsB: optNonNegInt(500),
  defaultMaxSlotsMudanca: optNonNegInt(500),
  whatsappMessageTemplate: optStr(4_000),
  cfcWhatsappMessageTemplate: optStr(4_000),
  defaultExamAddress: optStr(500),
  defaultExamAddressLink: z.union([
    z.string().max(1_000).refine(isSafeHttpUrl, 'Link do endereço padrão inválido.'),
    z.null(),
  ]).optional(),
  pcdExamName: optStr(200),
  pcdDefaultExamAddress: optStr(500),
  pcdDefaultExamAddressLink: z.union([
    z.string().max(1_000).refine(isSafeHttpUrl, 'Link PCD padrão inválido.'),
    z.null(),
  ]).optional(),
  blockWeekends: optBool(),
  cnhCpfAutofillEnabled: optBool(),
  riskAreaKey: optStr(200),
}).passthrough();

const examLocationSchema = z.object({
  id: optStr(120),
  cityId: z.string().trim().min(1).max(120).optional(),
  address: optStr(500),
  mapsUrl: z.union([
    z.string().max(1_000).refine(isSafeHttpUrl, 'URL do Maps inválida.'),
    z.null(),
  ]).optional(),
  regionsServed: z.union([z.array(z.string().max(120)).max(200), z.null()]).optional(),
}).passthrough();

const schoolSchema = z.object({
  id: optStr(120),
  name: optStr(200),
  phone: optStr(40),
  email: optEmail(),
  address: optStr(500),
  city: optStr(120),
  services: z.union([z.array(z.string().max(20)).max(20), z.null()]).optional(),
  doNotCreateUser: optBool(),
  examRotation: optBool(),
  cnhBrasilProfile: optBool(),
}).passthrough();

const examinerSchema = z.object({
  id: optStr(120),
  name: optStr(200),
  registrationNumber: optStr(80),
  canExamCommon: optBool(),
  canExamPCD: optBool(),
  categories: z.union([z.array(z.string().max(20)).max(20), z.null()]).optional(),
  defaultMaxSlotsA: optNonNegInt(500),
  defaultMaxSlotsB: optNonNegInt(500),
  defaultMaxSlotsMudanca: optNonNegInt(500),
  examRotation: optBool(),
}).passthrough();

const instructorSchema = z.object({
  id: optStr(120),
  name: optStr(200),
  cpf: optStr(32),
  phone: optStr(40),
  category: optStr(20),
  plate: optStr(20),
  vehicles: z.union([z.array(z.object({
    id: optStr(120),
    type: z.enum(['CAR', 'MOTO']).optional(),
    brand: optStr(100),
    model: optStr(100),
    plate: optStr(40),
    active: optBool(),
    transmission: z.union([z.enum(['AUTOMATICA', 'MANUAL']), z.literal(''), z.null()]).optional(),
    duploComando: optBool(),
    procuracao: optBool(),
    anoFabricacao: z.union([z.string().max(10), z.number().int().min(1900).max(2100), z.null()]).optional(),
  }).passthrough()).max(50), z.null()]).optional(),
}).passthrough();

const bancaResultSchema = z.object({
  id: optStr(120),
  scheduleId: z.string().trim().min(1).max(120),
  schoolId: z.string().trim().min(1).max(120),
  category: z.string().trim().min(1).max(40),
  totalSlots: optNonNegInt(1_000),
  usedSlots: optNonNegInt(1_000),
  approved: optNonNegInt(1_000),
  failed: optNonNegInt(1_000),
  absent: optNonNegInt(1_000),
  cancelled: optNonNegInt(1_000),
  modulo: z.union([z.enum(['CNH_BRASIL', 'CFC', 'PCD']), z.null()]).optional(),
}).passthrough();

const ROUTE_SCHEMAS: Record<string, z.ZodTypeAny> = {
  requests: requestSchema,
  'schedule-slots': scheduleSlotSchema,
  users: userSchema,
  'users/reset-password': userSchema,
  cities: citySchema,
  'blocked-dates': blockedDateSchema,
  schedules: scheduleSchema,
  settings: settingsSchema,
  'exam-locations': examLocationSchema,
  schools: schoolSchema,
  examiners: examinerSchema,
  instructors: instructorSchema,
  'banca-results': bancaResultSchema,
};

export function validateMutationPayload(route: string, body: Record<string, unknown>): string | null {
  const schema = ROUTE_SCHEMAS[route];
  if (!schema) return null;
  const parsed = schema.safeParse(body);
  if (parsed.success) return null;
  const first = parsed.error.issues[0];
  if (first?.message && first.message !== 'Invalid input') {
    const field = first.path.length ? `${first.path.join('.')}: ` : '';
    return `Dados inválidos (${field}${first.message}).`;
  }
  return 'Formato de dados inválido para esta operação.';
}

const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateUserRequiredFields(input: {
  mode: 'create' | 'update';
  payload: Record<string, any>;
  existingUser?: Record<string, any> | null;
  examLocationsCount: number;
}): string | null {
  const { mode, payload, existingUser, examLocationsCount } = input;
  const isProfileMutation =
    mode === 'create' ||
    ['name', 'login', 'role', 'email', 'allowedModules', 'allowedLocationIds'].some(k =>
      Object.prototype.hasOwnProperty.call(payload, k),
    );
  if (!isProfileMutation) return null;

  const effectiveName = String(
    Object.prototype.hasOwnProperty.call(payload, 'name') ? payload.name : existingUser?.name ?? '',
  ).trim();
  if (!effectiveName) return 'O campo Nome Completo é obrigatório.';

  const effectiveLogin = String(
    Object.prototype.hasOwnProperty.call(payload, 'login') ? payload.login : existingUser?.login ?? '',
  ).trim();
  if (!effectiveLogin) return 'O campo Login (Usuário) é obrigatório.';

  const effectiveRole = String(
    Object.prototype.hasOwnProperty.call(payload, 'role') ? payload.role : existingUser?.role ?? '',
  ).trim();
  if (!effectiveRole) return 'O campo Função é obrigatório.';

  const hasEmailProp = Object.prototype.hasOwnProperty.call(payload, 'email');
  const effectiveEmail = String(hasEmailProp ? payload.email : existingUser?.email ?? '').trim();
  if (hasEmailProp || effectiveRole !== 'SCHOOL') {
    if (!effectiveEmail) return 'O campo E-mail é obrigatório.';
    if (!SIMPLE_EMAIL_RE.test(effectiveEmail)) return 'Informe um E-mail válido.';
  }

  if (effectiveRole === 'OPERATOR' || effectiveRole === 'SUPERVISOR') {
    const rawMods = Object.prototype.hasOwnProperty.call(payload, 'allowedModules')
      ? payload.allowedModules
      : existingUser?.allowedModules;
    const modules = Array.isArray(rawMods) ? rawMods.filter(Boolean) : [];
    if (modules.length === 0) {
      return 'Selecione ao menos um checkbox em Módulos Permitidos.';
    }

    if (modules.includes('cnh') && examLocationsCount > 0) {
      const rawLocs = Object.prototype.hasOwnProperty.call(payload, 'allowedLocationIds')
        ? payload.allowedLocationIds
        : existingUser?.allowedLocationIds;
      const locs = Array.isArray(rawLocs) ? rawLocs.filter(Boolean) : [];
      if (locs.length === 0) {
        return 'Selecione ao menos um checkbox em Locais de Acesso — CNH do Brasil.';
      }
    }
  }

  return null;
}
