import { eq } from 'drizzle-orm';
import {
  businessDate,
  isCalendarDate,
  isValidScaleTime,
  normalizeExpiredProvisionalActivation,
  normalizeScaleTime,
  resolveSchoolScaleForDate,
} from './_school-schedule.js';
import {
  isActiveRotationSchool,
  isSystemDateBlockedForRotation,
  syncAllSchoolsRotationSchedules,
} from './_school-rotation.js';
import {
  calculateScheduleStatus,
  isSchoolEligibleForCnhAutoBancas,
  mergePreservedAutoCnhBancaLinks,
  syncCnhRotationBancasOnDb,
  type AutoCnhBancaLink,
} from './_cnh-auto-bancas.js';
import { cnhBancaConflict } from './_cnh-time-conflicts.js';

const dateOnly = (value?: string | null) => String(value ?? '').split('T')[0].trim();

export interface SchoolSyncTables {
  drivingSchools: any;
  examiners: any;
  examSchedules: any;
  cfcScheduleSlots: any;
  cfcRequests: any;
  cnhbrasilRequests: any;
  pcdRequests?: any;
  blockedDates: any;
  systemSettings: any;
}

interface ScaleSlotPair {
  time: string;
  examinerId: string;
}

function buildExaminerResolver(examinerList: any[]) {
  const byId = new Map<string, any>();
  const byNameUpper = new Map<string, any>();
  for (const ex of examinerList ?? []) {
    if (!ex?.id) continue;
    byId.set(String(ex.id), ex);
    const nameUpper = String(ex.name ?? '').trim().toUpperCase();
    if (nameUpper && !byNameUpper.has(nameUpper)) {
      byNameUpper.set(nameUpper, ex);
    }
  }
  const resolveExaminer = (idOrName?: string | null): any | null => {
    const raw = String(idOrName ?? '').trim();
    if (!raw) return null;
    if (byId.has(raw)) return byId.get(raw)!;
    return byNameUpper.get(raw.toUpperCase()) ?? null;
  };
  const resolveExaminerId = (idOrName?: string | null): string => {
    const raw = String(idOrName ?? '').trim();
    if (!raw) return '';
    return resolveExaminer(raw)?.id ?? raw;
  };
  return { resolveExaminer, resolveExaminerId };
}

function resolveExpectedPairsForDate(
  school: any,
  date: string,
  resolveExaminerId: (idOrName?: string | null) => string,
  today: string,
): { kind: 'PAUSED' | 'INACTIVE' | 'WEEKLY_SLOTS' | 'PROVISIONAL_DATES' | 'ROTATION_DATES'; pairs: ScaleSlotPair[] } {
  // Uma Escala Provisória vencida nunca pode zerar a escala da autoescola: sem isso
  // a data esperada vira "nenhuma vaga" e a sincronização apaga as provas já geradas.
  const normalized = normalizeExpiredProvisionalActivation(
    {
      mainSchedule: school?.mainSchedule ?? null,
      provisionalSchedule: school?.provisionalSchedule ?? null,
    },
    today,
  );
  const resolved = resolveSchoolScaleForDate(
    {
      examRotation: Boolean(school?.examRotation),
      mainSchedule: normalized.mainSchedule ?? null,
      provisionalSchedule: normalized.provisionalSchedule ?? null,
    },
    date,
  );
  if (resolved.kind === 'PAUSED' || resolved.kind === 'INACTIVE') {
    return { kind: resolved.kind, pairs: [] };
  }
  if (resolved.kind === 'PROVISIONAL_DATES') {
    return {
      kind: 'PROVISIONAL_DATES',
      pairs: resolved.specificDates
        .filter(s => isValidScaleTime(s.time) && String(s.examiner ?? '').trim() !== '')
        .map(s => ({
          time: normalizeScaleTime(s.time),
          examinerId: resolveExaminerId(s.examiner),
        })),
    };
  }
  if (resolved.kind === 'ROTATION_DATES') {
    const suppressed = Array.isArray(school?.mainSchedule?.suppressedRotationDates)
      ? school.mainSchedule.suppressedRotationDates
      : [];
    if (suppressed.includes(date)) {
      return { kind: 'ROTATION_DATES', pairs: [] };
    }
    return {
      kind: 'ROTATION_DATES',
      pairs: resolved.entries
        .filter(s => isValidScaleTime(s.time) && String(s.examiner ?? '').trim() !== '')
        .map(s => ({
          time: normalizeScaleTime(s.time),
          examinerId: resolveExaminerId(s.examiner),
        })),
    };
  }
  return {
    kind: 'WEEKLY_SLOTS',
    pairs: resolved.slots
      .filter(s => isValidScaleTime(s.time) && String(s.examiner ?? '').trim() !== '')
      .map(s => ({
        time: normalizeScaleTime(s.time),
        examinerId: resolveExaminerId(s.examiner),
      })),
  };
}

function canonicalPairsKey(pairs: ScaleSlotPair[]): string {
  return [...pairs]
    .map(p => `${normalizeScaleTime(p.time)}|${p.examinerId}`)
    .sort()
    .join(';');
}

function canonicalTimesKey(pairs: ScaleSlotPair[]): string {
  return [...pairs]
    .map(p => normalizeScaleTime(p.time))
    .sort()
    .join(';');
}

