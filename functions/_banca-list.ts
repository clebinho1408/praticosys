// functions/_banca-list.ts
// Regras compartilhadas (Frontend Impressão + PDF de E-mail) para agrupar e
// formatar a LISTA DE CANDIDATOS DO EXAME PRÁTICO por Instrutor | Placa.

export interface BancaListCandidateLike {
  studentName?: string | null;
  socialName?: string | null;
  instructor?: string | null;
  vehiclePlate?: string | null;
  scheduledCategory?: string | null;
  intendedCategory?: string | null;
  semDuploComando?: boolean | null;
}

export interface BancaListInstructorVehicle {
  type?: string | null;
  plate?: string | null;
  active?: boolean | null;
}

export interface BancaListInstructor {
  name?: string | null;
  plate?: string | null;
  vehicles?: BancaListInstructorVehicle[] | null;
}

export interface BancaCandidateDisplayParts {
  name: string;
  suffix: string;
  smallNormal: boolean;
}

export interface BancaInstructorGroup<T extends BancaListCandidateLike> {
  header: string;
  items: Array<{
    candidate: T;
    index: number; // Índice sequencial contínuo dentro da categoria (0-based)
  }>;
}

function extractCategoryField(
  raw: string | null | undefined,
  category?: string | null,
): string {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  const cat = String(category ?? '').trim().toUpperCase();
  if ((cat === 'A' || cat === 'B') && /Moto:\s*.*\/\s*Carro:/i.test(value)) {
    const parts = value.split(' / ');
    const part = parts[cat === 'A' ? 0 : 1] ?? '';
    return part.replace(cat === 'A' ? /^Moto:\s*/i : /^Carro:\s*/i, '').trim();
  }
  return value;
}

/**
 * Retorna true quando a placa informada no candidato não consta no cadastro
 * de veículos do instrutor para a respectiva categoria (A = MOTO, B = CAR).
 */
export function isCandidatePlateUnregistered(
  candidate: Pick<BancaListCandidateLike, 'instructor' | 'vehiclePlate' | 'scheduledCategory' | 'intendedCategory'>,
  category?: string | null,
  instructors?: BancaListInstructor[] | null,
): boolean {
  const cat = String(
    category || candidate.scheduledCategory || candidate.intendedCategory || '',
  )
    .trim()
    .toUpperCase();
  const instrName = extractCategoryField(candidate.instructor, cat).trim();
  const plate = extractCategoryField(candidate.vehiclePlate, cat).trim().toUpperCase();

  if (!plate || plate === 'A DEFINIR') return false;
  if (!instrName || instrName.toUpperCase() === 'A DEFINIR') return false;
  if (!instructors || instructors.length === 0) return false;

  const matchedInstructor = instructors.find(
    (item) => String(item?.name ?? '').trim().toUpperCase() === instrName.toUpperCase(),
  );
  if (!matchedInstructor) return false;

  const expectedType = cat === 'A' ? 'MOTO' : cat === 'B' ? 'CAR' : null;
  const vehicles = matchedInstructor.vehicles ?? [];
  if (vehicles.length > 0) {
    return !vehicles.some(
      (v) =>
        (!expectedType || String(v.type ?? '').trim().toUpperCase() === expectedType) &&
        String(v.plate ?? '').trim().toUpperCase() === plate,
    );
  }

  if (matchedInstructor.plate) {
    return String(matchedInstructor.plate).trim().toUpperCase() !== plate;
  }

  return true;
}

export function formatBancaInstructorHeader(
  instructor?: string | null,
  vehiclePlate?: string | null,
  category?: string | null,
  instructors?: BancaListInstructor[] | null,
): string {
  const instr = extractCategoryField(instructor, category).toUpperCase();
  const plate = extractCategoryField(vehiclePlate, category).toUpperCase();
  const unregistered = isCandidatePlateUnregistered(
    { instructor, vehiclePlate, scheduledCategory: category },
    category,
    instructors,
  );

  if (instr && plate && !unregistered) return `INSTRUTOR: ${instr} | ${plate}`;
  if (instr) return `INSTRUTOR: ${instr}`;
  if (plate && !unregistered) return `INSTRUTOR: ${plate}`;
  return 'SEM INSTRUTOR DEFINIDO';
}

export function getBancaCandidateDisplayParts(
  candidate: BancaListCandidateLike,
  category?: string | null,
  instructors?: BancaListInstructor[] | null,
): BancaCandidateDisplayParts {
  const name = String(candidate.socialName || candidate.studentName || '-')
    .trim()
    .toUpperCase();
  const cat = String(
    category || candidate.scheduledCategory || candidate.intendedCategory || '',
  )
    .trim()
    .toUpperCase();
  const plate = extractCategoryField(candidate.vehiclePlate, cat).trim().toUpperCase();
  const unregistered = isCandidatePlateUnregistered(candidate, cat, instructors);
  const isSdc = Boolean(candidate.semDuploComando) && cat.includes('B');

  if (unregistered && plate && plate !== 'A DEFINIR') {
    return {
      name,
      suffix: isSdc ? `SDC - PLACA: ${plate}` : `PLACA: ${plate}`,
      smallNormal: true,
    };
  }

  if (isSdc) {
    return { name, suffix: '| SDC', smallNormal: false };
  }

  return { name, suffix: '', smallNormal: false };
}

export function formatBancaCandidateName(
  candidate: BancaListCandidateLike,
  category?: string | null,
  instructors?: BancaListInstructor[] | null,
): string {
  const parts = getBancaCandidateDisplayParts(candidate, category, instructors);
  return parts.suffix ? `${parts.name} ${parts.suffix}` : parts.name;
}

export function groupBancaCandidatesByInstructor<T extends BancaListCandidateLike>(
  candidates: T[],
  category?: string | null,
  instructors?: BancaListInstructor[] | null,
): BancaInstructorGroup<T>[] {
  const buckets = new Map<string, T[]>();
  for (const candidate of candidates) {
    const header = formatBancaInstructorHeader(
      candidate.instructor,
      candidate.vehiclePlate,
      category,
      instructors,
    );
    const list = buckets.get(header);
    if (list) list.push(candidate);
    else buckets.set(header, [candidate]);
  }

  const sortedHeaders = [...buckets.keys()].sort((a, b) => {
    const aEmpty = a === 'SEM INSTRUTOR DEFINIDO' || a.startsWith('INSTRUTOR: A DEFINIR');
    const bEmpty = b === 'SEM INSTRUTOR DEFINIDO' || b.startsWith('INSTRUTOR: A DEFINIR');
    if (aEmpty !== bEmpty) return aEmpty ? 1 : -1;
    return a.localeCompare(b, 'pt-BR');
  });

  let runningIndex = 0;
  return sortedHeaders.map((header) => {
    const sortedItems = [...(buckets.get(header) ?? [])].sort((a, b) => {
      const nameA = String(a.socialName || a.studentName || '').trim().toUpperCase();
      const nameB = String(b.socialName || b.studentName || '').trim().toUpperCase();
      return nameA.localeCompare(nameB, 'pt-BR');
    });
    return {
      header,
      items: sortedItems.map((candidate) => ({
        candidate,
        index: runningIndex++,
      })),
    };
  });
}
