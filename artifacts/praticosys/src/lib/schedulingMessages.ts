// Mensagens de agendamento compartilhadas entre a Central de Bancas e o menu
// Candidatos (CNH do Brasil): texto de "datas disponíveis" para WhatsApp e
// texto do comprovante de agendamento de um candidato já colocado na banca.
import { specialExamLabel, receiptInstructor } from '../../../../functions/_cnh-exam-modality';
import { City, ExamLocation, ExamRequest, ExamSchedule, ExamType, SystemSettings } from '../types';

export type DatesCategoryFilter = 'A' | 'B' | 'AB';

export interface AvailableDatesParams {
  schedules: ExamSchedule[];
  allRequests: ExamRequest[];
  examLocations: ExamLocation[];
  cities: City[];
  filter: DatesCategoryFilter;
  locationId?: string | null;
  type?: ExamType;
  startDate?: string;
  endDate?: string;
}

const shortDate = (value?: string) => {
  const raw = (value || '').split('T')[0];
  if (!raw) return '-';
  const [y, m, d] = raw.split('-');
  return `${d}/${m}/${y}`;
};

export function openBancasForCopy(params: AvailableDatesParams): ExamSchedule[] {
  const { schedules, type, locationId, startDate, endDate } = params;
  return schedules
    .filter((s) => {
      if (s.status !== 'OPEN') return false;
      if (type && s.type !== type) return false;
      if (locationId && s.locationId !== locationId) return false;
      const schedTime = new Date(s.date).getTime();
      if (startDate && schedTime < new Date(startDate).getTime()) return false;
      if (endDate && schedTime > new Date(endDate).getTime()) return false;
      return true;
    })
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
}

interface SlotLine {
  date: string;
  time: string;
  isTomorrow: boolean;
}

/**
 * Monta o texto de datas/vagas das bancas abertas.
 * Retorna null quando não há banca aberta com vaga para a categoria pedida.
 */