function resolveRequestReassignment(
  prevPairs: ScaleSlotPair[],
  nextPairs: ScaleSlotPair[],
  reqExaminerId: string,
  reqTime: string,
): { examinerId: string; scheduledTime?: string } | null {
  if (nextPairs.length === 0) return null;
  const normReqTime = normalizeScaleTime(reqTime);

  // Caso 1: Mesmo horário — havia 1 examinador antes e 1 depois neste horário
  const prevAtTime = prevPairs.filter(p => p.time === normReqTime);
  const nextAtTime = nextPairs.filter(p => p.time === normReqTime);
  if (
    prevAtTime.length === 1 &&
    nextAtTime.length === 1 &&
    prevAtTime[0].examinerId === reqExaminerId &&
    nextAtTime[0].examinerId !== reqExaminerId
  ) {
    return { examinerId: nextAtTime[0].examinerId };
  }

  // Caso 2: A escola tem exatamente 1 prova nesta data (antes e depois)
  if (
    prevPairs.length === 1 &&
    nextPairs.length === 1 &&
    prevPairs[0].examinerId === reqExaminerId
  ) {
    const examinerChanged = nextPairs[0].examinerId !== reqExaminerId;
    const timeChanged = nextPairs[0].time !== normReqTime;
    if (examinerChanged || timeChanged) {
      return {
        examinerId: nextPairs[0].examinerId,
        ...(timeChanged ? { scheduledTime: nextPairs[0].time } : {}),
      };
    }
  }

  return null;
}

