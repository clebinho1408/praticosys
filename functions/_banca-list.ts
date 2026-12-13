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

export function formatBancaInstructorHeader(
  instructor?: string | null,
  vehiclePlate?: string | null,
  category?: string | null,
): string {
  const instr = extractCategoryField(instructor, category).toUpperCase();
  const plate = extractCategoryField(vehiclePlate, category).toUpperCase();
  if (instr && plate) return `${instr} | ${plate}`;
  if (instr) return instr;
  if (plate) return plate;
  return 'SEM INSTRUTOR DEFINIDO';
}

export function formatBancaCandidateName(
  candidate: BancaListCandidateLike,
  category?: string | null,
): string {
  const baseName = String(candidate.socialName || candidate.studentName || '-')
    .trim()
    .toUpperCase();
  const cat = String(
    category || candidate.scheduledCategory || candidate.intendedCategory || '',
  )
    .trim()
    .toUpperCase();
  if (candidate.semDuploComando && cat.includes('B')) {
    return `${baseName} | SDC`;
  }
  return baseName;
}

export function groupBancaCandidatesByInstructor<T extends BancaListCandidateLike>(
  candidates: T[],
  category?: string | null,
): BancaInstructorGroup<T>[] {
  const buckets = new Map<string, T[]>();
  for (const candidate of candidates) {
    const header = formatBancaInstructorHeader(
      candidate.instructor,
      candidate.vehiclePlate,
      category,
    );
    const list = buckets.get(header);
    if (list) list.push(candidate);
    else buckets.set(header, [candidate]);
  }

  const sortedHeaders = [...buckets.keys()].sort((a, b) => {
    const aEmpty = a === 'SEM INSTRUTOR DEFINIDO' || a.startsWith('A DEFINIR');
    const bEmpty = b === 'SEM INSTRUTOR DEFINIDO' || b.startsWith('A DEFINIR');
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
