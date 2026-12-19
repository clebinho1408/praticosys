import { useMemo, useState } from 'react';
import { AlertTriangle, Calendar, Check, Copy, Loader2, MapPin, Printer, Search, X } from 'lucide-react';
import { api } from '../../services/api';
import { City, Examiner, ExamLocation, ExamRequest, ExamSchedule, ExamType, SystemSettings } from '../../types';
import { buildCnhReceiptText } from '../../lib/schedulingMessages';
import { openComprovantePrintWindow } from './ComprovanteDocument';

interface Props {
  request: ExamRequest;
  schedules: ExamSchedule[];
  allRequests: ExamRequest[];
  examLocations: ExamLocation[];
  cities: City[];
  examiners: Examiner[];
  settings: SystemSettings | null;
  userName: string;
  userRole?: string;
  onClose: () => void;
  onScheduled: () => void;
}

const WEEKDAYS = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];

const parseDate = (value?: string) => {
  const raw = (value || '').split('T')[0];
  if (!raw) return null;
  const [y, m, d] = raw.split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
};

const formatDate = (value?: string) => {
  const date = parseDate(value);
  if (!date) return '-';
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${day}/${month}`;
};

const weekdayOf = (value?: string) => {
  const date = parseDate(value);
  return date ? WEEKDAYS[date.getDay()] : '';
};

/**
 * Agendamento rápido (somente Administrador): mostra apenas as bancas ABERTAS
 * e coloca o candidato selecionado em uma delas com um clique. Depois de
 * agendado, exibe o botão para copiar o comprovante de agendamento.
 */
export default function QuickScheduleModal({
  request,
  schedules,
  allRequests,
  examLocations,
  cities,
  examiners,
  settings,
  userName,
  userRole,
  onClose,
  onScheduled,
}: Props) {
  // Categoria do cadastro: os cadastros são individuais (A ou B), então a banca
  // é sempre da categoria do candidato — nada de escolher categoria no modal.
  // Apenas cadastros "AB" mantêm o seletor.
  const candidateCategory = (request.intendedCategory || request.scheduledCategory || '').trim().toUpperCase();
  const isSingleCategory = candidateCategory === 'A' || candidateCategory === 'B';
  const [category, setCategory] = useState<'A' | 'B'>(() =>
    candidateCategory === 'A' ? 'A' : 'B',
  );
  const [search, setSearch] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ schedule: ExamSchedule; category: 'A' | 'B'; receipt: string } | null>(null);
  const [copied, setCopied] = useState(false);
  // Banca escolhida aguardando confirmação
  const [confirmTarget, setConfirmTarget] = useState<ExamSchedule | null>(null);

  // Cidade da banca: local de exame → cidade dos candidatos já na banca → sem cidade.
  // Nunca usa o endereço padrão do sistema (era o que fazia todas as bancas
  // aparecerem com o mesmo endereço de Balneário Camboriú).
  const cityOf = (schedule: ExamSchedule): string => {
    const loc = schedule.locationId ? examLocations.find((l) => l.id === schedule.locationId) : null;
    const locCity = loc ? cities.find((c) => c.id === loc.cityId) : null;
    if (locCity?.name) return locCity.name;

    const counts = new Map<string, number>();
    for (const r of allRequests) {
      if (r.scheduleId !== schedule.id) continue;
      const name = (r.city || '').trim();
      if (!name) continue;
      counts.set(name, (counts.get(name) || 0) + 1);
    }
    let best = '';
    let bestCount = 0;
    counts.forEach((count, name) => {
      if (count > bestCount) {
        best = name;
        bestCount = count;
      }
    });
    return best;
  };

  const vacancyOf = (schedule: ExamSchedule, cat: 'A' | 'B') => {
    const used = allRequests.filter((r) => r.scheduleId === schedule.id && r.scheduledCategory === cat).length;
    const total = cat === 'A' ? (schedule.maxSlotsA || 0) : (schedule.maxSlotsB || 0);
    return Math.max(0, total - used);
  };

  // Nome dos examinadores da banca (mesma resolução usada na Central de Bancas)
  const examinerNamesOf = (schedule: ExamSchedule): string => {
    const names = (schedule.examinerIds || [])
      .map((id) => examiners.find((e) => e.id === id)?.name)
      .filter(Boolean) as string[];
    return names.join(', ');
  };

  // Somente bancas ABERTAS, do tipo CNH do Brasil, de hoje em diante e com vaga
  // na categoria do candidato (cadastro A só entra em banca com vaga A, e assim por diante).
  const openBancas = useMemo(() => {
    const today = new Date().toLocaleDateString('sv-SE');
    return schedules
      .filter((s) => s.status === 'OPEN' && s.type === ExamType.COMMON && (s.date || '').split('T')[0] >= today)
      .filter((s) => vacancyOf(s, category) > 0)
      .sort((a, b) => {
        const keyA = `${(a.date || '').split('T')[0]} ${a.time || ''}`;
        const keyB = `${(b.date || '').split('T')[0]} ${b.time || ''}`;
        return keyA.localeCompare(keyB);
      });
  }, [schedules, category, allRequests]);

  const visibleBancas = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return openBancas;
    return openBancas.filter((s) => {
      const haystack = [cityOf(s), s.code, formatDate(s.date), weekdayOf(s.date), s.time]
        .join(' ')
        .toLowerCase();
      return haystack.includes(term);
    });
  }, [openBancas, search, examLocations, cities, allRequests]);

  // Coloca o candidato na banca. "Failed to fetch" acontece quando a conexão cai
  // (ex.: servidor reiniciando durante um deploy) — nesse caso tentamos mais uma vez.
  const assignWithRetry = async (schedule: ExamSchedule) => {
    const doAssign = () =>
      api.assignStudentToSchedule(request.id, schedule.id, category, request.updatedAt, userName);
    try {
      return await doAssign();
    } catch (err: any) {
      const isNetwork =
        err instanceof TypeError ||
        /failed to fetch|networkerror|load failed|network request failed/i.test(String(err?.message || ''));
      if (!isNetwork) throw err;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return doAssign();
    }
  };

  const handleAssign = async (schedule: ExamSchedule) => {
    if (savingId) return;
    setConfirmTarget(null);
    setSavingId(schedule.id);
    setError(null);
    try {
      await assignWithRetry(schedule);
      const receipt = buildCnhReceiptText({ request, category, schedule, examLocations, settings });
      setResult({ schedule, category, receipt });
      onScheduled();
    } catch (err: any) {
      const raw = String(err?.message || '');
      const isNetwork =
        err instanceof TypeError ||
        /failed to fetch|networkerror|load failed|network request failed/i.test(raw);
      setError(
        isNetwork
          ? 'Falha de conexão com o servidor. Verifique sua internet e tente novamente.'
          : raw || 'Não foi possível colocar o candidato nesta banca.',
      );
      // Recarrega os dados: em caso de conexão instável o agendamento pode ter sido gravado.
      onScheduled();
    } finally {
      setSavingId(null);
    }
  };

  const handleCopyReceipt = () => {
    if (!result) return;
    const copyText = result.receipt.replace(/[>*_]/g, '');
    const markCopied = () => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
      // Mesmo destaque (amarelo claro) que o comprovante recebe quando é
      // copiado lá dentro da banca, para a linha aparecer igual.
      api.updateRequest(request.id, { rowColor: 'orange' } as any)
        .then(() => onScheduled())
        .catch(() => {});
    };
    const copyWithFallback = () => {
      const ta = document.createElement('textarea');
      ta.value = copyText;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      markCopied();
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(copyText).then(markCopied).catch(copyWithFallback);
    } else {
      copyWithFallback();
    }
  };

  const handlePrintReceipt = () => {
    if (!result) return;
    setError(null);
    const ok = openComprovantePrintWindow({
      request: {
        ...request,
        scheduledCategory: result.category,
        scheduledDate: result.schedule.date,
        scheduledTime: result.schedule.time,
        scheduleId: result.schedule.id,
      },
      schedule: result.schedule,
      type: result.schedule.type,
      examLocations,
      cities,
      settings,
      userName,
    });
    if (!ok) {
      setError('Habilite pop-ups no navegador para imprimir o comprovante.');
      return;
    }
    try {
      const raw = localStorage.getItem('praticosys_printed_comprovante');
      const next = new Set<string>(raw ? JSON.parse(raw) : []);
      next.add(request.id);
      localStorage.setItem('praticosys_printed_comprovante', JSON.stringify([...next]));
    } catch {}
    api.updateRequest(request.id, { rowColor: 'blue' } as any)
      .then(() => onScheduled())
      .catch(() => {});
  };

  const candidateName = (request.socialName || request.studentName || '').toUpperCase();

  return (
    <>
      <div
        className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px] z-[80] flex items-center justify-center p-4"
        onClick={onClose}
      >
        <div
          className={`bg-white rounded-xl shadow-2xl border border-slate-200 w-full ${
            result ? 'max-w-md' : 'max-w-2xl'
          } max-h-[88vh] flex flex-col overflow-hidden`}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Cabeçalho azul claro */}
          <div className="px-6 py-4 bg-blue-50 border-b border-blue-200 text-black flex items-start justify-between gap-4 shrink-0">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <Calendar className="h-5 w-5 text-black shrink-0" />
                <h3 className="text-lg font-bold text-black tracking-tight">
                  Colocar na banca
                </h3>
              </div>
              <div className="mt-1 flex items-center flex-wrap gap-x-2 gap-y-0.5 text-xs text-black/80">
                <span className="font-semibold text-black uppercase truncate max-w-[240px] sm:max-w-[340px]">
                  {candidateName || '-'}
                </span>
                <span className="text-black/40" aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-black/80">
                  CPF {request.cpf || '-'}
                </span>
                <span className="text-black/40" aria-hidden="true">·</span>
                <span className="font-medium text-black">
                  Cat. {request.intendedCategory || '-'}
                </span>
              </div>
            </div>
            <button
              onClick={onClose}
              className="p-1.5 -mr-1.5 -mt-0.5 rounded-lg text-black/70 hover:text-black hover:bg-blue-100 transition-colors"
              title="Fechar"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {result ? (
            /* ── Tela de sucesso compacta ──────────────────────────────────── */
            <div className="p-5 flex flex-col items-center text-center gap-4">
              <div className="h-11 w-11 rounded-full bg-green-50 border border-green-100 flex items-center justify-center">
                <Check className="h-6 w-6 text-green-600" />
              </div>

              <div className="space-y-1">
                <h4 className="text-base font-bold text-slate-900">Candidato agendado</h4>
                <p className="text-sm text-slate-600 leading-snug">
                  <span className="font-semibold text-slate-900 uppercase">{candidateName}</span> — banca{' '}
                  <span className="font-bold text-red-600 tabular-nums">{formatDate(result.schedule.date)}</span> às{' '}
                  <span className="font-bold text-red-600 tabular-nums">{result.schedule.time}</span>
                  {cityOf(result.schedule) && (
                    <>
                      {' '}· <span className="font-bold text-red-600">{cityOf(result.schedule)}</span>
                    </>
                  )}
                </p>
              </div>

              {error && (
                <div className="w-full px-3.5 py-2 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
                  {error}
                </div>
              )}

              <div className="w-full flex flex-col gap-2 pt-1">
                {userRole === 'OPERATOR' ? (
                  <button
                    onClick={handlePrintReceipt}
                    className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg font-semibold text-sm text-white bg-blue-600 hover:bg-blue-700 transition-colors whitespace-nowrap"
                  >
                    <Printer className="h-4 w-4 shrink-0" /> Imprimir comprovante de agendamento
                  </button>
                ) : (
                  <button
                    onClick={handleCopyReceipt}
                    className={`w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg font-semibold text-sm text-white transition-colors whitespace-nowrap ${
                      copied ? 'bg-green-600' : 'bg-blue-600 hover:bg-blue-700'
                    }`}
                  >
                    {copied ? (
                      <>
                        <Check className="h-4 w-4 shrink-0" /> Comprovante copiado
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4 shrink-0" /> Copiar comprovante de agendamento
                      </>
                    )}
                  </button>
                )}
                <button
                  onClick={onClose}
                  className="w-full py-2 rounded-lg text-sm font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                >
                  Fechar
                </button>
              </div>
            </div>
          ) : (
            /* ── Lista de bancas abertas ───────────────────────────────────── */
            <div className="flex flex-col min-h-0 flex-1">
              {/* Barra de busca e filtro segmentado */}
              <div className="px-6 py-3.5 border-b border-slate-100 bg-slate-50/70 flex flex-col sm:flex-row gap-3 sm:items-center shrink-0">
                {!isSingleCategory && (
                  <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-lg shrink-0 self-start">
                    {(['A', 'B'] as const).map((cat) => (
                      <button
                        key={cat}
                        onClick={() => setCategory(cat)}
                        className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                          category === cat
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Categoria {cat}
                      </button>
                    ))}
                  </div>
                )}
                <div className="relative flex-1">
                  <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Buscar por cidade, data ou código..."
                    className="w-full pl-10 pr-4 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 outline-none transition-colors"
                  />
                </div>
              </div>

              {error && (
                <div className="mx-6 mt-3 px-4 py-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-medium shrink-0">
                  {error}
                </div>
              )}

              {/* Linhas de bancas com divisórias finas */}
              <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                {visibleBancas.length === 0 && (
                  <div className="px-6 py-14 text-center">
                    <p className="text-sm font-medium text-slate-500">Nenhuma banca aberta encontrada.</p>
                    {search.trim() && (
                      <p className="text-xs text-slate-400 mt-1">Tente limpar o filtro de busca.</p>
                    )}
                  </div>
                )}

                {visibleBancas.map((schedule) => {
                  const vacancies = vacancyOf(schedule, category);
                  const city = cityOf(schedule);
                  const examinerNames = examinerNamesOf(schedule);
                  const isFull = vacancies <= 0;
                  const isSaving = savingId === schedule.id;

                  return (
                    <div
                      key={schedule.id}
                      className={`px-6 py-4 flex items-center justify-between gap-4 transition-colors ${
                        isFull ? 'bg-slate-50/60 opacity-65' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        {/* Linha principal: data e horário em vermelho + metadados discretos */}
                        <div className="flex items-baseline flex-wrap gap-x-2.5 gap-y-0.5">
                          <span className="text-base font-bold text-red-600 tabular-nums tracking-tight">
                            {formatDate(schedule.date)}
                          </span>
                          <span className="text-sm font-bold text-red-600 tabular-nums">
                            {schedule.time}
                          </span>
                          <span className="text-xs text-slate-500">
                            {weekdayOf(schedule.date)}
                          </span>
                          {schedule.code && (
                            <>
                              <span className="text-slate-300 text-xs" aria-hidden="true">·</span>
                              <span className="text-xs font-mono text-slate-400 tabular-nums">
                                #{schedule.code}
                              </span>
                            </>
                          )}
                        </div>

                        {/* Linha da cidade em vermelho */}
                        <div className="flex items-center gap-1.5 text-xs font-bold text-red-600 min-w-0">
                          <MapPin className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{city || 'Cidade não informada'}</span>
                        </div>

                        {/* Examinador discreto */}
                        {examinerNames && (
                          <p className="text-xs text-slate-500 truncate">
                            Examinador: <span className="text-slate-700 font-medium">{examinerNames}</span>
                          </p>
                        )}
                      </div>

                      {/* Direita: contagem de vagas limpa + botão */}
                      <div className="flex items-center gap-4 shrink-0">
                        <div className="text-right hidden sm:block">
                          <span
                            className={`text-xs font-semibold tabular-nums whitespace-nowrap ${
                              isFull ? 'text-slate-400' : 'text-green-700'
                            }`}
                          >
                            {isFull ? 'Lotada' : `${vacancies} vaga${vacancies > 1 ? 's' : ''}`}
                          </span>
                        </div>
                        <button
                          onClick={() => setConfirmTarget(schedule)}
                          disabled={isFull || savingId !== null}
                          className={`px-4 py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap min-w-[96px] ${
                            isFull
                              ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                              : 'bg-blue-600 text-white hover:bg-blue-700'
                          }`}
                        >
                          {isSaving ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                          ) : (
                            <Check className="h-3.5 w-3.5 shrink-0" />
                          )}
                          {isSaving ? 'Agendando...' : 'Agendar'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Confirmação enxuta: apenas Nome, CPF, Data e Hora ─────────────── */}
      {confirmTarget && (
        <div
          className="fixed inset-0 bg-slate-900/55 backdrop-blur-[1px] z-[90] flex items-center justify-center p-4"
          onClick={(e) => {
            e.stopPropagation();
            setConfirmTarget(null);
          }}
        >
          <div
            className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-sm max-h-[90vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Cabeçalho vermelho claro */}
            <div className="px-6 py-4 bg-red-50 border-b border-red-200 text-black flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-black shrink-0" />
                <h4 className="text-base font-bold text-black">Confirmar agendamento</h4>
              </div>
              <button
                onClick={() => setConfirmTarget(null)}
                className="p-1.5 -mr-1.5 rounded-lg text-black/70 hover:text-black hover:bg-red-100 transition-colors"
                title="Fechar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Corpo somente com os 4 dados solicitados */}
            <div className="px-6 py-5 space-y-4 overflow-y-auto">
              <div>
                <div className="text-xs font-medium text-slate-500 mb-0.5">Candidato</div>
                <div className="text-sm font-bold text-slate-900 uppercase leading-snug">
                  {candidateName || '-'}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100">
                <div className="text-xs font-medium text-slate-500 mb-0.5">CPF</div>
                <div className="text-sm font-semibold font-mono tabular-nums text-slate-800">
                  {request.cpf || '-'}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-medium text-slate-500 mb-0.5">Data da banca</div>
                  <div className="text-lg font-bold text-red-600 tabular-nums">
                    {formatDate(confirmTarget.date)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xs font-medium text-slate-500 mb-0.5">Horário</div>
                  <div className="text-lg font-bold text-red-600 tabular-nums">
                    {confirmTarget.time || '-'}
                  </div>
                </div>
              </div>

              {error && (
                <div className="px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
                  {error}
                </div>
              )}
            </div>

            {/* Rodapé com ações */}
            <div className="px-6 py-4 bg-slate-50/70 border-t border-slate-200 flex items-center gap-3 shrink-0">
              <button
                onClick={() => setConfirmTarget(null)}
                className="flex-1 py-2.5 px-4 bg-white border border-slate-300 text-slate-700 text-sm font-semibold rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
              >
                Cancelar
              </button>
              <button
                onClick={() => void handleAssign(confirmTarget)}
                disabled={savingId !== null}
                className="flex-1 py-2.5 px-4 bg-blue-600 text-white text-sm font-semibold rounded-lg hover:bg-blue-700 transition-colors flex items-center justify-center gap-2 whitespace-nowrap"
              >
                {savingId === confirmTarget.id ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin shrink-0" /> Agendando...
                  </>
                ) : (
                  <>
                    <Check className="h-4 w-4 shrink-0" /> Confirmar
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