export async function syncDerivedSchedulesOnSchoolUpdate(
  db: any,
  tables: SchoolSyncTables,
  options: {
    currentSchool: any;
    updatedSchool: any;
    today?: string;
    now?: Date;
  },
): Promise<{
  deletedSlotIds: string[];
  createdSlotIds: string[];
  updatedRequestIds: string[];
  updatedBancaIds: string[];
  deletedBancaIds: string[];
}> {
  const now = options.now ?? new Date();
  const today = options.today && isCalendarDate(options.today) ? options.today : businessDate(now);
  const currentSchool = options.currentSchool;
  const updatedSchool = options.updatedSchool;

  const deletedSlotIds: string[] = [];
  const createdSlotIds: string[] = [];
  const updatedRequestIds: string[] = [];
  const updatedBancaIds: string[] = [];
  const deletedBancaIds: string[] = [];

  if (!updatedSchool?.id) {
    return { deletedSlotIds, createdSlotIds, updatedRequestIds, updatedBancaIds, deletedBancaIds };
  }

  const [examinerRows, schoolSlotsRaw, schoolRequestsRaw] = await Promise.all([
    db.select().from(tables.examiners),
    db.select().from(tables.cfcScheduleSlots).where(eq(tables.cfcScheduleSlots.schoolId, updatedSchool.id)),
    db.select().from(tables.cfcRequests).where(eq(tables.cfcRequests.schoolId, updatedSchool.id)),
  ]);

  const { resolveExaminer, resolveExaminerId } = buildExaminerResolver(examinerRows);

  // ── 1. Sincronizar slots FIXA futuros em vagas_cfc e solicitacoes_cfc ────────
  const futureFixedSlots = (schoolSlotsRaw as any[]).filter(slot => {
    const d = dateOnly(slot?.scheduledDate);
    return (
      slot &&
      isCalendarDate(d) &&
      d >= today &&
      slot.requestType === 'FIXA' &&
      slot.status === 'SCHEDULED'
    );
  });

  const futureFixedRequests = (schoolRequestsRaw as any[]).filter(req => {
    const d = dateOnly(req?.scheduledDate);
    return (
      req &&
      isCalendarDate(d) &&
      d >= today &&
      req.requestType === 'FIXA' &&
      req.status === 'SCHEDULED'
    );
  });

  const datesToCheck = new Set<string>([
    ...futureFixedSlots.map(s => dateOnly(s.scheduledDate)),
    ...futureFixedRequests.map(r => dateOnly(r.scheduledDate)),
  ]);

  const slotsByDate = new Map<string, any[]>();
  for (const slot of futureFixedSlots) {
    const d = dateOnly(slot.scheduledDate);
    const list = slotsByDate.get(d) ?? [];
    list.push(slot);
    slotsByDate.set(d, list);
  }

  const reqsByDate = new Map<string, any[]>();
  for (const req of futureFixedRequests) {
    const d = dateOnly(req.scheduledDate);
    const list = reqsByDate.get(d) ?? [];
    list.push(req);
    reqsByDate.set(d, list);
  }

  const stamp = Date.now();
  for (const date of [...datesToCheck].sort()) {
    const dateSlots = slotsByDate.get(date) ?? [];
    const dateReqs = reqsByDate.get(date) ?? [];
    const prevSpec = resolveExpectedPairsForDate(currentSchool, date, resolveExaminerId, today);
    const nextSpec = resolveExpectedPairsForDate(updatedSchool, date, resolveExaminerId, today);

    // Atualiza solicitações de alunos (solicitacoes_cfc) quando houve troca inequívoca de examinador/horário
    if (dateReqs.length > 0 && canonicalPairsKey(prevSpec.pairs) !== canonicalPairsKey(nextSpec.pairs)) {
      for (const req of dateReqs) {
        const reqExaminerId = resolveExaminerId(req.examinerId);
        const reassignment = resolveRequestReassignment(
          prevSpec.pairs,
          nextSpec.pairs,
          reqExaminerId,
          String(req.scheduledTime ?? ''),
        );
        if (!reassignment) continue;
        await db
          .update(tables.cfcRequests)
          .set({
            examinerId: reassignment.examinerId,
            ...(reassignment.scheduledTime ? { scheduledTime: reassignment.scheduledTime } : {}),
            updatedAt: now,
          })
          .where(eq(tables.cfcRequests.id, req.id));
        updatedRequestIds.push(req.id);
      }
    }

    if (dateSlots.length === 0) continue;

    const existingPairs: ScaleSlotPair[] = dateSlots.map(s => ({
      time: normalizeScaleTime(s.scheduledTime),
      examinerId: resolveExaminerId(s.examinerId),
    }));

    const legacyWeeklyRotationUnchanged =
      Boolean(updatedSchool.examRotation) &&
      nextSpec.kind === 'WEEKLY_SLOTS' &&
      Boolean(currentSchool?.examRotation) &&
      prevSpec.kind === 'WEEKLY_SLOTS' &&
      canonicalTimesKey(prevSpec.pairs) === canonicalTimesKey(nextSpec.pairs) &&
      canonicalTimesKey(existingPairs) === canonicalTimesKey(nextSpec.pairs);

    if (legacyWeeklyRotationUnchanged) {
      continue;
    }

    const needsSlotSync =
      nextSpec.pairs.length === 0 ||
      canonicalPairsKey(existingPairs) !== canonicalPairsKey(nextSpec.pairs) ||
      canonicalPairsKey(prevSpec.pairs) !== canonicalPairsKey(nextSpec.pairs);

    if (!needsSlotSync) continue;

    // Remove os slots antigos daquela data primeiro (evita conflito de trigger no D1 e remove o examinador antigo imediatamente)
    for (const oldSlot of dateSlots) {
      await db.delete(tables.cfcScheduleSlots).where(eq(tables.cfcScheduleSlots.id, oldSlot.id));
      deletedSlotIds.push(oldSlot.id);
    }

    if (nextSpec.pairs.length > 0) {
      const sameDateAllSlots = (await db
        .select()
        .from(tables.cfcScheduleSlots)
        .where(eq(tables.cfcScheduleSlots.scheduledDate, date))) as any[];
      const activeSameDate = sameDateAllSlots.filter(s => s && s.status !== 'CANCELLED');

      const template = dateSlots[0];
      for (let idx = 0; idx < nextSpec.pairs.length; idx++) {
        const pair = nextSpec.pairs[idx];
        const hasTimeConflict = activeSameDate.some(
          b =>
            resolveExaminerId(b.examinerId) === pair.examinerId &&
            normalizeScaleTime(b.scheduledTime) === pair.time,
        );
        if (hasTimeConflict) continue;

        const newId = `auto-fixed:${updatedSchool.id}:${date}:${stamp}:${idx}`;
        const newSlot = {
          id: newId,
          schoolId: updatedSchool.id,
          examType: template?.examType ?? 'COMMON',
          requestType: 'FIXA',
          intendedCategory: template?.intendedCategory ?? 'A,B',
          scheduledDate: date,
          scheduledTime: pair.time,
          examinerId: pair.examinerId,
          scheduleId: template?.scheduleId ?? null,
          scheduledCategory: template?.scheduledCategory ?? null,
          status: 'SCHEDULED',
          attendanceConfirmed: template?.attendanceConfirmed ?? true,
          cancellationReason: null,
          observation: template?.observation ?? '',
          createdAt: now,
          updatedAt: now,
        };
        try {
          await db.insert(tables.cfcScheduleSlots).values(newSlot);
          activeSameDate.push(newSlot);
          createdSlotIds.push(newId);
        } catch {
          // Não aborta o salvamento da autoescola se um examinador estiver no limite diário/conflito no D1
        }
      }
    }
  }

  function findMatchedRotationEntryForBancaLink(
    link: AutoCnhBancaLink,
    bancaDate: string,
    bancaTime: string,
  ): { entry: any | undefined; prevEntry: any | null } {
    const prevEntries: any[] = Array.isArray(currentSchool?.mainSchedule?.rotationEntries)
      ? currentSchool.mainSchedule.rotationEntries
      : [];
    const nextEntries: any[] = Array.isArray(updatedSchool?.mainSchedule?.rotationEntries)
      ? updatedSchool.mainSchedule.rotationEntries
      : [];

    if (link.entryId) {
      const prevById = prevEntries.find(e => e && e.id === link.entryId) ?? null;
      const nextById = nextEntries.find(e => e && e.id === link.entryId);
      if (nextById) {
        return { entry: nextById, prevEntry: prevById };
      }
      if (prevById) {
        // O usuário excluiu esta linha do Cronograma; não reaproveitar outra linha aleatória.
        return { entry: undefined, prevEntry: prevById };
      }
    }

    const prevMatched =
      prevEntries.find(e => e && dateOnly(e.date) === bancaDate && normalizeScaleTime(e.time) === bancaTime) ??
      prevEntries.find(e => e && dateOnly(e.date) === bancaDate) ??
      null;
    if (prevMatched?.id) {
      const nextByPrevId = nextEntries.find(e => e && e.id === prevMatched.id);
      if (nextByPrevId) {
        return { entry: nextByPrevId, prevEntry: prevMatched };
      }
    }

    const fallback =
      nextEntries.find(e => e && dateOnly(e.date) === bancaDate && normalizeScaleTime(e.time) === bancaTime) ??
      nextEntries.find(e => e && dateOnly(e.date) === bancaDate);
    return { entry: fallback, prevEntry: prevMatched };
  }

  // ── 2. Sincronizar bancas CNH auto-criadas vinculadas a esta autoescola ─────
  const rawPrevLinks: AutoCnhBancaLink[] = Array.isArray(currentSchool?.mainSchedule?.autoCnhBancaLinks)
    ? currentSchool.mainSchedule.autoCnhBancaLinks
    : [];
  const rawNextLinks: AutoCnhBancaLink[] = Array.isArray(updatedSchool?.mainSchedule?.autoCnhBancaLinks)
    ? updatedSchool.mainSchedule.autoCnhBancaLinks
    : [];
  const combinedLinks: AutoCnhBancaLink[] = [];
  const seenLinkScheduleIds = new Set<string>();
  for (const link of [...rawNextLinks, ...rawPrevLinks]) {
    if (!link?.scheduleId || seenLinkScheduleIds.has(link.scheduleId)) continue;
    seenLinkScheduleIds.add(link.scheduleId);
    combinedLinks.push(link);
  }

  if (combinedLinks.length > 0) {
    const [allBancasRaw, cnhReqRows, blockedRows, settingsRows] = await Promise.all([
      db.select().from(tables.examSchedules),
      db.select().from(tables.cnhbrasilRequests),
      db.select().from(tables.blockedDates),
      db.select().from(tables.systemSettings),
    ]);

    const allBancas = [...(allBancasRaw as any[])];
    const activeCnhCountBySchedule = new Map<string, number>();
    for (const r of cnhReqRows as any[]) {
      if (!r?.scheduleId || r.status === 'CANCELLED') continue;
      activeCnhCountBySchedule.set(r.scheduleId, (activeCnhCountBySchedule.get(r.scheduleId) ?? 0) + 1);
    }

    const settingsRow = (settingsRows as any[])[0] ?? null;
    const schoolEligible = isSchoolEligibleForCnhAutoBancas(updatedSchool);
    const pausedSet = new Set(
      (Array.isArray(updatedSchool?.mainSchedule?.pausedDates) ? updatedSchool.mainSchedule.pausedDates : []).filter(
        isCalendarDate,
      ),
    );
    const suppressedSet = new Set(
      (Array.isArray(updatedSchool?.mainSchedule?.suppressedRotationDates)
        ? updatedSchool.mainSchedule.suppressedRotationDates
        : []
      ).filter(isCalendarDate),
    );

    const nextLinks: AutoCnhBancaLink[] = [];
    let linksChanged = false;

    for (const link of combinedLinks) {
      const bancaIdx = allBancas.findIndex(b => b?.id === link.scheduleId);
      if (bancaIdx === -1) {
        linksChanged = true;
        continue;
      }
      const banca = allBancas[bancaIdx];
      const bancaDate = dateOnly(banca.date);
      const bancaTime = normalizeScaleTime(banca.time);
      const effectiveStatus = calculateScheduleStatus(bancaDate, bancaTime, banca.status, now);

      if (
        !isCalendarDate(bancaDate) ||
        bancaDate < today ||
        banca.status === 'CANCELLED' ||
        banca.status === 'CONCLUDED' ||
        effectiveStatus === 'CONCLUDED'
      ) {
        nextLinks.push(link);
        continue;
      }

      const activeRequests = activeCnhCountBySchedule.get(banca.id) ?? 0;
      const { entry: matchedEntry, prevEntry } = findMatchedRotationEntryForBancaLink(link, bancaDate, bancaTime);
      const entryDate = matchedEntry ? dateOnly(matchedEntry.date) : '';
      const entryTime = matchedEntry ? normalizeScaleTime(matchedEntry.time) : '';

      const dateIsActive =
        schoolEligible &&
        isCalendarDate(entryDate) &&
        entryDate >= today &&
        !pausedSet.has(entryDate) &&
        !suppressedSet.has(entryDate) &&
        !isSystemDateBlockedForRotation(entryDate, blockedRows, settingsRow).blocked;

      const resolvedEx = matchedEntry && dateIsActive ? resolveExaminer(matchedEntry.examiner) : null;
      const entryValid = Boolean(matchedEntry && dateIsActive && resolvedEx && isValidScaleTime(entryTime));

      if (!entryValid) {
        if (banca.status === 'OPEN' && effectiveStatus === 'OPEN' && activeRequests === 0) {
          await db.delete(tables.examSchedules).where(eq(tables.examSchedules.id, banca.id));
          allBancas.splice(bancaIdx, 1);
          deletedBancaIds.push(banca.id);
          linksChanged = true;
        } else {
          nextLinks.push(link);
        }
        continue;
      }

      const currentExaminerIds: string[] = Array.isArray(banca.examinerIds) ? banca.examinerIds : [];
      const prevExaminerId = prevEntry ? resolveExaminerId(prevEntry.examiner) : '';
      const examinerChangedInEntry = Boolean(prevExaminerId && prevExaminerId !== resolvedEx.id);

      let targetExaminerIds: string[];
      if (currentExaminerIds.length === 1 && currentExaminerIds[0] === resolvedEx.id) {
        targetExaminerIds = currentExaminerIds;
      } else if (
        currentExaminerIds.length > 1 &&
        currentExaminerIds.includes(resolvedEx.id) &&
        !examinerChangedInEntry
      ) {
        targetExaminerIds = currentExaminerIds;
      } else {
        targetExaminerIds = [resolvedEx.id];
      }

      const sameDate = bancaDate === entryDate;
      const sameTime = bancaTime === entryTime;
      const sameExaminer =
        currentExaminerIds.length === targetExaminerIds.length &&
        targetExaminerIds.every((id, idx) => currentExaminerIds[idx] === id);

      if (sameDate && sameTime && sameExaminer) {
        nextLinks.push({
          scheduleId: banca.id,
          date: bancaDate,
          time: bancaTime,
          ...(matchedEntry.id ? { entryId: matchedEntry.id } : {}),
        });
        if (link.entryId !== matchedEntry.id || link.time !== bancaTime || link.date !== bancaDate) {
          linksChanged = true;
        }
        continue;
      }

      if (!sameDate || !sameTime) {
        const conflict = cnhBancaConflict(
          { type: 'COMMON', status: banca.status, date: entryDate, time: entryTime },
          allBancas.filter(b => b.id !== banca.id),
        );
        if (conflict) {
          nextLinks.push(link);
          continue;
        }
      }

      const nextStatus = calculateScheduleStatus(entryDate, entryTime, banca.status, now);
      const bancaUpdate: Record<string, any> = {
        date: entryDate,
        time: entryTime,
        examinerIds: targetExaminerIds,
        status: nextStatus,
      };
      if (activeRequests === 0 && !sameExaminer) {
        bancaUpdate.maxSlotsA = resolvedEx.defaultMaxSlotsA ?? settingsRow?.defaultMaxSlotsA ?? banca.maxSlotsA ?? 10;
        bancaUpdate.maxSlotsB = resolvedEx.defaultMaxSlotsB ?? settingsRow?.defaultMaxSlotsB ?? banca.maxSlotsB ?? 10;
      }

      await db.update(tables.examSchedules).set(bancaUpdate).where(eq(tables.examSchedules.id, banca.id));
      allBancas[bancaIdx] = {
        ...banca,
        ...bancaUpdate,
      };
      updatedBancaIds.push(banca.id);

      if (!sameDate || !sameTime) {
        const reqUpdate: Record<string, any> = {};
        if (!sameDate) reqUpdate.scheduledDate = entryDate;
        if (!sameTime) reqUpdate.scheduledTime = entryTime;
        const reqTables = [tables.cnhbrasilRequests, tables.cfcRequests, tables.pcdRequests].filter(Boolean);
        for (const reqTable of reqTables) {
          await db.update(reqTable).set(reqUpdate).where(eq(reqTable.scheduleId, banca.id));
        }
      }

      nextLinks.push({
        scheduleId: banca.id,
        date: entryDate,
        time: entryTime,
        ...(matchedEntry.id ? { entryId: matchedEntry.id } : {}),
      });
      linksChanged = true;
    }

    if (linksChanged && updatedSchool.mainSchedule && typeof updatedSchool.mainSchedule === 'object') {
      const updatedMainSchedule = {
        ...updatedSchool.mainSchedule,
        autoCnhBancaLinks: nextLinks,
      };
      await db
        .update(tables.drivingSchools)
        .set({ mainSchedule: updatedMainSchedule })
        .where(eq(tables.drivingSchools.id, updatedSchool.id));
      updatedSchool.mainSchedule = updatedMainSchedule;
    }
  }

  return {
    deletedSlotIds,
    createdSlotIds,
    updatedRequestIds,
    updatedBancaIds,
    deletedBancaIds,
  };
}

