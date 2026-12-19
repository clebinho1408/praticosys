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
    <div className="fixed inset-0 bg-black/60 z-[80] flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="relative bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho */}
        <div className="bg-gradient-to-r from-blue-600 to-blue-500 text-white px-5 py-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-lg font-bold flex items-center gap-2">
              <Calendar className="h-5 w-5" /> Colocar na banca
            </h3>
            <p className="text-xs text-blue-100 mt-1 truncate">
              {candidateName} · CPF {request.cpf || '-'} · Cat. {request.intendedCategory || '-'}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25 transition-colors"
            title="Fechar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {result ? (
          /* ── Agendado: comprovante pronto para copiar ───────────────────── */
          <div className="p-6 flex flex-col items-center text-center gap-4">
            <div className="p-3 rounded-full bg-green-50">
              <Check className="h-9 w-9 text-green-600" />
            </div>
            <div>
              <h4 className="text-lg font-bold text-gray-900">Candidato agendado!</h4>
              <p className="text-sm text-gray-600 mt-1">
                <strong>{candidateName}</strong> entrou na banca de{' '}
                <strong className="text-red-600">{formatDate(result.schedule.date)}</strong> às{' '}
                <strong className="text-red-600">{result.schedule.time}</strong>
                {cityOf(result.schedule) && (
                  <>
                    {' '}— <strong className="text-red-600">{cityOf(result.schedule)}</strong>
                  </>
                )}{' '}
                — Categoria {result.category}.
              </p>
            </div>
            {userRole === 'OPERATOR' ? (
              <button
                onClick={handlePrintReceipt}
                className="w-full max-w-sm flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-bold text-white shadow-sm bg-blue-600 hover:bg-blue-700 transition-colors"
              >
                <Printer className="h-5 w-5" /> Imprimir comprovante de agendamento
              </button>
            ) : (
              <button
                onClick={handleCopyReceipt}
                className={`w-full max-w-sm flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-bold text-white shadow-sm transition-colors ${
                  copied ? 'bg-green-600' : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {copied ? (
                  <>
                    <Check className="h-5 w-5" /> Comprovante copiado!
                  </>
                ) : (
                  <>
                    <Copy className="h-5 w-5" /> Copiar comprovante de agendamento
                  </>
                )}
              </button>
            )}
            {error && (
              <div className="w-full max-w-sm p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
                {error}
              </div>
            )}
            <button onClick={onClose} className="text-sm font-semibold text-gray-500 hover:text-gray-700">
              Fechar
            </button>
          </div>
        ) : (
          /* ── Escolha da banca ───────────────────────────────────────────── */
          <div className="flex flex-col min-h-0 flex-1">
            <div className="px-5 py-3 border-b bg-slate-50 flex flex-col sm:flex-row gap-3 sm:items-center">
              {!isSingleCategory && (
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Categoria</span>
                  {(['A', 'B'] as const).map((cat) => (
                    <button
                      key={cat}
                      onClick={() => setCategory(cat)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                        category === cat
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white text-gray-600 border-slate-200 hover:border-blue-300'
                      }`}
                    >
                      {cat === 'A' ? '🏍️ A' : '🚗 B'}
                    </button>
                  ))}
                </div>
              )}
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar por cidade, data ou código..."
                  className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
            </div>

            {error && (
              <div className="mx-5 mt-3 p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
                {error}
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {visibleBancas.length === 0 && (
                <div className="p-8 text-center text-gray-400 text-sm">
                  Nenhuma banca aberta encontrada.
                </div>
              )}

              {visibleBancas.map((schedule) => {
                const vacancies = vacancyOf(schedule, category);
                const city = cityOf(schedule);
                const isFull = vacancies <= 0;
                const isSaving = savingId === schedule.id;

                return (
                  <div
                    key={schedule.id}
                    className={`flex items-center justify-between gap-3 p-3 rounded-xl border transition-colors ${
                      isFull
                        ? 'border-gray-100 bg-gray-50 opacity-70'
                        : 'border-slate-200 hover:border-blue-300 hover:bg-blue-50/40'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-red-600 text-base">{formatDate(schedule.date)}</span>
                        <span className="text-xs font-bold text-red-700 bg-red-50 border border-red-200 px-2 py-0.5 rounded">
                          {schedule.time}
                        </span>
                        {schedule.code && (
                          <span className="text-[10px] font-mono text-gray-400">#{schedule.code}</span>
                        )}
                        <span className="text-[10px] text-gray-500">{weekdayOf(schedule.date)}</span>
                      </div>
                      {examinerNamesOf(schedule) && (
                        <div className="text-[11px] text-gray-500 mt-1 truncate">
                          Examinador: <span className="font-medium text-gray-700">{examinerNamesOf(schedule)}</span>
                        </div>
                      )}
                      <div className="text-xs font-bold text-red-600 flex items-center gap-1 mt-0.5 min-w-0">
                        <MapPin className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{city || 'Cidade não informada'}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`text-[10px] font-bold px-2 py-1 rounded ${
                          isFull ? 'bg-gray-200 text-gray-500' : 'bg-green-100 text-green-700'
                        }`}
                      >
                        {isFull ? 'Lotada' : `${vacancies} vaga${vacancies > 1 ? 's' : ''}`}
                      </span>
                      <button
                        onClick={() => setConfirmTarget(schedule)}
                        disabled={isFull || savingId !== null}
                        className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors ${
                          isFull
                            ? 'bg-gray-200 text-gray-400 cursor-not-allowed'
                            : 'bg-blue-600 text-white hover:bg-blue-700'
                        }`}
                      >
                        {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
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

    {/* ── Confirmação antes de agendar (fixed fora do container para não cortar) ── */}
    {confirmTarget && (
      <div
        className="fixed inset-0 bg-black/50 z-[90] flex items-center justify-center p-4"
        onClick={(e) => {
          e.stopPropagation();
          setConfirmTarget(null);
        }}
      >
        <div
          className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="bg-amber-50 border-b border-amber-200 px-5 py-3 flex items-center justify-between shrink-0">
            <h4 className="text-sm font-bold text-amber-800 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4" /> Confirmar agendamento
            </h4>
            <button
              onClick={() => setConfirmTarget(null)}
              className="text-amber-700 hover:text-amber-900"
              title="Fechar"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="p-5 space-y-4 text-sm overflow-y-auto">
            <div>
              <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Candidato</div>
              <div className="font-bold text-gray-900 uppercase">{candidateName || '-'}</div>
              <div className="text-gray-600">CPF: {request.cpf || '-'}</div>
              <div className="text-gray-600">Categoria: {category}</div>
              {request.instructor && <div className="text-gray-600">Instrutor: {request.instructor}</div>}
              {request.vehiclePlate && <div className="text-gray-600">Placa: {request.vehiclePlate}</div>}
            </div>

            <div className="border-t pt-3">
              <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Banca</div>
              <div className="font-bold text-red-600 text-base">
                {formatDate(confirmTarget.date)} às {confirmTarget.time}
                {confirmTarget.code && <span className="text-gray-400 font-mono text-xs ml-2 font-normal">#{confirmTarget.code}</span>}
              </div>
              <div className="text-gray-600">{weekdayOf(confirmTarget.date)}</div>
              {examinerNamesOf(confirmTarget) && (
                <div className="text-gray-600">Examinador: {examinerNamesOf(confirmTarget)}</div>
              )}
              <div className="font-bold text-red-600">{cityOf(confirmTarget) || 'Cidade não informada'}</div>
              <div className="text-gray-500 text-xs mt-1">
                {vacancyOf(confirmTarget, category)} vaga(s) restante(s) nesta categoria
              </div>
            </div>

            {error && (
              <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
                {error}
              </div>
            )}
          </div>

          <div className="flex gap-3 px-5 pb-5 pt-2 shrink-0 border-t border-gray-100 bg-white">
            <button
              onClick={() => setConfirmTarget(null)}
              className="flex-1 py-2.5 px-4 border border-gray-300 text-gray-700 font-bold rounded-lg hover:bg-gray-50 transition-colors"
            >
              Cancelar
            </button>
            <button
              onClick={() => void handleAssign(confirmTarget)}
              disabled={savingId !== null}
              className="flex-1 py-2.5 px-4 bg-blue-600 text-white font-bold rounded-lg hover:bg-blue-700 transition-colors flex items-center justify-center gap-2"
            >
              {savingId === confirmTarget.id ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Agendando...
                </>
              ) : (
                <>
                  <Check className="h-4 w-4" /> Confirmar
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
