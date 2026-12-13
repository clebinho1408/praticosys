import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Bike,
  Car,
  CheckCircle,
  ChevronRight,
  ClipboardList,
  Clock,
  Gavel,
  RefreshCw,
  X,
  XCircle,
} from 'lucide-react';
import type { ExamRequest } from '../../types';
import {
  EXAMINER_LAUNCHABLE_RESULTS,
  type ExaminerCategoryKey,
  type ExaminerLaunchableResult,
  extractExaminerVehiclePlate,
  formatExaminerResultLabel,
  getCnhCandidatesForScheduleAndCategory,
  getExaminerCandidateResultForSchedule,
  groupExaminerCandidatesByInstructor,
  maskCpfDisplay,
  summarizeExaminerCategoryCounts,
} from '../../../../../functions/_examiner-cnh-list';

interface ExaminerCnhStudentsModalProps {
  open: boolean;
  schoolName: string;
  examDateLabel: string;
  examTimeLabel: string;
  bancaCode?: string | null;
  scheduleId: string | null;
  candidates: ExamRequest[];
  onClose: () => void;
  onLaunchResult: (
    candidate: ExamRequest,
    result: ExaminerLaunchableResult,
    reason?: string,
  ) => Promise<void>;
}

type ModalStep = 'CATEGORY' | 'INSTRUCTOR' | 'CANDIDATES';

const RESULT_OPTION_STYLES: Record<
  ExaminerLaunchableResult,
  { idle: string; selected: string; badge: string; icon: React.ReactNode }
> = {
  APTO: {
    idle: 'border-slate-200 bg-white text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/40',
    selected: 'border-emerald-600 bg-emerald-50 text-emerald-800 ring-2 ring-emerald-500/20',
    badge: 'bg-emerald-100 text-emerald-800',
    icon: <CheckCircle className="h-4 w-4 shrink-0" />,
  },
  INAPTO: {
    idle: 'border-slate-200 bg-white text-slate-700 hover:border-red-300 hover:bg-red-50/40',
    selected: 'border-red-600 bg-red-50 text-red-800 ring-2 ring-red-500/20',
    badge: 'bg-red-100 text-red-800',
    icon: <XCircle className="h-4 w-4 shrink-0" />,
  },
  FALTOU: {
    idle: 'border-slate-200 bg-white text-slate-700 hover:border-orange-300 hover:bg-orange-50/40',
    selected: 'border-orange-500 bg-orange-50 text-orange-800 ring-2 ring-orange-500/20',
    badge: 'bg-orange-100 text-orange-800',
    icon: <AlertTriangle className="h-4 w-4 shrink-0" />,
  },
  CANCELADO: {
    idle: 'border-slate-200 bg-white text-slate-700 hover:border-slate-400 hover:bg-slate-50',
    selected: 'border-slate-700 bg-slate-100 text-slate-900 ring-2 ring-slate-500/20',
    badge: 'bg-slate-200 text-slate-800',
    icon: <Ban className="h-4 w-4 shrink-0" />,
  },
};