export function findLinkedBancaConflictOnSchoolUpdate(input: {
  currentSchool: any;
  updatedSchool: any;
  schedules: any[];
  blockedDates?: any[];
  systemSettings?: any;
  today?: string;
  now?: Date;
}): string | null {
  const now = input.now ?? new Date();
  const today = input.today && isCalendarDate(input.today) ? input.today : businessDate(now);
  const currentSchool = input.currentSchool;
  const updatedSchool = input.updatedSchool;
  const schoolEligible = isSchoolEligibleForCnhAutoBancas(updatedSchool);
  if (!schoolEligible) return null;

  const rawPrevLinks: AutoCnhBancaLink[] = Array.isArray(currentSchool?.mainSchedule?.autoCnhBancaLinks)
    ? currentSchool.mainSchedule.autoCnhBancaLinks
    : [];
  const rawNextLinks: AutoCnhBancaLink[] = Array.isArray(updatedSchool?.mainSchedule?.autoCnhBancaLinks)
    ? updatedSchool.mainSchedule.autoCnhBancaLinks
    : [];
  const combinedLinks: AutoCnhBancaLink[] = [];
  const seen = new Set<string>();
  for (const link of [...rawNextLinks, ...rawPrevLinks]) {
    if (!link?.scheduleId || seen.has(link.scheduleId)) continue;
    seen.add(link.scheduleId);
    combinedLinks.push(link);
  }
  if (combinedLinks.length === 0) return null;

  const prevEntries: any[] = Array.isArray(currentSchool?.mainSchedule?.rotationEntries)
    ? currentSchool.mainSchedule.rotationEntries
    : [];
  const nextEntries: any[] = Array.isArray(updatedSchool?.mainSchedule?.rotationEntries)
    ? updatedSchool.mainSchedule.rotationEntries
    : [];
  const pausedSet = new Set(
    (Array.isArray(updatedSchool?.mainSchedule?.pausedDates) ? updatedSchool.mainSchedule.pausedDates : []).filter(
      isCalendarDate,
    ),
  );
  const suppressedSet = new Set(
    (Array.isArray(updatedSchool?.mainSchedule?.suppressedRotationDates)
      ? updatedSchool.mainSchedule.suppressedRotationDates
      : []
    ).filter(isCalendarDate),
  );
  const blockedDates = input.blockedDates ?? [];
  const systemSettings = input.systemSettings ?? null;

  for (const link of combinedLinks) {
    const banca = (input.schedules ?? []).find(b => b?.id === link.scheduleId);
    if (!banca) continue;
    const bancaDate = dateOnly(banca.date);
    const bancaTime = normalizeScaleTime(banca.time);
    const effectiveStatus = calculateScheduleStatus(bancaDate, bancaTime, banca.status, now);
    if (
      !isCalendarDate(bancaDate) ||
      bancaDate < today ||
      banca.status === 'CANCELLED' ||
      banca.status === 'CONCLUDED' ||
      effectiveStatus === 'CONCLUDED'
    ) {
      continue;
    }

    let matchedEntry: any | undefined;
    if (link.entryId) {
      const prevById = prevEntries.find(e => e && e.id === link.entryId);
      matchedEntry = nextEntries.find(e => e && e.id === link.entryId);
      if (!matchedEntry && prevById) continue;
    }
    if (!matchedEntry) {
      const prevMatched =
        prevEntries.find(e => e && dateOnly(e.date) === bancaDate && normalizeScaleTime(e.time) === bancaTime) ??
        prevEntries.find(e => e && dateOnly(e.date) === bancaDate);
      if (prevMatched?.id) {
        matchedEntry = nextEntries.find(e => e && e.id === prevMatched.id);
      }
    }
    if (!matchedEntry) {
      matchedEntry =
        nextEntries.find(e => e && dateOnly(e.date) === bancaDate && normalizeScaleTime(e.time) === bancaTime) ??
        nextEntries.find(e => e && dateOnly(e.date) === bancaDate);
    }
    if (!matchedEntry) continue;

    const entryDate = dateOnly(matchedEntry.date);
    const entryTime = normalizeScaleTime(matchedEntry.time);
    if (
      !isCalendarDate(entryDate) ||
      entryDate < today ||
      !isValidScaleTime(entryTime) ||
      pausedSet.has(entryDate) ||
      suppressedSet.has(entryDate) ||
      isSystemDateBlockedForRotation(entryDate, blockedDates, systemSettings).blocked
    ) {
      continue;
    }

    if (bancaDate !== entryDate || bancaTime !== entryTime) {
      const conflict = cnhBancaConflict(
        { type: 'COMMON', status: banca.status, date: entryDate, time: entryTime },
        (input.schedules ?? []).filter(b => b.id !== banca.id),
      );
      if (conflict) return conflict;
    }
  }

  return null;
}

