import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Accessibility,
  AlertTriangle,
  Ban,
  Calendar,
  Car,
  ChevronDown,
  ChevronUp,
  Edit2,
  Loader2,
  MapPin,
  Plus,
  Scale,
  Search,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import { useCpfAutofill } from '../hooks/useCpfAutofill';
import { cleanCpf, isValidCpf } from '../services/cpfAutofill';
import {
  City,
  ExamRequest,
  ExamStatus,
  ExamType,
  RequestSource,
  RequestType,
  SystemSettings,
  User,
  UserRole,
} from '../types';

interface Props {
  user: User;
}

type ModalTab = 'dados' | 'veiculo';

type PcdStatus = ExamStatus | 'WAITING_CONFIRMATION';

interface CondutorFormState {
  status: PcdStatus;
  cpf: string;
  studentName: string;
  phone: string;
  city: string;
  intendedCategory: string;
  cnhRestriction: string;
  vehiclePlate: string;
  observation: string;
}

const EMPTY_FORM: CondutorFormState = {
  status: ExamStatus.WAITING_SCHEDULING,
  cpf: '',
  studentName: '',
  phone: '',
  city: '',
  intendedCategory: 'B',
  cnhRestriction: '',
  vehiclePlate: '',
  observation: '',
};

interface PcdStatusConfig {
  status: PcdStatus;
  label: string;
  cardBorder: string;
  headerBg: string;
  headerText: string;
  countText: string;
}

const PCD_STATUS_LIST: PcdStatusConfig[] = [
  {
    status: ExamStatus.IN_ANALYSIS,
    label: 'Aguardando Recurso',
    cardBorder: 'border-amber-300',
    headerBg: 'bg-amber-100/80 hover:bg-amber-100',
    headerText: 'text-amber-950',
    countText: 'text-amber-800',
  },
  {
    status: ExamStatus.WAITING_SCHEDULING,
    label: 'Aguardando agendamento',
    cardBorder: 'border-blue-300',
    headerBg: 'bg-blue-100/80 hover:bg-blue-100',
    headerText: 'text-blue-950',
    countText: 'text-blue-800',
  },
  {
    status: 'WAITING_CONFIRMATION',
    label: 'Aguardando confirmação',
    cardBorder: 'border-orange-300',
    headerBg: 'bg-orange-100/80 hover:bg-orange-100',
    headerText: 'text-orange-950',
    countText: 'text-orange-800',
  },
  {
    status: ExamStatus.SCHEDULED,
    label: 'Agendado',
    cardBorder: 'border-teal-300',
    headerBg: 'bg-teal-100/80 hover:bg-teal-100',
    headerText: 'text-teal-950',
    countText: 'text-teal-800',
  },
  {
    status: ExamStatus.WAITING_RESULT,
    label: 'Aguardando resultado',
    cardBorder: 'border-purple-300',
    headerBg: 'bg-purple-100/80 hover:bg-purple-100',
    headerText: 'text-purple-950',
    countText: 'text-purple-800',
  },
  {
    status: ExamStatus.DONE,
    label: 'Realizado',
    cardBorder: 'border-green-300',
    headerBg: 'bg-green-100/80 hover:bg-green-100',
    headerText: 'text-green-950',
    countText: 'text-green-800',
  },
  {
    status: ExamStatus.CANCELLED,
    label: 'Cancelado',
    cardBorder: 'border-red-300',
    headerBg: 'bg-red-100/80 hover:bg-red-100',
    headerText: 'text-red-950',
    countText: 'text-red-800',
  },
];

const formatCnhRestriction = (value: string): string => {
  const letters = value.replace(/[^a-zA-Z]/g, '').toUpperCase();
  return letters.split('').join(', ');
};

const parseRestrictionLetters = (value: string): string[] => {
  const letters = value.replace(/[^a-zA-Z]/g, '').toUpperCase().split('');
  return Array.from(new Set(letters));
};

const formatCpf = (value: string): string => {
  const digits = value.replace(/\D/g, '').slice(0, 11);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
  if (digits.length <= 9) return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
};

const formatPhone = (value: string): string => {
  const digits = value.replace(/\D/g, '').slice(0, 11);
  if (digits.length <= 2) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
};

const formatDateShort = (value?: string): string => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
};

const isPcdRecord = (req: ExamRequest): boolean =>
  req.modulo ? req.modulo === 'PCD' : req.examType === ExamType.PCD || req.schoolId === 'PCD';

/**
 * Página exclusiva e independente do módulo Exame Prático PCD — Condutores.
 * Opera exclusivamente sobre a tabela dedicada `solicitacoes_pcd` (modulo = 'PCD'),
 * sem compartilhar tela com CNH do Brasil / CFC e sem vínculo com bancas.
 */