export const ExaminerCnhStudentsModal: React.FC<ExaminerCnhStudentsModalProps> = ({
  open,
  schoolName,
  examDateLabel,
  examTimeLabel,
  bancaCode,
  scheduleId,
  candidates,
  onClose,
  onLaunchResult,
}) => {
  const [step, setStep] = useState<ModalStep>('CATEGORY');
  const [selectedCategory, setSelectedCategory] = useState<ExaminerCategoryKey | null>(null);
  const [selectedInstructorKey, setSelectedInstructorKey] = useState<string | null>(null);
  const [launchTarget, setLaunchTarget] = useState<ExamRequest | null>(null);
  const [selectedResult, setSelectedResult] = useState<ExaminerLaunchableResult | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (open) {
      setStep('CATEGORY');
      setSelectedCategory(null);
      setSelectedInstructorKey(null);
      setLaunchTarget(null);
      setSelectedResult(null);
      setCancelReason('');
      setSaving(false);
      setErrorMsg('');
    }
  }, [open, scheduleId]);

  const categoryCounts = useMemo(
    () => summarizeExaminerCategoryCounts(candidates, scheduleId),
    [candidates, scheduleId],
  );

  const categoryCandidates = useMemo(() => {
    if (!selectedCategory) return [];
    return getCnhCandidatesForScheduleAndCategory(candidates, scheduleId, selectedCategory);
  }, [candidates, scheduleId, selectedCategory]);

  const instructorGroups = useMemo(() => {
    if (!selectedCategory) return [];
    return groupExaminerCandidatesByInstructor(categoryCandidates, selectedCategory, scheduleId);
  }, [categoryCandidates, selectedCategory, scheduleId]);

  const activeInstructorGroup = useMemo(
    () => instructorGroups.find(g => g.instructorKey === selectedInstructorKey) ?? null,
    [instructorGroups, selectedInstructorKey],
  );

  if (!open) return null;

  const handleBack = () => {
    if (step === 'CANDIDATES') {
      setStep('INSTRUCTOR');
      setSelectedInstructorKey(null);
      return;
    }
    if (step === 'INSTRUCTOR') {
      setStep('CATEGORY');
      setSelectedCategory(null);
    }
  };

  const openLaunchModal = (candidate: ExamRequest) => {
    setLaunchTarget(candidate);
    setSelectedResult(null);
    setCancelReason('');
    setErrorMsg('');
  };

  const closeLaunchModal = () => {
    if (saving) return;
    setLaunchTarget(null);
    setSelectedResult(null);
    setCancelReason('');
    setErrorMsg('');
  };

  const handleConfirmResult = async () => {
    if (!launchTarget || !selectedResult || saving) return;
    const trimmedReason = cancelReason.trim();
    if (selectedResult === 'CANCELADO' && !trimmedReason) {
      setErrorMsg('Informe o motivo do cancelamento.');
      return;
    }
    setSaving(true);
    setErrorMsg('');
    try {
      await onLaunchResult(
        launchTarget,
        selectedResult,
        selectedResult === 'CANCELADO' ? trimmedReason : undefined,
      );
      setLaunchTarget(null);
      setSelectedResult(null);
      setCancelReason('');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Não foi possível registrar o resultado do candidato.');
    } finally {
      setSaving(false);
    }
  };

  const modalTitle =
    step === 'CATEGORY'
      ? 'Alunos Agendados'
      : step === 'INSTRUCTOR'
        ? `${selectedCategory === 'A' ? 'Moto' : 'Carro'} — Instrutores`
        : activeInstructorGroup?.instructorLabel || 'Candidatos';

  const canConfirmLaunch =
    Boolean(selectedResult) &&
    (selectedResult !== 'CANCELADO' || cancelReason.trim().length > 0);

  return (
    <>
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[60] flex items-center justify-center p-3 sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-label={modalTitle}
      >
        <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[88vh] flex flex-col overflow-hidden animate-in fade-in zoom-in duration-200">
          {/* Header */}
          <div className="p-4 bg-emerald-700 text-white flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              {step !== 'CATEGORY' ? (
                <button
                  type="button"
                  onClick={handleBack}
                  className="p-1.5 hover:bg-white/20 rounded-full transition-colors shrink-0"
                  aria-label="Voltar"
                  title="Voltar"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
              ) : (
                <ClipboardList className="h-5 w-5 shrink-0 text-emerald-100" />
              )}
              <div className="min-w-0">
                <h2 className="font-bold text-sm sm:text-base uppercase tracking-tight truncate">
                  {modalTitle}
                </h2>
                <p className="text-[11px] text-emerald-100 truncate">
                  {schoolName} • {examDateLabel} {examTimeLabel}
                  {bancaCode ? ` • ${bancaCode}` : ''}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 hover:bg-white/20 rounded-full transition-colors shrink-0"
              aria-label="Fechar modal de alunos"
              title="Fechar"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Body */}
          <div className="p-4 overflow-y-auto space-y-3 flex-1 bg-slate-50">
            {!scheduleId ? (
              <div className="bg-white border border-slate-200 rounded-xl p-6 text-center space-y-2">
                <ClipboardList className="h-10 w-10 text-slate-300 mx-auto" />
                <p className="text-sm font-semibold text-slate-700">
                  Nenhuma banca CNH do Brasil vinculada a esta prova confirmada.
                </p>
                <p className="text-xs text-slate-500">
                  Quando houver uma banca CNH do Brasil aberta ou fechada para esta data e horário, os alunos aparecerão aqui.
                </p>
              </div>
            ) : step === 'CATEGORY' ? (
              <div className="space-y-3">
                <p className="text-xs font-bold text-slate-500 uppercase tracking-wider px-0.5">
                  Selecione a categoria
                </p>

                {/* Card Moto (Cat. A) */}
                <button
                  type="button"
                  data-testid="examiner-cnh-cat-moto"
                  onClick={() => {
                    setSelectedCategory('A');
                    setSelectedInstructorKey(null);
                    setStep('INSTRUCTOR');
                  }}
                  className="w-full text-left bg-white hover:bg-emerald-50/50 border border-slate-200 hover:border-emerald-300 rounded-xl p-4 shadow-sm transition-all flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="h-12 w-12 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                      <Bike className="h-6 w-6" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-base font-black text-slate-800 uppercase">Moto</span>
                        <span className="text-[11px] font-bold bg-slate-100 text-slate-600 px-2 py-0.5 rounded">
                          Cat. A
                        </span>
                      </div>
                      <div className="text-[11px] sm:text-xs text-slate-600 mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                        <span className="font-bold text-slate-800 whitespace-nowrap">
                          {categoryCounts.A.total} {categoryCounts.A.total === 1 ? 'aluno' : 'alunos'}
                        </span>
                        <span className="text-amber-700 font-semibold whitespace-nowrap">
                          {categoryCounts.A.pending} aguardando
                        </span>
                        <span className="text-emerald-700 font-semibold whitespace-nowrap">
                          {categoryCounts.A.completed} {categoryCounts.A.completed === 1 ? 'realizado' : 'realizados'}
                        </span>
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="h-5 w-5 text-slate-400 shrink-0" />
                </button>

                {/* Card Carro (Cat. B) */}
                <button
                  type="button"
                  data-testid="examiner-cnh-cat-carro"
                  onClick={() => {
                    setSelectedCategory('B');
                    setSelectedInstructorKey(null);
                    setStep('INSTRUCTOR');
                  }}
                  className="w-full text-left bg-white hover:bg-emerald-50/50 border border-slate-200 hover:border-emerald-300 rounded-xl p-4 shadow-sm transition-all flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="h-12 w-12 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                      <Car className="h-6 w-6" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-base font-black text-slate-800 uppercase">Carro</span>
                        <span className="text-[11px] font-bold bg-slate-100 text-slate-600 px-2 py-0.5 rounded">
                          Cat. B
                        </span>
                      </div>
                      <div className="text-[11px] sm:text-xs text-slate-600 mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                        <span className="font-bold text-slate-800 whitespace-nowrap">
                          {categoryCounts.B.total} {categoryCounts.B.total === 1 ? 'aluno' : 'alunos'}
                        </span>
                        <span className="text-amber-700 font-semibold whitespace-nowrap">
                          {categoryCounts.B.pending} aguardando
                        </span>
                        <span className="text-emerald-700 font-semibold whitespace-nowrap">
                          {categoryCounts.B.completed} {categoryCounts.B.completed === 1 ? 'realizado' : 'realizados'}
                        </span>
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="h-5 w-5 text-slate-400 shrink-0" />
                </button>
              </div>
            ) : step === 'INSTRUCTOR' ? (
              <div className="space-y-3">
                <p className="text-xs font-bold text-slate-500 uppercase tracking-wider px-0.5">
                  Selecione o instrutor ({selectedCategory === 'A' ? 'Moto' : 'Carro'})
                </p>
                {instructorGroups.length === 0 ? (
                  <div className="bg-white border border-slate-200 rounded-xl p-6 text-center">
                    <p className="text-sm text-slate-500 italic">
                      Nenhum aluno agendado na categoria {selectedCategory === 'A' ? 'Moto' : 'Carro'} para esta prova.
                    </p>
                  </div>
                ) : (
                  instructorGroups.map(group => (
                    <button
                      key={group.instructorKey}
                      type="button"
                      data-testid={`examiner-cnh-instructor-${group.instructorKey}`}
                      onClick={() => {
                        setSelectedInstructorKey(group.instructorKey);
                        setStep('CANDIDATES');
                      }}
                      className="w-full text-left bg-white hover:bg-emerald-50/50 border border-slate-200 hover:border-emerald-300 rounded-xl p-4 shadow-sm transition-all flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="font-black text-slate-800 text-sm uppercase break-words">
                          {group.instructorLabel}
                        </div>
                        <div className="text-[11px] sm:text-xs text-slate-600 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                          <span className="font-bold text-slate-800 whitespace-nowrap">
                            {group.total} {group.total === 1 ? 'aluno' : 'alunos'}
                          </span>
                          <span className="text-amber-700 font-semibold whitespace-nowrap">
                            {group.pending} aguardando
                          </span>
                          <span className="text-emerald-700 font-semibold whitespace-nowrap">
                            {group.completed} {group.completed === 1 ? 'realizado' : 'realizados'}
                          </span>
                        </div>
                      </div>
                      <ChevronRight className="h-5 w-5 text-slate-400 shrink-0" />
                    </button>
                  ))
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 text-xs text-slate-600 px-0.5">
                  <span className="font-bold uppercase tracking-wider">
                    Candidatos ({activeInstructorGroup?.total ?? 0})
                  </span>
                  <span className="whitespace-nowrap">
                    {activeInstructorGroup?.pending ?? 0} aguardando • {activeInstructorGroup?.completed ?? 0}{' '}
                    {(activeInstructorGroup?.completed ?? 0) === 1 ? 'realizado' : 'realizados'}
                  </span>
                </div>

                {!activeInstructorGroup || activeInstructorGroup.candidates.length === 0 ? (
                  <div className="bg-white border border-slate-200 rounded-xl p-6 text-center">
                    <p className="text-sm text-slate-500 italic">
                      Nenhum candidato encontrado para este instrutor.
                    </p>
                  </div>
                ) : (
                  activeInstructorGroup.candidates.map(candidate => {
                    const resolved = getExaminerCandidateResultForSchedule(candidate, scheduleId);
                    const displayName = (candidate.socialName || candidate.studentName || '-').toUpperCase();
                    const maskedCpf = maskCpfDisplay(candidate.cpf);
                    const plate = selectedCategory
                      ? extractExaminerVehiclePlate(candidate.vehiclePlate, selectedCategory)
                      : '';
                    const resultStyle = resolved.result ? RESULT_OPTION_STYLES[resolved.result] : null;
                    const cardTone = resolved.launched
                      ? resolved.result === 'INAPTO'
                        ? 'bg-red-50/60 border-red-200'
                        : resolved.result === 'FALTOU'
                          ? 'bg-orange-50/60 border-orange-200'
                          : resolved.result === 'CANCELADO'
                            ? 'bg-slate-100/80 border-slate-300'
                            : 'bg-emerald-50/70 border-emerald-200'
                      : 'bg-white border-slate-200';

                    return (
                      <div
                        key={candidate.id}
                        data-testid={`examiner-cnh-candidate-${candidate.id}`}
                        className={`rounded-xl border p-4 shadow-sm space-y-3 transition-colors ${cardTone}`}
                      >
                        <div className="space-y-1.5 text-sm">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-slate-700">Resultado:</span>
                            {resolved.launched ? (
                              resolved.result && resultStyle ? (
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-extrabold uppercase ${resultStyle.badge}`}
                                >
                                  {resultStyle.icon}
                                  {formatExaminerResultLabel(resolved.result)}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-xs font-extrabold uppercase">
                                  <CheckCircle className="h-3.5 w-3.5" />
                                  Realizado
                                </span>
                              )
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-xs font-extrabold uppercase">
                                <Clock className="h-3.5 w-3.5" />
                                Aguardando
                              </span>
                            )}
                          </div>
                          <div className="text-slate-700">
                            <span className="font-bold">CPF:</span>{' '}
                            <span className="font-mono font-semibold tracking-wide">{maskedCpf}</span>
                          </div>
                          <div className="text-slate-900 break-words">
                            <span className="font-bold text-slate-700">NOME:</span>{' '}
                            <span className="font-black uppercase">{displayName}</span>
                          </div>
                          <div className="text-slate-700">
                            <span className="font-bold">Placa:</span>{' '}
                            {plate ? (
                              <span className="font-mono font-bold text-slate-900 uppercase">{plate}</span>
                            ) : (
                              <span className="text-slate-400 italic text-xs">Não informada</span>
                            )}
                          </div>
                          {resolved.result === 'CANCELADO' && resolved.reason && (
                            <div className="text-xs text-slate-600 bg-white/80 border border-slate-200 rounded-lg px-2.5 py-1.5 break-words">
                              <span className="font-bold text-slate-700">Motivo:</span> {resolved.reason}
                            </div>
                          )}
                        </div>

                        {!resolved.launched && (
                          <div className="pt-1">
                            <button
                              type="button"
                              data-testid={`launch-result-btn-${candidate.id}`}
                              onClick={() => openLaunchModal(candidate)}
                              className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white font-bold text-sm shadow-sm transition-colors flex items-center justify-center gap-2"
                            >
                              <Gavel className="h-4 w-4" />
                              Lançar Resultado
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="p-3 sm:p-4 bg-white border-t border-slate-200 shrink-0 flex items-center justify-between gap-2">
            {step !== 'CATEGORY' ? (
              <button
                type="button"
                onClick={handleBack}
                className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-sm transition-colors flex items-center gap-1.5"
              >
                <ArrowLeft className="h-4 w-4" />
                Voltar
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold text-sm transition-colors"
            >
              Fechar
            </button>
          </div>
        </div>
      </div>

      {/* Modal: Lançar Resultado */}
      {launchTarget && (
        <div
          className="fixed inset-0 bg-black/65 backdrop-blur-sm z-[70] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Lançar Resultado"
        >
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden animate-in fade-in zoom-in duration-150">
            <div className="p-4 bg-emerald-700 text-white flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Gavel className="h-5 w-5 shrink-0 text-emerald-100" />
                <h3 className="text-base font-bold uppercase tracking-tight truncate">
                  Lançar Resultado
                </h3>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={closeLaunchModal}
                className="p-1 hover:bg-white/20 rounded-full transition-colors disabled:opacity-50"
                aria-label="Fechar lançamento de resultado"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-4 space-y-4 max-h-[75vh] overflow-y-auto">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs space-y-1 text-slate-700">
                <div className="break-words">
                  <span className="font-bold">NOME:</span>{' '}
                  <span className="font-black uppercase text-slate-900">
                    {(launchTarget.socialName || launchTarget.studentName || '-').toUpperCase()}
                  </span>
                </div>
                <div>
                  <span className="font-bold">CPF:</span>{' '}
                  <span className="font-mono font-semibold">{maskCpfDisplay(launchTarget.cpf)}</span>
                </div>
                <div>
                  <span className="font-bold">Placa:</span>{' '}
                  <span className="font-mono font-semibold uppercase">
                    {(selectedCategory
                      ? extractExaminerVehiclePlate(launchTarget.vehiclePlate, selectedCategory)
                      : '') || 'Não informada'}
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Selecione o resultado ({selectedCategory === 'A' ? 'Moto' : 'Carro'})
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  {EXAMINER_LAUNCHABLE_RESULTS.map((resOption) => {
                    const isSelected = selectedResult === resOption;
                    const optStyle = RESULT_OPTION_STYLES[resOption];
                    return (
                      <button
                        key={resOption}
                        type="button"
                        data-testid={`result-option-${resOption}`}
                        disabled={saving}
                        onClick={() => {
                          setSelectedResult(resOption);
                          setErrorMsg('');
                        }}
                        className={`py-3 px-3 rounded-xl border-2 font-bold text-sm transition-all flex items-center justify-center gap-2 ${
                          isSelected ? optStyle.selected : optStyle.idle
                        } disabled:opacity-50`}
                      >
                        {optStyle.icon}
                        {formatExaminerResultLabel(resOption)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {selectedResult === 'CANCELADO' && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="examiner-cancel-reason"
                    className="block text-xs font-bold text-slate-700 uppercase tracking-wider"
                  >
                    Motivo do Cancelamento <span className="text-red-600">*</span>
                  </label>
                  <textarea
                    id="examiner-cancel-reason"
                    data-testid="examiner-cancel-reason-input"
                    rows={3}
                    value={cancelReason}
                    disabled={saving}
                    onChange={(e) => {
                      setCancelReason(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                    placeholder="Descreva o motivo do cancelamento..."
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
                  />
                </div>
              )}

              {errorMsg && (
                <p className="text-xs font-semibold text-red-600 bg-red-50 border border-red-200 rounded-lg p-2.5">
                  {errorMsg}
                </p>
              )}
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-100 flex justify-end gap-2.5">
              <button
                type="button"
                disabled={saving}
                onClick={closeLaunchModal}
                className="px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-bold text-sm disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={saving || !canConfirmLaunch}
                data-testid="confirm-launch-result-btn"
                onClick={handleConfirmResult}
                className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-sm flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
                {saving ? 'Salvando...' : 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