export interface PlannedSchoolRotationSyncFromBanca {
  schoolId: string;
  currentSchool: any;
  updatedSchool: any;
  mainSchedule: any;
  entryId: string;
}

export function planRotationSyncOnCnhBancaUpdate(input: {
  schools: any[];
  previousBanca?: any;
  updatedBanca: any;
  createId?: () => string;
}): { schoolUpdates: PlannedSchoolRotationSyncFromBanca[] } {
  const { updatedBanca, previousBanca } = input;
  if (!updatedBanca || updatedBanca.type !== 'COMMON' || updatedBanca.status === 'CANCELLED') {
    return { schoolUpdates: [] };
  }

  const nextDate = dateOnly(updatedBanca.date);
  const nextTime = normalizeScaleTime(updatedBanca.time);
  if (!isCalendarDate(nextDate) || !isValidScaleTime(nextTime)) {
    return { schoolUpdates: [] };
  }

  const prevDate = dateOnly(previousBanca?.date ?? updatedBanca.date);
  const prevTime = normalizeScaleTime(previousBanca?.time ?? updatedBanca.time);
  const nextExaminerIds: string[] = Array.isArray(updatedBanca.examinerIds)
    ? updatedBanca.examinerIds.filter((id: any) => typeof id === 'string' && id.trim() !== '')
    : [];
  const createId = input.createId ?? (() => crypto.randomUUID());

  const schoolUpdates: PlannedSchoolRotationSyncFromBanca[] = [];

  for (const school of input.schools ?? []) {
    if (!school?.mainSchedule || typeof school.mainSchedule !== 'object') continue;
    const main = school.mainSchedule;
    const rawLinks: AutoCnhBancaLink[] = Array.isArray(main.autoCnhBancaLinks) ? main.autoCnhBancaLinks : [];
    const existingLink = rawLinks.find(l => l?.scheduleId === updatedBanca.id);

    if (!existingLink && !isSchoolEligibleForCnhAutoBancas(school)) {
      continue;
    }
    if (!existingLink && !school.examRotation) {
      continue;
    }

    const entries: any[] = Array.isArray(main.rotationEntries) ? main.rotationEntries.map((e: any) => ({ ...e })) : [];
    let matchedIdx = -1;

    if (existingLink?.entryId) {
      matchedIdx = entries.findIndex(e => e && e.id === existingLink.entryId);
    }
    if (matchedIdx === -1 && existingLink) {
      const linkDate = dateOnly(existingLink.date);
      const linkTime = normalizeScaleTime(existingLink.time);
      matchedIdx = entries.findIndex(
        e => e && dateOnly(e.date) === linkDate && normalizeScaleTime(e.time) === linkTime,
      );
      if (matchedIdx === -1) {
        matchedIdx = entries.findIndex(
          e => e && dateOnly(e.date) === prevDate && normalizeScaleTime(e.time) === prevTime,
        );
      }
      if (matchedIdx === -1) {
        matchedIdx = entries.findIndex(e => e && dateOnly(e.date) === prevDate);
      }
    }
    if (matchedIdx === -1 && !existingLink) {
      matchedIdx = entries.findIndex(
        e => e && dateOnly(e.date) === prevDate && normalizeScaleTime(e.time) === prevTime,
      );
    }

    if (matchedIdx === -1) {
      if (existingLink && (dateOnly(existingLink.date) !== nextDate || normalizeScaleTime(existingLink.time) !== nextTime)) {
        const nextLinks = rawLinks.map(l =>
          l?.scheduleId === updatedBanca.id
            ? { ...l, date: nextDate, time: nextTime }
            : l,
        );
        const nextMain = { ...main, autoCnhBancaLinks: nextLinks };
        schoolUpdates.push({
          schoolId: school.id,
          currentSchool: school,
          updatedSchool: { ...school, mainSchedule: nextMain },
          mainSchedule: nextMain,
          entryId: existingLink.entryId ?? '',
        });
      }
      continue;
    }

    const prevEntry = entries[matchedIdx];
    const entryId = typeof prevEntry.id === 'string' && prevEntry.id.trim() ? prevEntry.id : createId();
    const currentExaminer = String(prevEntry.examiner ?? '').trim();
    const nextExaminer =
      nextExaminerIds.length === 0
        ? currentExaminer
        : currentExaminer && nextExaminerIds.includes(currentExaminer)
          ? currentExaminer
          : nextExaminerIds[0];

    const entryChanged =
      dateOnly(prevEntry.date) !== nextDate ||
      normalizeScaleTime(prevEntry.time) !== nextTime ||
      currentExaminer !== nextExaminer ||
      prevEntry.id !== entryId ||
      prevEntry.manual !== true;

    const linkChanged =
      !existingLink ||
      dateOnly(existingLink.date) !== nextDate ||
      normalizeScaleTime(existingLink.time) !== nextTime ||
      existingLink.entryId !== entryId;

    if (!entryChanged && !linkChanged) continue;

    const linkedEntryIds = new Set(rawLinks.filter(l => l?.scheduleId !== updatedBanca.id && l?.entryId).map(l => l.entryId));
    entries[matchedIdx] = {
      ...prevEntry,
      id: entryId,
      date: nextDate,
      time: nextTime,
      examiner: nextExaminer,
      manual: true,
    };

    // Evita duplicidade exata de (data, horário) com outra entrada automática ainda sem banca vinculada
    const cleanedEntries = entries
      .filter((e, idx) => {
        if (idx === matchedIdx) return true;
        if (
          e &&
          !e.manual &&
          !linkedEntryIds.has(e.id) &&
          dateOnly(e.date) === nextDate &&
          normalizeScaleTime(e.time) === nextTime
        ) {
          return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          dateOnly(a.date).localeCompare(dateOnly(b.date)) ||
          normalizeScaleTime(a.time).localeCompare(normalizeScaleTime(b.time)),
      );

    const nextLink: AutoCnhBancaLink = {
      scheduleId: updatedBanca.id,
      date: nextDate,
      time: nextTime,
      entryId,
    };
    const nextLinks = existingLink
      ? rawLinks.map(l => (l?.scheduleId === updatedBanca.id ? nextLink : l))
      : [...rawLinks, nextLink];

    const prevSuppressed: string[] = Array.isArray(main.suppressedRotationDates)
      ? main.suppressedRotationDates
      : [];
    const nextSuppressed = prevSuppressed.filter(d => d !== nextDate);

    const nextMain = {
      ...main,
      rotationEntries: cleanedEntries,
      autoCnhBancaLinks: nextLinks,
      ...(Array.isArray(main.suppressedRotationDates) ? { suppressedRotationDates: nextSuppressed } : {}),
    };

    schoolUpdates.push({
      schoolId: school.id,
      currentSchool: school,
      updatedSchool: { ...school, mainSchedule: nextMain },
      mainSchedule: nextMain,
      entryId,
    });
  }

  return { schoolUpdates };
}

export async function syncRotationOnCnhBancaUpdate(
  db: any,
  tables: SchoolSyncTables,
  options: {
    previousBanca?: any;
    updatedBanca: any;
    today?: string;
    now?: Date;
  },
): Promise<{ updatedSchoolIds: string[] }> {
  const allSchools = (await db.select().from(tables.drivingSchools)) as any[];
  const { schoolUpdates } = planRotationSyncOnCnhBancaUpdate({
    schools: allSchools,
    previousBanca: options.previousBanca,
    updatedBanca: options.updatedBanca,
  });

  if (schoolUpdates.length === 0) {
    return { updatedSchoolIds: [] };
  }

  const updatedSchoolIds: string[] = [];
  for (const upd of schoolUpdates) {
    await db
      .update(tables.drivingSchools)
      .set({ mainSchedule: upd.mainSchedule })
      .where(eq(tables.drivingSchools.id, upd.schoolId));

    await syncDerivedSchedulesOnSchoolUpdate(db, tables, {
      currentSchool: upd.currentSchool,
      updatedSchool: upd.updatedSchool,
      today: options.today,
      now: options.now,
    });

    updatedSchoolIds.push(upd.schoolId);
  }

  return { updatedSchoolIds };
}

export async function cleanupDerivedSchedulesOnSchoolDelete(
  db: any,
  tables: Pick<SchoolSyncTables, 'cfcScheduleSlots' | 'examSchedules' | 'cnhbrasilRequests'>,
  options: {
    school: any;
    today?: string;
    now?: Date;
  },
): Promise<{ deletedSlotIds: string[]; deletedBancaIds: string[] }> {
  const now = options.now ?? new Date();
  const today = options.today && isCalendarDate(options.today) ? options.today : businessDate(now);
  const school = options.school;
  const deletedSlotIds: string[] = [];
  const deletedBancaIds: string[] = [];

  if (!school?.id) return { deletedSlotIds, deletedBancaIds };

  const schoolSlots = (await db
    .select()
    .from(tables.cfcScheduleSlots)
    .where(eq(tables.cfcScheduleSlots.schoolId, school.id))) as any[];

  for (const slot of schoolSlots) {
    const d = dateOnly(slot?.scheduledDate);
    if (slot && isCalendarDate(d) && d >= today && slot.requestType === 'FIXA' && slot.status === 'SCHEDULED') {
      await db.delete(tables.cfcScheduleSlots).where(eq(tables.cfcScheduleSlots.id, slot.id));
      deletedSlotIds.push(slot.id);
    }
  }

  const links: AutoCnhBancaLink[] = Array.isArray(school?.mainSchedule?.autoCnhBancaLinks)
    ? school.mainSchedule.autoCnhBancaLinks
    : [];
  if (links.length > 0) {
    const [allBancas, cnhReqs] = await Promise.all([
      db.select().from(tables.examSchedules),
      db.select().from(tables.cnhbrasilRequests),
    ]);
    const activeCounts = new Map<string, number>();
    for (const r of cnhReqs as any[]) {
      if (!r?.scheduleId || r.status === 'CANCELLED') continue;
      activeCounts.set(r.scheduleId, (activeCounts.get(r.scheduleId) ?? 0) + 1);
    }
    for (const link of links) {
      if (!link?.scheduleId) continue;
      const banca = (allBancas as any[]).find(b => b?.id === link.scheduleId);
      if (!banca) continue;
      const d = dateOnly(banca.date);
      const t = normalizeScaleTime(banca.time);
      if (isCalendarDate(d) && d >= today && banca.status === 'OPEN' && calculateScheduleStatus(d, t, banca.status, now) === 'OPEN') {
        if ((activeCounts.get(banca.id) ?? 0) === 0) {
          await db.delete(tables.examSchedules).where(eq(tables.examSchedules.id, banca.id));
          deletedBancaIds.push(banca.id);
        }
      }
    }
  }

  return { deletedSlotIds, deletedBancaIds };
}

export interface RotationDbSyncTables extends SchoolSyncTables {
  cities: any;
  examLocations?: any;
}

let _rotationDbMutex: Promise<void> = Promise.resolve();

export async function syncAllRotationSchedulesOnDb(
  db: any,
  tables: RotationDbSyncTables,
  options?: {
    today?: string;
    now?: Date;
    forceRebalanceAuto?: boolean;
  },
): Promise<{ schools: any[]; updatedSchoolIds: string[] }> {
  let result: { schools: any[]; updatedSchoolIds: string[] } = { schools: [], updatedSchoolIds: [] };

  const run = async () => {
    const now = options?.now ?? new Date();
    const today = options?.today && isCalendarDate(options.today) ? options.today : businessDate(now);
    const allSchools = (await db.select().from(tables.drivingSchools)) as any[];

    if (!allSchools.some(isActiveRotationSchool)) {
      result = { schools: allSchools, updatedSchoolIds: [] };
      return;
    }

    const [examinerRows, cityRows, blockedRows, settingsRows] = await Promise.all([
      db.select().from(tables.examiners),
      db.select().from(tables.cities),
      db.select().from(tables.blockedDates),
      db.select().from(tables.systemSettings),
    ]);

    const { updates } = syncAllSchoolsRotationSchedules({
      schools: allSchools,
      examiners: examinerRows ?? [],
      cities: cityRows ?? [],
      blockedDates: blockedRows ?? [],
      systemSettings: settingsRows?.[0] ?? null,
      today,
      forceRebalanceAuto: options?.forceRebalanceAuto,
    });

    if (updates.length === 0) {
      result = { schools: allSchools, updatedSchoolIds: [] };
      return;
    }

    const updatedSchoolIds: string[] = [];
    for (const u of updates) {
      const current = allSchools.find(s => s.id === u.id);
      if (!current) continue;
      const nextMain = mergePreservedAutoCnhBancaLinks(u.mainSchedule, current.mainSchedule);
      await db
        .update(tables.drivingSchools)
        .set({ mainSchedule: nextMain })
        .where(eq(tables.drivingSchools.id, u.id));
      const updatedSchool = { ...current, mainSchedule: nextMain };
      await syncDerivedSchedulesOnSchoolUpdate(db, tables, {
        currentSchool: current,
        updatedSchool,
        today,
        now,
      });
      updatedSchoolIds.push(u.id);
    }

    if (tables.examLocations && tables.examSchedules) {
      await syncCnhRotationBancasOnDb(db, tables as any, { now });
    }

    const freshSchools = (await db.select().from(tables.drivingSchools)) as any[];
    result = { schools: freshSchools, updatedSchoolIds };
  };

  const next = _rotationDbMutex.then(run, run);
  _rotationDbMutex = next.then(() => undefined, () => undefined);
  await next;
  return result;
}