export default function PCDCondutores({ user }: Props) {
  const [condutores, setCondutores] = useState<ExamRequest[]>([]);
  const [cities, setCities] = useState<City[]>([]);
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  // Todos os cards iniciam fechados; usuário clica para abrir/fechar cada status.
  const [expandedCards, setExpandedCards] = useState<Partial<Record<PcdStatus, boolean>>>({});

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<ModalTab>('dados');
  const [editingRecord, setEditingRecord] = useState<ExamRequest | null>(null);
  const [form, setForm] = useState<CondutorFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [restrictionModalData, setRestrictionModalData] = useState<{
    isOpen: boolean;
    restrictions: string;
  }>({ isOpen: false, restrictions: '' });

  const [deleteTarget, setDeleteTarget] = useState<ExamRequest | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [scheduleTarget, setScheduleTarget] = useState<ExamRequest | null>(null);
  const [scheduleDate, setScheduleDate] = useState('');
  const [scheduleTime, setScheduleTime] = useState('');
  const [scheduleLocation, setScheduleLocation] = useState('');
  const [scheduling, setScheduling] = useState(false);
  const [scheduleError, setScheduleError] = useState<string | null>(null);

  const [moveTarget, setMoveTarget] = useState<{
    record: ExamRequest;
    status: ExamStatus.IN_ANALYSIS | ExamStatus.CANCELLED;
  } | null>(null);
  const [moving, setMoving] = useState(false);

  const canDelete = user.role === UserRole.ADMIN;
  const canEdit =
    user.role === UserRole.ADMIN ||
    user.role === UserRole.SUPERVISOR ||
    user.role === UserRole.OPERATOR;

  const cpfAutofill = useCpfAutofill({
    open: isModalOpen,
    recordId: editingRecord?.id,
    enabled: settings?.cnhCpfAutofillEnabled === true && canEdit,
    cpf: form.cpf,
    name: form.studentName,
    setName: (name) => setForm((f) => ({ ...f, studentName: name })),
    module: 'PCD',
  });

  const cpfDigits = cleanCpf(form.cpf);
  const cpfHasInvalidValue = cpfDigits.length === 11 && !isValidCpf(cpfDigits);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [allRequests, allCities, appSettings] = await Promise.all([
        api.getRequests(),
        api.getCities().catch(() => [] as City[]),
        api.getSettings().catch(() => null),
      ]);
      const onlyPcd = (Array.isArray(allRequests) ? allRequests : [])
        .filter(isPcdRecord)
        .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      setCondutores(onlyPcd);
      setCities(Array.isArray(allCities) ? allCities : []);
      if (appSettings) setSettings(appSettings);
    } catch (err: any) {
      setLoadError(err?.message || 'Não foi possível carregar os condutores PCD.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  const toggleCard = (status: PcdStatus) => {
    setExpandedCards((prev) => ({ ...prev, [status]: !prev[status] }));
  };

  const openScheduleModal = (record: ExamRequest) => {
    setScheduleTarget(record);
    setScheduleDate(record.scheduledDate || '');
    setScheduleTime(record.scheduledTime || '');
    setScheduleLocation(record.address || settings?.pcdDefaultExamAddress || '');
    setScheduleError(null);
  };

  const closeScheduleModal = () => {
    if (scheduling) return;
    setScheduleTarget(null);
    setScheduleError(null);
  };

  const handleConfirmSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scheduleTarget || scheduling) return;

    const cleanDate = scheduleDate.trim();
    const cleanTime = scheduleTime.trim();
    const cleanLocation = scheduleLocation.trim();

    if (!cleanDate) {
      setScheduleError('Informe a data do exame.');
      return;
    }
    if (!cleanTime) {
      setScheduleError('Informe a hora do exame.');
      return;
    }
    if (!cleanLocation) {
      setScheduleError('Informe o local padrão do exame.');
      return;
    }

    setScheduling(true);
    setScheduleError(null);
    try {
      await api.updateRequest(scheduleTarget.id, {
        scheduledDate: cleanDate,
        scheduledTime: cleanTime,
        address: cleanLocation,
        status: 'WAITING_CONFIRMATION' as ExamStatus,
        examType: ExamType.PCD,
        modulo: 'PCD',
      });
      setScheduleTarget(null);
      await fetchData();
    } catch (err: any) {
      setScheduleError(err?.message || 'Não foi possível agendar o condutor.');
    } finally {
      setScheduling(false);
    }
  };

  const handleConfirmMoveStatus = async () => {
    if (!moveTarget || moving) return;
    setMoving(true);
    try {
      await api.updateRequest(moveTarget.record.id, {
        status: moveTarget.status,
        examType: ExamType.PCD,
        modulo: 'PCD',
      });
      setMoveTarget(null);
      await fetchData();
    } catch (err: any) {
      setLoadError(err?.message || 'Não foi possível alterar o status do condutor.');
      setMoveTarget(null);
    } finally {
      setMoving(false);
    }
  };

  const filteredCondutores = useMemo(() => {
    const term = search.trim().toLowerCase();
    const digits = search.replace(/\D/g, '');
    return condutores.filter((c) => {
      if (statusFilter !== 'ALL' && (c.status as PcdStatus) !== statusFilter) return false;
      if (!term) return true;
      const haystack = [c.studentName, c.city, c.cnhRestriction, c.vehiclePlate]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      const cpfDigits = String(c.cpf || '').replace(/\D/g, '');
      const phoneDigits = String(c.phone || '').replace(/\D/g, '');
      return (
        haystack.includes(term) ||
        (digits.length > 0 && (cpfDigits.includes(digits) || phoneDigits.includes(digits)))
      );
    });
  }, [condutores, search, statusFilter]);

  const groupedByStatus = useMemo(() => {
    const groups = new Map<PcdStatus, ExamRequest[]>();
    for (const cfg of PCD_STATUS_LIST) groups.set(cfg.status, []);
    for (const item of filteredCondutores) {
      const status = item.status as PcdStatus;
      const target: PcdStatus = groups.has(status) ? status : ExamStatus.WAITING_SCHEDULING;
      groups.get(target)!.push(item);
    }
    return groups;
  }, [filteredCondutores]);

  const visibleStatuses = useMemo(
    () =>
      statusFilter === 'ALL'
        ? PCD_STATUS_LIST
        : PCD_STATUS_LIST.filter((cfg) => cfg.status === statusFilter),
    [statusFilter],
  );

  const counts = useMemo(() => {
    const total = condutores.length;
    const active = condutores.filter(
      (c) => c.status !== ExamStatus.DONE && c.status !== ExamStatus.CANCELLED,
    ).length;
    const done = condutores.filter((c) => c.status === ExamStatus.DONE).length;
    return { total, active, done };
  }, [condutores]);

  const openCreateModal = () => {
    setEditingRecord(null);
    setForm({ ...EMPTY_FORM, status: ExamStatus.WAITING_SCHEDULING });
    setActiveTab('dados');
    setFormError(null);
    setIsModalOpen(true);
  };

  const openEditModal = (record: ExamRequest) => {
    const validStatus: PcdStatus = PCD_STATUS_LIST.some((cfg) => cfg.status === (record.status as PcdStatus))
      ? (record.status as PcdStatus)
      : ExamStatus.WAITING_SCHEDULING;
    setEditingRecord(record);
    setForm({
      status: validStatus,
      cpf: cleanCpf(record.cpf || ''),
      studentName: record.studentName || '',
      phone: record.phone ? formatPhone(record.phone) : '',
      city: record.city || '',
      intendedCategory: record.intendedCategory || 'B',
      cnhRestriction: record.cnhRestriction ? formatCnhRestriction(record.cnhRestriction) : '',
      vehiclePlate: record.vehiclePlate || '',
      observation: record.observation || '',
    });
    setActiveTab('dados');
    setFormError(null);
    setIsModalOpen(true);
  };

  const closeModal = () => {
    if (saving) return;
    setIsModalOpen(false);
    setEditingRecord(null);
    setFormError(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || saving) return;

    const cleanName = form.studentName.trim().toUpperCase();
    const cleanCpfValue = cleanCpf(form.cpf);
    const phoneDigits = form.phone.replace(/\D/g, '');
    const cleanCity = form.city.trim();
    const cleanCategory = form.intendedCategory.trim();
    const cleanRestriction = formatCnhRestriction(form.cnhRestriction);
    const cleanPlate = form.vehiclePlate.trim().toUpperCase();

    if (cleanCpfValue.length !== 11 || !isValidCpf(cleanCpfValue)) {
      setActiveTab('dados');
      setFormError(
        cleanCpfValue.length === 0
          ? 'Informe o CPF do condutor.'
          : 'CPF inválido. Confira os 11 dígitos informados.',
      );
      return;
    }
    if (!cleanName) {
      setActiveTab('dados');
      setFormError('Informe o nome completo do condutor.');
      return;
    }
    if (phoneDigits.length < 10) {
      setActiveTab('dados');
      setFormError('Informe um telefone válido com DDD.');
      return;
    }
    if (!cleanCity) {
      setActiveTab('dados');
      setFormError('Informe a cidade do condutor.');
      return;
    }
    if (!cleanCategory) {
      setActiveTab('veiculo');
      setFormError('Selecione a categoria pretendida.');
      return;
    }
    if (!cleanRestriction) {
      setActiveTab('veiculo');
      setFormError('Informe a restrição da CNH.');
      return;
    }

    setSaving(true);
    setFormError(null);

    const payload: Partial<ExamRequest> = {
      status: (editingRecord ? form.status : ExamStatus.WAITING_SCHEDULING) as ExamStatus,
      cpf: cleanCpfValue,
      studentName: cleanName,
      phone: form.phone.trim(),
      city: cleanCity,
      intendedCategory: cleanCategory,
      cnhRestriction: cleanRestriction,
      vehiclePlate: cleanPlate || undefined,
      observation: form.observation.trim() || undefined,
      examType: ExamType.PCD,
      modulo: 'PCD',
      source: RequestSource.STUDENT_DIRECT,
      schoolId: 'PCD',
      requestType: editingRecord?.requestType || RequestType.EXTRA,
    };

    try {
      if (editingRecord) {
        await api.updateRequest(editingRecord.id, payload);
      } else {
        await api.createRequest(payload);
      }
      setIsModalOpen(false);
      setEditingRecord(null);
      await fetchData();
    } catch (err: any) {
      setFormError(err?.message || 'Não foi possível salvar o condutor.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await api.deleteRequest(deleteTarget.id);
      setDeleteTarget(null);
      await fetchData();
    } catch (err: any) {
      setLoadError(err?.message || 'Não foi possível excluir o condutor.');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Cabeçalho e resumo numérico */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2.5">
            <Accessibility className="h-6 w-6 text-blue-600 shrink-0" />
            Condutores PCD
          </h1>
          <div className="mt-1.5 flex items-center flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500 tabular-nums">
            <span>
              <strong className="text-slate-800">{counts.total}</strong> cadastrado{counts.total === 1 ? '' : 's'}
            </span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span>
              <strong className="text-slate-800">{counts.active}</strong> em andamento
            </span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span>
              <strong className="text-slate-800">{counts.done}</strong> realizado{counts.done === 1 ? '' : 's'}
            </span>
          </div>
        </div>

        {canEdit && (
          <button
            onClick={openCreateModal}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4 shrink-0" /> Novo Condutor
          </button>
        )}
      </div>

      {/* Barra de busca e filtro */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nome, CPF, cidade, restrição ou placa..."
            className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-lg text-sm text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 outline-none transition-colors"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3.5 py-2.5 bg-white border border-slate-200 rounded-lg text-sm text-slate-700 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 outline-none transition-colors sm:w-60"
        >
          <option value="ALL">Todos os status</option>
          {PCD_STATUS_LIST.map((cfg) => (
            <option key={cfg.status} value={cfg.status}>
              {cfg.label}
            </option>
          ))}
        </select>
      </div>

      {loadError && (
        <div className="px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
          {loadError}
        </div>
      )}

      {/* Cards coloridos por status (todos sempre fechados ao carregar) */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl py-16 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Carregando condutores...
        </div>
      ) : (
        <div className="space-y-3">
          {visibleStatuses.map((cfg) => {
            const items = groupedByStatus.get(cfg.status) || [];
            const isOpen = Boolean(expandedCards[cfg.status]);

            return (
              <section
                key={cfg.status}
                className={`bg-white border ${cfg.cardBorder} rounded-xl overflow-hidden transition-colors`}
              >
                <button
                  type="button"
                  onClick={() => toggleCard(cfg.status)}
                  aria-expanded={isOpen}
                  className={`w-full px-5 py-4 flex items-center justify-between gap-4 text-left transition-colors ${cfg.headerBg} ${
                    isOpen ? `border-b ${cfg.cardBorder}` : ''
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <h2 className={`text-sm font-bold tracking-tight truncate ${cfg.headerText}`}>
                      {cfg.label}
                    </h2>
                    <span className={`text-xs font-semibold tabular-nums whitespace-nowrap ${cfg.countText}`}>
                      {items.length} condutor{items.length === 1 ? '' : 'es'}
                    </span>
                  </div>
                  {isOpen ? (
                    <ChevronUp className={`h-5 w-5 shrink-0 ${cfg.countText}`} />
                  ) : (
                    <ChevronDown className={`h-5 w-5 shrink-0 ${cfg.countText}`} />
                  )}
                </button>

                {isOpen && (
                  items.length === 0 ? (
                    <div className="px-5 py-8 text-center text-sm text-slate-500">
                      Nenhum condutor neste status.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          {cfg.status === ExamStatus.WAITING_SCHEDULING ? (
                            <tr className="border-b border-slate-200 bg-slate-50/60 text-xs font-semibold text-slate-500">
                              <th className="px-5 py-3">Cadastro</th>
                              <th className="px-5 py-3">CPF</th>
                              <th className="px-5 py-3">Nome completo</th>
                              <th className="px-5 py-3">Cidade</th>
                              <th className="px-5 py-3">Categoria</th>
                              <th className="px-5 py-3">Restrição CNH</th>
                              <th className="px-5 py-3 text-right">Ações</th>
                            </tr>
                          ) : (
                            <tr className="border-b border-slate-200 bg-slate-50/60 text-xs font-semibold text-slate-500">
                              <th className="px-5 py-3">CPF</th>
                              <th className="px-5 py-3">Nome completo</th>
                              <th className="px-5 py-3">Telefone</th>
                              <th className="px-5 py-3">Cidade</th>
                              <th className="px-5 py-3">Categoria</th>
                              <th className="px-5 py-3">Restrição CNH</th>
                              <th className="px-5 py-3">Placa</th>
                              <th className="px-5 py-3">Cadastro</th>
                              <th className="px-5 py-3 text-right">Ações</th>
                            </tr>
                          )}
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-sm">
                          {items.map((item) =>
                            cfg.status === ExamStatus.WAITING_SCHEDULING ? (
                              <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                                <td className="px-5 py-3.5 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                                  {formatDateShort(item.createdAt)}
                                </td>
                                <td className="px-5 py-3.5 font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                                  {item.cpf ? formatCpf(item.cpf) : '-'}
                                </td>
                                <td className="px-5 py-3.5 font-semibold text-slate-900 uppercase">
                                  {item.studentName || '-'}
                                </td>
                                <td className="px-5 py-3.5 text-slate-700 whitespace-nowrap">
                                  {item.city || '-'}
                                </td>
                                <td className="px-5 py-3.5 font-semibold text-slate-800 whitespace-nowrap">
                                  {item.intendedCategory || '-'}
                                </td>
                                <td className="px-5 py-3.5 text-xs whitespace-nowrap">
                                  {item.cnhRestriction ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setRestrictionModalData({
                                          isOpen: true,
                                          restrictions: formatCnhRestriction(item.cnhRestriction || ''),
                                        })
                                      }
                                      className="font-bold text-orange-600 hover:text-orange-800 hover:underline"
                                      title={`Restrições: ${item.cnhRestriction}`}
                                    >
                                      {formatCnhRestriction(item.cnhRestriction)}
                                    </button>
                                  ) : (
                                    <span className="text-slate-400">-</span>
                                  )}
                                </td>
                                <td className="px-5 py-3.5 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1.5">
                                    {canEdit && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setMoveTarget({
                                              record: item,
                                              status: ExamStatus.IN_ANALYSIS,
                                            })
                                          }
                                          className="p-2 rounded-lg text-amber-600 hover:text-amber-800 hover:bg-amber-50 transition-colors"
                                          title="Mover para Aguardando Recurso"
                                        >
                                          <Scale className="h-4 w-4" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setMoveTarget({
                                              record: item,
                                              status: ExamStatus.CANCELLED,
                                            })
                                          }
                                          className="p-2 rounded-lg text-red-600 hover:text-red-800 hover:bg-red-50 transition-colors"
                                          title="Mover para Cancelado"
                                        >
                                          <Ban className="h-4 w-4" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => openScheduleModal(item)}
                                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 transition-colors"
                                          title="Agendar teste PCD"
                                        >
                                          <Calendar className="h-3.5 w-3.5" />
                                          Agendar
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => openEditModal(item)}
                                          className="p-2 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                                          title="Editar condutor"
                                        >
                                          <Edit2 className="h-4 w-4" />
                                        </button>
                                      </>
                                    )}
                                    {canDelete && (
                                      <button
                                        type="button"
                                        onClick={() => setDeleteTarget(item)}
                                        className="p-2 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 transition-colors"
                                        title="Excluir condutor"
                                      >
                                        <Trash2 className="h-4 w-4" />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            ) : (
                              <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                                <td className="px-5 py-3.5 font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                                  {item.cpf ? formatCpf(item.cpf) : '-'}
                                </td>
                                <td className="px-5 py-3.5 font-semibold text-slate-900 uppercase">
                                  {item.studentName || '-'}
                                </td>
                                <td className="px-5 py-3.5 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                                  {item.phone || '-'}
                                </td>
                                <td className="px-5 py-3.5 text-slate-700 whitespace-nowrap">
                                  {item.city || '-'}
                                </td>
                                <td className="px-5 py-3.5 font-semibold text-slate-800 whitespace-nowrap">
                                  {item.intendedCategory || '-'}
                                </td>
                                <td className="px-5 py-3.5 text-xs whitespace-nowrap">
                                  {item.cnhRestriction ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setRestrictionModalData({
                                          isOpen: true,
                                          restrictions: formatCnhRestriction(item.cnhRestriction || ''),
                                        })
                                      }
                                      className="font-bold text-orange-600 hover:text-orange-800 hover:underline"
                                      title={`Restrições: ${item.cnhRestriction}`}
                                    >
                                      {formatCnhRestriction(item.cnhRestriction)}
                                    </button>
                                  ) : (
                                    <span className="text-slate-400">-</span>
                                  )}
                                </td>
                                <td className="px-5 py-3.5 font-mono text-xs text-slate-700 uppercase whitespace-nowrap">
                                  {item.vehiclePlate || '-'}
                                </td>
                                <td className="px-5 py-3.5 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                                  {formatDateShort(item.createdAt)}
                                </td>
                                <td className="px-5 py-3.5 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1">
                                    {canEdit && (
                                      <button
                                        onClick={() => openEditModal(item)}
                                        className="p-2 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                                        title="Editar condutor"
                                      >
                                        <Edit2 className="h-4 w-4" />
                                      </button>
                                    )}
                                    {canDelete && (
                                      <button
                                        onClick={() => setDeleteTarget(item)}
                                        className="p-2 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 transition-colors"
                                        title="Excluir condutor"
                                      >
                                        <Trash2 className="h-4 w-4" />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            ),
                          )}
                        </tbody>
                      </table>
                    </div>
                  )
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Modal Novo / Editar Condutor (no cadastro, Status fica oculto e salva como Aguardando agendamento) */}
      {isModalOpen && (
        <div
          className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px] z-[80] flex items-center justify-center p-4"
          onClick={closeModal}
        >
          <div
            className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Cabeçalho */}
            <div className="px-6 py-4 bg-blue-50 border-b border-blue-200 text-black flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <Accessibility className="h-5 w-5 text-black shrink-0" />
                <h3 className="text-lg font-bold text-black">
                  {editingRecord ? 'Editar Condutor PCD' : 'Novo Condutor PCD'}
                </h3>
              </div>
              <button
                onClick={closeModal}
                className="p-1.5 -mr-1.5 rounded-lg text-black/70 hover:text-black hover:bg-blue-100 transition-colors"
                title="Fechar"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Navegação por abas */}
            <div className="px-6 border-b border-slate-200 bg-slate-50/60 flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('dados')}
                className={`inline-flex items-center gap-2 px-4 py-3 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap ${
                  activeTab === 'dados'
                    ? 'border-blue-600 text-blue-700'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <UserIcon className="h-4 w-4 shrink-0" />
                Dados do Condutor
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('veiculo')}
                className={`inline-flex items-center gap-2 px-4 py-3 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap ${
                  activeTab === 'veiculo'
                    ? 'border-blue-600 text-blue-700'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Car className="h-4 w-4 shrink-0" />
                Categoria e Veículo
              </button>
            </div>

            <form onSubmit={handleSave} noValidate className="flex flex-col min-h-0 flex-1">
              <div className="p-6 space-y-4 overflow-y-auto text-sm flex-1">
                {activeTab === 'dados' && (
                  <>
                    {/* 1. Status (oculto no cadastro; visível apenas ao editar) */}
                    {editingRecord && (
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">
                          Status
                        </label>
                        <select
                          value={form.status}
                          onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as PcdStatus }))}
                          className="w-full px-3 py-2.5 border border-slate-200 rounded-lg bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 outline-none"
                        >
                          {PCD_STATUS_LIST.map((cfg) => (
                            <option key={cfg.status} value={cfg.status}>
                              {cfg.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {/* 2. CPF */}
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">
                        CPF <span className="text-red-500">*</span>
                      </label>
                      <input
                        value={form.cpf}
                        onChange={(e) => {
                          const onlyNums = cleanCpf(e.target.value);
                          setForm((f) => ({ ...f, cpf: onlyNums }));
                          cpfAutofill.controller.changeCpf(onlyNums);
                        }}
                        onPaste={(e) => {
                          e.preventDefault();
                          const pasted = e.clipboardData.getData('text') || '';
                          const onlyNums = cleanCpf(pasted);
                          setForm((f) => ({ ...f, cpf: onlyNums }));
                          cpfAutofill.controller.changeCpf(onlyNums);
                        }}
                        inputMode="numeric"
                        maxLength={11}
                        autoComplete="off"
                        placeholder="Somente números"
                        required
                        aria-invalid={cpfHasInvalidValue}
                        className={`w-full px-3 py-2.5 border rounded-lg font-mono tabular-nums focus:ring-2 outline-none ${
                          cpfHasInvalidValue
                            ? 'border-red-400 focus:border-red-500 focus:ring-red-500/15'
                            : 'border-slate-200 focus:border-blue-500 focus:ring-blue-500/15'
                        }`}
                      />
                      {cpfHasInvalidValue ? (
                        <p role="alert" className="text-xs text-red-600 mt-1">
                          CPF inválido. Confira os dígitos informados.
                        </p>
                      ) : cpfAutofill.status ? (
                        <p role="status" aria-live="polite" className="text-xs text-slate-600 mt-1">
                          {cpfAutofill.status}
                        </p>
                      ) : null}
                    </div>

                    {/* 3. Nome completo */}
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">
                        Nome completo <span className="text-red-500">*</span>
                      </label>
                      <input
                        value={form.studentName}
                        onChange={(e) => {
                          const val = e.target.value.toUpperCase();
                          cpfAutofill.controller.manualName(val);
                          setForm((f) => ({ ...f, studentName: val }));
                        }}
                        className="w-full px-3 py-2.5 border border-slate-200 rounded-lg focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 outline-none uppercase"
                        required
                      />
                    </div>

                    {/* 4. Telefone */}
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">
                        Telefone <span className="text-red-500">*</span>
                      </label>
                      <input
                        value={form.phone}
                        onChange={(e) => setForm((f) => ({ ...f, phone: formatPhone(e.target.value) }))}
                        placeholder="(00) 00000-0000"
                        className="w-full px-3 py-2.5 border border-slate-200 rounded-lg tabular-nums focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 outline-none"
                        required
                      />
                    </div>

                    {/* 5. Cidade */}
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">
                        Cidade <span className="text-red-500">*</span>
                      </label>
                      {cities.length > 0 ? (
                        <select
                          value={form.city}
                          onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))}
                          className="w-full px-3 py-2.5 border border-slate-200 rounded-lg bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 outline-none"
                          required
                        >
                          <option value="">Selecione...</option>
                          {cities.map((c) => (
                            <option key={c.id} value={c.name}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          value={form.city}
                          onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))}
                          className="w-full px-3 py-2.5 border border-slate-200 rounded-lg focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 outline-none"
                          required
                        />
                      )}
                    </div>
                  </>
                )}

                {activeTab === 'veiculo' && (
                  <>
                    {/* 6. Categoria pretendida */}
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">
                        Categoria pretendida <span className="text-red-500">*</span>
                      </label>
                      <select
                        value={form.intendedCategory}
                        onChange={(e) => setForm((f) => ({ ...f, intendedCategory: e.target.value }))}
                        className="w-full px-3 py-2.5 border border-slate-200 rounded-lg bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 outline-none"
                        required
                      >
                        <option value="A">A</option>
                        <option value="B">B</option>
                        <option value="AB">AB</option>
                        <option value="C">C</option>
                        <option value="D">D</option>
                        <option value="E">E</option>
                      </select>
                    </div>

                    {/* 7. Restrição da CNH */}
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">
                        Restrição da CNH <span className="text-red-500">*</span>
                      </label>
                      <input
                        value={form.cnhRestriction}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            cnhRestriction: formatCnhRestriction(e.target.value),
                          }))
                        }
                        placeholder="Ex: A, G..."
                        className="w-full px-3 py-2.5 border border-slate-200 rounded-lg uppercase focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 outline-none"
                        required
                      />
                      {parseRestrictionLetters(form.cnhRestriction).length > 0 && (
                        <div className="mt-2 space-y-1.5 bg-amber-50 border border-amber-200 rounded-lg p-3">
                          {parseRestrictionLetters(form.cnhRestriction).map((letter) => {
                            const restriction = settings?.restrictions?.find(
                              (r) => r.code.toUpperCase() === letter,
                            );
                            return (
                              <div key={letter} className="flex gap-2 text-xs">
                                <span className="font-bold text-amber-900 min-w-[18px]">{letter}:</span>
                                <span className="text-amber-950">
                                  {restriction ? restriction.description : 'Significado não cadastrado'}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* 8. Placa do veículo */}
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">
                        Placa do veículo
                      </label>
                      <input
                        value={form.vehiclePlate}
                        onChange={(e) => setForm((f) => ({ ...f, vehiclePlate: e.target.value }))}
                        placeholder="ABC1D23"
                        className="w-full px-3 py-2.5 border border-slate-200 rounded-lg uppercase font-mono focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 outline-none"
                      />
                    </div>

                    {/* 9. Observações */}
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">
                        Observações
                      </label>
                      <textarea
                        value={form.observation}
                        onChange={(e) => setForm((f) => ({ ...f, observation: e.target.value }))}
                        rows={4}
                        className="w-full px-3 py-2.5 border border-slate-200 rounded-lg focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 outline-none resize-none"
                      />
                    </div>
                  </>
                )}

                {formError && (
                  <div className="px-4 py-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
                    {formError}
                  </div>
                )}
              </div>

              <div className="px-6 py-4 bg-slate-50/70 border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2">
                  {activeTab === 'veiculo' && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('dados')}
                      className="px-3.5 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 transition-colors"
                    >
                      Voltar
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={closeModal}
                    className="px-4 py-2 rounded-lg bg-white border border-slate-300 text-slate-700 text-sm font-semibold hover:bg-slate-50 transition-colors"
                  >
                    Cancelar
                  </button>
                  {activeTab === 'dados' ? (
                    <button
                      type="button"
                      onClick={() => setActiveTab('veiculo')}
                      className="px-5 py-2 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 transition-colors"
                    >
                      Próximo
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-5 py-2 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 transition-colors inline-flex items-center gap-2 disabled:opacity-60"
                    >
                      {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                      {editingRecord ? 'Salvar alterações' : 'Cadastrar condutor'}
                    </button>
                  )}
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de confirmação de exclusão */}
      {deleteTarget && (
        <div
          className="fixed inset-0 bg-slate-900/55 backdrop-blur-[1px] z-[90] flex items-center justify-center p-4"
          onClick={() => !deleting && setDeleteTarget(null)}
        >
          <div
            className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-sm overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 bg-red-50 border-b border-red-200 text-black flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-black shrink-0" />
                <h4 className="text-base font-bold text-black">Excluir condutor</h4>
              </div>
              <button
                onClick={() => !deleting && setDeleteTarget(null)}
                className="p-1.5 -mr-1.5 rounded-lg text-black/70 hover:text-black hover:bg-red-100 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-6 text-sm text-slate-600">
              Tem certeza que deseja excluir{' '}
              <strong className="text-slate-900 uppercase">
                {deleteTarget.studentName}
              </strong>
              ? Esta ação não pode ser desfeita.
            </div>
            <div className="px-6 py-4 bg-slate-50/70 border-t border-slate-200 flex items-center gap-3">
              <button
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="flex-1 py-2 px-4 bg-white border border-slate-300 text-slate-700 text-sm font-semibold rounded-lg hover:bg-slate-50 transition-colors"
              >
                Cancelar
              </button>
              <button
                onClick={() => void handleConfirmDelete()}
                disabled={deleting}
                className="flex-1 py-2 px-4 bg-red-600 text-white text-sm font-semibold rounded-lg hover:bg-red-700 transition-colors inline-flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {deleting && <Loader2 className="h-4 w-4 animate-spin" />}
                Excluir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Restrições CNH (integrado com Configurações > Geral > Restrições) */}
      {restrictionModalData.isOpen && (
        <div
          className="fixed inset-0 bg-slate-900/55 backdrop-blur-[1px] z-[90] flex items-center justify-center p-4"
          onClick={() => setRestrictionModalData({ isOpen: false, restrictions: '' })}
        >
          <div
            className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-yellow-200 flex justify-between items-center bg-yellow-50">
              <h3 className="text-lg font-bold text-yellow-800">Restrições CNH</h3>
              <button
                type="button"
                onClick={() => setRestrictionModalData({ isOpen: false, restrictions: '' })}
                className="p-1 rounded-lg text-yellow-700/70 hover:text-yellow-900 hover:bg-yellow-100 transition-colors"
                title="Fechar"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-6 text-slate-700 text-sm">
              <p className="mb-4">O condutor possui as seguintes restrições médicas registradas:</p>
              <div className="font-bold text-lg text-center text-yellow-800 bg-yellow-100 py-3 rounded-lg mb-4">
                {restrictionModalData.restrictions}
              </div>
              <div className="space-y-2 bg-slate-50 p-3 rounded-lg border border-slate-200">
                {parseRestrictionLetters(restrictionModalData.restrictions).map((letter) => {
                  const restriction = settings?.restrictions?.find(
                    (r) => r.code.toUpperCase() === letter,
                  );
                  return (
                    <div key={letter} className="flex gap-2 text-sm">
                      <span className="font-bold text-yellow-800 min-w-[20px]">{letter}:</span>
                      <span className="text-slate-700">
                        {restriction ? restriction.description : 'Significado não cadastrado'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/70 flex justify-center">
              <button
                type="button"
                onClick={() => setRestrictionModalData({ isOpen: false, restrictions: '' })}
                className="py-2 px-6 bg-yellow-500 hover:bg-yellow-600 rounded-lg text-white text-sm font-bold transition-colors"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Agendar Teste PCD (move o condutor para Aguardando confirmação) */}
      {scheduleTarget && (
        <div
          className="fixed inset-0 bg-slate-900/55 backdrop-blur-[1px] z-[90] flex items-center justify-center p-4"
          onClick={closeScheduleModal}
        >
          <div
            className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 bg-blue-50 border-b border-blue-200 text-black flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Calendar className="h-5 w-5 text-black shrink-0" />
                <h3 className="text-lg font-bold text-black">Agendar teste PCD</h3>
              </div>
              <button
                type="button"
                onClick={closeScheduleModal}
                className="p-1.5 -mr-1.5 rounded-lg text-black/70 hover:text-black hover:bg-blue-100 transition-colors"
                title="Fechar"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmSchedule} noValidate>
              <div className="p-6 space-y-5 text-sm">
                {/* Resumo do condutor */}
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        CPF
                      </span>
                      <span className="font-mono tabular-nums text-slate-900 font-semibold">
                        {scheduleTarget.cpf ? formatCpf(scheduleTarget.cpf) : '-'}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Categoria
                      </span>
                      <span className="text-slate-900 font-bold">
                        {scheduleTarget.intendedCategory || '-'}
                      </span>
                    </div>
                  </div>
                  <div>
                    <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Nome completo
                    </span>
                    <span className="text-slate-900 font-bold uppercase">
                      {scheduleTarget.studentName || '-'}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Restrição CNH
                    </span>
                    <span className="text-orange-700 font-bold">
                      {scheduleTarget.cnhRestriction
                        ? formatCnhRestriction(scheduleTarget.cnhRestriction)
                        : '-'}
                    </span>
                  </div>
                </div>

                {/* Campos de agendamento */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Data <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="date"
                      value={scheduleDate}
                      onChange={(e) => setScheduleDate(e.target.value)}
                      className="w-full px-3 py-2.5 border border-slate-200 rounded-lg bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 outline-none tabular-nums"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Hora <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="time"
                      value={scheduleTime}
                      onChange={(e) => setScheduleTime(e.target.value)}
                      className="w-full px-3 py-2.5 border border-slate-200 rounded-lg bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 outline-none tabular-nums"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1 flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-slate-500" />
                    Local Padrão <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={scheduleLocation}
                    onChange={(e) => setScheduleLocation(e.target.value)}
                    placeholder="Configure em Configurações > EXAME DIREÇÃO PCD"
                    className="w-full px-3 py-2.5 border border-slate-200 rounded-lg bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 outline-none"
                    required
                  />
                </div>

                {scheduleError && (
                  <div className="px-4 py-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
                    {scheduleError}
                  </div>
                )}
              </div>

              <div className="px-6 py-4 bg-slate-50/70 border-t border-slate-200 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={closeScheduleModal}
                  disabled={scheduling}
                  className="px-4 py-2 rounded-lg bg-white border border-slate-300 text-slate-700 text-sm font-semibold hover:bg-slate-50 transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={scheduling}
                  className="px-5 py-2 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 transition-colors inline-flex items-center gap-2 disabled:opacity-60"
                >
                  {scheduling && <Loader2 className="h-4 w-4 animate-spin" />}
                  Confirmar agendamento
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de confirmação para mover para Aguardando Recurso ou Cancelado */}
      {moveTarget && (
        <div
          className="fixed inset-0 bg-slate-900/55 backdrop-blur-[1px] z-[90] flex items-center justify-center p-4"
          onClick={() => !moving && setMoveTarget(null)}
        >
          <div
            className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-sm overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className={`px-6 py-4 border-b text-black flex items-center justify-between ${
                moveTarget.status === ExamStatus.IN_ANALYSIS
                  ? 'bg-amber-50 border-amber-200'
                  : 'bg-red-50 border-red-200'
              }`}
            >
              <div className="flex items-center gap-2">
                {moveTarget.status === ExamStatus.IN_ANALYSIS ? (
                  <Scale className="h-4 w-4 text-black shrink-0" />
                ) : (
                  <Ban className="h-4 w-4 text-black shrink-0" />
                )}
                <h4 className="text-base font-bold text-black">
                  {moveTarget.status === ExamStatus.IN_ANALYSIS
                    ? 'Mover para Aguardando Recurso'
                    : 'Cancelar condutor'}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => !moving && setMoveTarget(null)}
                className={`p-1.5 -mr-1.5 rounded-lg text-black/70 hover:text-black transition-colors ${
                  moveTarget.status === ExamStatus.IN_ANALYSIS
                    ? 'hover:bg-amber-100'
                    : 'hover:bg-red-100'
                }`}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-6 text-sm text-slate-600">
              Deseja mover{' '}
              <strong className="text-slate-900 uppercase">
                {moveTarget.record.studentName}
              </strong>{' '}
              para{' '}
              <strong className="text-slate-900">
                {moveTarget.status === ExamStatus.IN_ANALYSIS
                  ? 'Aguardando Recurso'
                  : 'Cancelado'}
              </strong>
              ?
            </div>
            <div className="px-6 py-4 bg-slate-50/70 border-t border-slate-200 flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMoveTarget(null)}
                disabled={moving}
                className="flex-1 py-2 px-4 bg-white border border-slate-300 text-slate-700 text-sm font-semibold rounded-lg hover:bg-slate-50 transition-colors"
              >
                Voltar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmMoveStatus()}
                disabled={moving}
                className={`flex-1 py-2 px-4 text-white text-sm font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-2 disabled:opacity-60 ${
                  moveTarget.status === ExamStatus.IN_ANALYSIS
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-red-600 hover:bg-red-700'
                }`}
              >
                {moving && <Loader2 className="h-4 w-4 animate-spin" />}
                Confirmar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
