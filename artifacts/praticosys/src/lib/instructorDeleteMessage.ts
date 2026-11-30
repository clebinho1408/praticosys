export interface InstructorDeleteMessageParts {
  prefix: string;
  fullName: string | null;
  suffix: string;
  plainText: string;
}

export function buildInstructorDeleteMessage(
  instructorName?: string | null,
): InstructorDeleteMessageParts {
  const trimmed = (instructorName || '').trim();
  if (!trimmed) {
    const plainText =
      'Tem certeza que deseja remover este instrutor? Todos os veículos vinculados também serão removidos.';
    return { prefix: plainText, fullName: null, suffix: '', plainText };
  }

  const prefix = 'Tem certeza que deseja remover o instrutor ';
  const suffix = '? Todos os veículos vinculados também serão removidos.';
  return {
    prefix,
    fullName: trimmed,
    suffix,
    plainText: `${prefix}${trimmed}${suffix}`,
  };
}