export function buildAvailableDatesText(params: AvailableDatesParams): string | null {
  const { allRequests, examLocations, cities, filter, locationId, type } = params;
  const openSchedules = openBancasForCopy(params);
  if (openSchedules.length === 0) return null;

  const tomorrowDate = new Date();
  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  const tomorrowStr = tomorrowDate.toLocaleDateString('sv-SE');
  const todayDow = new Date().getDay(); // 0=Dom, 5=Sex
  const mondayDate = new Date();
  mondayDate.setDate(mondayDate.getDate() + 3);
  const mondayStr = todayDow === 5 ? mondayDate.toLocaleDateString('sv-SE') : null;

  const vacancyOf = (schedule: ExamSchedule) => {
    const occupiedA = allRequests.filter((r) => r.scheduleId === schedule.id && r.scheduledCategory === 'A').length;
    const occupiedB = allRequests.filter((r) => r.scheduleId === schedule.id && r.scheduledCategory === 'B').length;
    return {
      a: Math.max(0, (schedule.maxSlotsA || 0) - occupiedA),
      b: Math.max(0, (schedule.maxSlotsB || 0) - occupiedB),
    };
  };

  const lineOf = (entry: SlotLine) =>
    `📆 Data: ${entry.date} ⏰ Hora: ${entry.time}${entry.isTomorrow ? ' (Confirmar hoje até às 17:30)' : ''}`;

  const isTomorrowDate = (schedule: ExamSchedule) => {
    const raw = (schedule.date || '').split('T')[0];
    return raw === tomorrowStr || (mondayStr !== null && raw === mondayStr);
  };

  const lines: string[] = [];

  // ── CNH do Brasil (formatação WhatsApp) ─────────────────────────────────
  if (type === ExamType.COMMON) {
    const buildLocationBlock = (schedList: ExamSchedule[], cityName: string | null): string[] => {
      const blockLines: string[] = [];
      const cityLabel = cityName ? ` de ${cityName}` : '';
      const locA: SlotLine[] = [];
      const locB: SlotLine[] = [];

      for (const s of schedList) {
        const vacancy = vacancyOf(s);
        const isTomorrow = isTomorrowDate(s);
        if (vacancy.a > 0) locA.push({ date: shortDate(s.date), time: s.time || '-', isTomorrow });
        if (vacancy.b > 0) locB.push({ date: shortDate(s.date), time: s.time || '-', isTomorrow });
      }

      const hasA = (filter === 'A' || filter === 'AB') && locA.length > 0;
      const hasB = (filter === 'B' || filter === 'AB') && locB.length > 0;
      if (!hasA && !hasB) return [];

      blockLines.push(`Datas e Horários disponíveis para o Exame Prático${cityLabel}:`);

      if (hasA) {
        blockLines.push('', '🏍️ Categoria A:', '');
        locA.forEach((entry) => blockLines.push(lineOf(entry)));
      }
      if (hasB) {
        blockLines.push('', '🚗 Categoria B:', '');
        locB.forEach((entry) => blockLines.push(lineOf(entry)));
      }

      return blockLines;
    };

    lines.push('Atenção: Essa mensagem ainda não é a confirmação do seu agendamento.');
    lines.push('');

    if (!locationId) {
      // Todos os locais: agrupa por local, ordena pela cidade
      const locationGroups = new Map<string | null, ExamSchedule[]>();
      for (const s of openSchedules) {
        const key = s.locationId ?? null;
        if (!locationGroups.has(key)) locationGroups.set(key, []);
        locationGroups.get(key)!.push(s);
      }

      const blocks: string[][] = [];
      for (const [locId, schedList] of locationGroups) {
        const loc = locId ? examLocations.find((l) => l.id === locId) : null;
        const cityObj = loc ? cities.find((c) => c.id === loc.cityId) : null;
        const block = buildLocationBlock(schedList, cityObj?.name ?? null);
        if (block.length > 0) blocks.push(block);
      }

      if (blocks.length === 0) return null;

      blocks.forEach((block, index) => {
        lines.push(...block);
        if (index < blocks.length - 1) lines.push('', '---', '');
      });
    } else {
      const loc = examLocations.find((l) => l.id === locationId);
      const cityObj = loc ? cities.find((c) => c.id === loc.cityId) : null;
      const block = buildLocationBlock(openSchedules, cityObj?.name ?? null);
      if (block.length === 0) return null;
      lines.push(...block);
    }

    lines.push('');
    lines.push('👉 Escolha uma data para sua categoria.');
    lines.push('');
    if (filter === 'AB') {
      lines.push('📌 Obs.: Caso tenha vaga e queira agendar as duas categorias, A e B, poderá realizar o agendamento para a mesma data. 📅');
    }

    return lines.join('\n');
  }

  // ── PCD / padrão — sem formatação WhatsApp ──────────────────────────────
  const pcdA: SlotLine[] = [];
  const pcdB: SlotLine[] = [];
  for (const s of openSchedules) {
    const vacancy = vacancyOf(s);
    const isTomorrow = isTomorrowDate(s);
    if (vacancy.a > 0) pcdA.push({ date: shortDate(s.date), time: s.time || '-', isTomorrow });
    if (vacancy.b > 0) pcdB.push({ date: shortDate(s.date), time: s.time || '-', isTomorrow });
  }

  if (pcdA.length === 0 && pcdB.length === 0) return null;

  lines.push('Datas e Horários disponíveis para o Exame Prático:');

  if ((filter === 'A' || filter === 'AB') && pcdA.length > 0) {
    lines.push('', '🏍️ Categoria A:', '');
    pcdA.forEach((entry) => lines.push(lineOf(entry)));
  }
  if ((filter === 'B' || filter === 'AB') && pcdB.length > 0) {
    lines.push('', '🚗 Categoria B:', '');
    pcdB.forEach((entry) => lines.push(lineOf(entry)));
  }

  lines.push('', '👉 Escolha uma data para sua categoria.', '');
  lines.push('⚠️ ATENÇÃO: É OBRIGATÓRIA a presença do instrutor no dia da prova.');

  return lines.join('\n');
}

export interface CnhReceiptParams {
  request: ExamRequest;
  category?: string | null;
  schedule: Pick<ExamSchedule, 'date' | 'time' | 'locationId'>;
  examLocations: ExamLocation[];
  settings: SystemSettings | null;
}

/** Comprovante de agendamento (CNH do Brasil) para um candidato em uma banca. */
export function buildCnhReceiptText({
  request,
  category,
  schedule,
  examLocations,
  settings,
}: CnhReceiptParams): string {
  const candidateName = (request.socialName || request.studentName || '').trim().toUpperCase();
  const candidateCpf = request.cpf || '';
  const cat = (category || request.scheduledCategory || request.intendedCategory || '-').toUpperCase();

  const fullDate = shortDate(schedule.date);
  const examTime = schedule.time || '-';

  const schedLocation = schedule.locationId
    ? examLocations.find((l) => l.id === schedule.locationId)
    : null;
  const examAddress = schedLocation?.address || settings?.defaultExamAddress || '';

  const restrictionText = (() => {
    if (!request.cnhRestriction) return 'Nenhuma';
    const codes = request.cnhRestriction.split(',').map((c) => c.trim()).filter(Boolean);
    if (codes.length === 0) return 'Nenhuma';
    return codes
      .map((code) => {
        const desc = settings?.restrictions?.find((r) => r.code === code)?.description;
        return desc ? `${code} - ${desc}` : code;
      })
      .join(', ');
  })();

  // A categoria escolhida no agendamento manda no texto (modalidade/instrutor)
  const requestWithCategory: ExamRequest = { ...request, scheduledCategory: cat };
  const provaLabel = specialExamLabel(requestWithCategory);
  const instructorName = receiptInstructor(requestWithCategory);

  if (provaLabel) {
    return [
      `COMPROVANTE DE AGENDAMENTO`,
      ``,
      `Segue agendamento solicitado por ${candidateName} (CPF: ${candidateCpf}) para a ${provaLabel}:`,
      ``,
      ` 📅 Data: ${fullDate}`,
      ` ⏰ Hora: ${examTime} (Chegar 20 min antes)`,
      ...(examAddress ? [` 📍 Local do Exame: ${examAddress}`] : []),
      ``,
      ` ♿ Restrição da CNH: ${restrictionText}`,
      ...(instructorName ? [``, `Instrutor: ${instructorName}`] : []),
      ``,
      ...(request.vehiclePlate ? [`🚗 Placa: ${request.vehiclePlate}`] : []),
      ``,
      `🚫 Em caso de ausência ou cancelamento por: incapacidade técnica manifesta e reiterada do candidato, instabilidade emocional, comportamento incompatível com a prova ou circunstâncias externas que comprometam a segurança do exame, será necessário aguardar 20 dias antes de solicitar novo agendamento.`,
    ].join('\n');
  }

  return [
    `*COMPROVANTE DE AGENDAMENTO DA CATEGORIA ${cat}*`,
    ``,
    `_Segue agendamento solicitado por_ _*${candidateName} (CPF: ${candidateCpf})*_ _para o EXAME PRÁTICO:_`,
    ``,
    `> 📅 Data: *${fullDate}*`,
    `> ⏰ Hora: *${examTime}* _(Chegar 20 min antes)_`,
    ...(examAddress ? [`> 📍 Local do Exame: *${examAddress}*`] : []),
    ``,
    `> ♿ Restrição da CNH: *${restrictionText}*`,
    ``,
    ...(request.instructor ? [`_*👨‍🏫 Instrutor: ${request.instructor}*_`] : []),
    ...(request.vehiclePlate ? [`_*🚗 Placa: ${request.vehiclePlate}*_`] : []),
    ``,
    `_⚠️ ATENÇÃO: É obrigatório apresentar, no dia, um documento oficial com foto, válido e em bom estado de conservação, e a LADV — Licença de Aprendizagem de Direção Veicular._`,
    ``,
    `_🚫 Em caso de ausência ou cancelamento por: incapacidade técnica manifesta e reiterada do candidato, instabilidade emocional, comportamento incompatível com a prova ou circunstâncias externas que comprometam a segurança do exame, será necessário aguardar 20 dias antes de solicitar novo agendamento._`,
  ].join('\n');
}
