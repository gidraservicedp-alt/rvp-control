import { formatWorkVolume } from '@/workspace/workVolume';
import { buildApplicationFunnel, cardAmount, saleVolume } from '@/workspace/applicationFunnel';
import {
  useState,
  useMemo,
  useRef,
  useEffect,
  useCallback,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Search,
  Plus,
  Filter,
  X,
  Phone,
  MapPin,
  Calendar,
  User,
  MessageSquare,
  Receipt,
  ChevronDown,
  Hash,
  Loader2,
  AlertCircle,
  RefreshCw,
  FileText,
  Clock,
  CheckCircle2,
  ExternalLink,
  History,
  Trash2,
  Columns3,
  List,
} from 'lucide-react';

import StatusBadge from '@/components/StatusBadge';
import PageHeader from '@/components/PageHeader';
import NewApplicationModal from '@/components/NewApplicationModal';
import ApplicationActionDrawer from '@/components/ApplicationActionDrawer';
import { useApp } from '@/context/AppContext';

import {
  fetchApplications,
  fetchLinkedActs,
  fetchWorkHistory,
  assignApplicationContractor,
  deleteSelectedApplications,
  type DeleteSelectedApplicationsResult,
  updateApplicationStatus,
  type LinkedAct,
  type WorkHistoryEntry,
} from '@/lib/applicationsApi';

import {
  fetchContractors,
  type ContractorListItem,
} from '@/lib/contractorsApi';

import { telegramFileUrl } from '@/lib/actsApi';
import { supabase } from '@/lib/supabase';
import { tryCreateAuditLog } from '@/lib/auditLogApi';

import type {
  Application,
  ApplicationStatus,
} from '@/types';

import {
  formatCurrency,
  formatDate,
  formatDateTime,
  getApplicationStatusColor,
  getPayoutStatusColor,
  getActStatusColor,
  actStatusLabel,
} from '@/utils/helpers';

const STATUSES: ApplicationStatus[] = [
  'Нова',
  'Прийнята',
  'В роботі',
  'Виконана',
  'Скасована',
];

const MOBILE_STATUS_ACCENT: Record<ApplicationStatus, string> = {
  'Нова': 'bg-blue-500',
  'Прийнята': 'bg-violet-500',
  'В роботі': 'bg-amber-500',
  'Виконана': 'bg-emerald-500',
  'Скасована': 'bg-rose-500',
};


function isStatusOverdue(
  deadlineValue: string | undefined,
  status: ApplicationStatus,
) {
  if (!deadlineValue) return false;

  const deadline = new Date(deadlineValue);
  if (Number.isNaN(deadline.getTime())) return false;

  const finished =
    status === 'Виконана' ||
    status === 'Скасована';

  return !finished && deadline < new Date();
}

function isApplicationOverdue(app: Application) {
  return isStatusOverdue(app.deadline, app.status);
}

function overdueDurationText(deadlineValue?: string) {
  if (!deadlineValue) return '';
  const deadline = new Date(deadlineValue);
  if (Number.isNaN(deadline.getTime())) return '';

  const diffMs = Date.now() - deadline.getTime();
  if (diffMs <= 0) return '';

  const totalHours = Math.max(1, Math.floor(diffMs / 3_600_000));
  if (totalHours < 24) return `Прострочено на ${totalHours} год.`;

  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  return hours > 0
    ? `Прострочено на ${days} дн. ${hours} год.`
    : `Прострочено на ${days} дн.`;
}

function displayApplicationStatus(app: Application) {
  if (isApplicationOverdue(app)) return 'Прострочена';
  return app.status;
}

function applicationStatusColor(app: Application) {
  return isApplicationOverdue(app)
    ? 'bg-rose-500/15 text-rose-300 border border-rose-500/20'
    : getApplicationStatusColor(app.status);
}

type ApplicationDashboardFilter =
  | 'all'
  | 'new'
  | 'accepted'
  | 'work'
  | 'done'
  | 'overdue'
  | 'today'
  | 'tomorrow';

const BULK_DELETE_LIMIT = 200;

type ApplicationsProps = {
  dashboardFilter?: ApplicationDashboardFilter;
  onOpenApplication?: (id: string) => void;
  onDashboardFilterChange?: (filter: ApplicationDashboardFilter) => void;
};

export default function Applications({
  dashboardFilter = 'all',
  onOpenApplication,
  onDashboardFilterChange,
}: ApplicationsProps) {
  const { showToast } = useApp();
  const [viewMode, setViewMode] = useState<'board' | 'list'>('board');

  const [applications, setApplications] =
    useState<Application[]>([]);

  const [contractors, setContractors] =
    useState<ContractorListItem[]>([]);

  const [loading, setLoading] =
    useState(true);

  const [isOwner, setIsOwner] = useState(false);
  useEffect(() => {
    let request = 0;
    let userId: string | undefined;
    async function checkRole() {
      const version = ++request;
      if (!userId) return;
      const { data, error } = await supabase.from('admin_users')
        .select('role,is_active').eq('user_id', userId).maybeSingle();
      if (version === request) setIsOwner(!error && data?.role === 'owner' && data.is_active === true);
    }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user.id === userId) return;
      userId = session?.user.id;
      setIsOwner(false);
      setSelectedIds(new Set());
      // Run after the auth callback releases its session lock.
      queueMicrotask(() => { void checkRole(); });
    });
    const refreshRole = () => {
      if (document.visibilityState === 'visible') void checkRole();
    };
    document.addEventListener('visibilitychange', refreshRole);
    return () => {
      userId = undefined;
      request++;
      subscription.unsubscribe();
      document.removeEventListener('visibilitychange', refreshRole);
    };
  }, []);
  const listVersion = useRef(0);
  const hasLoaded = useRef(false);
  const deleteInFlight = useRef(false);
  const [deleteNotice, setDeleteNotice] = useState('');
  const [deleteReasons, setDeleteReasons] = useState(new Map<string, string>());
  const [deletingSelected, setDeletingSelected] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const [error, setError] =
    useState<string | null>(null);

  const [search, setSearch] =
    useState('');

  const [
    statusFilter,
    setStatusFilter,
  ] =
    useState<ApplicationStatus | ''>('');

  const [
    contractorFilter,
    setContractorFilter,
  ] = useState('');

  const [dateFrom, setDateFrom] =
    useState('');

  const [dateTo, setDateTo] =
    useState('');

  const setDashboardFilter = (filter: ApplicationDashboardFilter) => {
    onDashboardFilterChange?.(filter);
  };

  const [selected, setSelected] =
    useState<Application | null>(null);

  const [showFilters, setShowFilters] =
    useState(false);

  const [
    showNewModal,
    setShowNewModal,
  ] = useState(false);

  const readList = useCallback(async () => {
    const version = ++listVersion.current;
    try {
      const [appData, contractorData] = await Promise.all([
        fetchApplications(),
        fetchContractors().catch(() => [] as ContractorListItem[]),
      ]);
      if (version !== listVersion.current) return;
      hasLoaded.current = true;
      setApplications(appData);
      setContractors(contractorData);
      setError(null);
      return appData;
    } catch (err) {
      if (version !== listVersion.current) return;
      const message = err instanceof Error ? err.message : 'Помилка завантаження заявок';
      if (!hasLoaded.current) setError(message);
      showToast(message, 'error');
    } finally {
      if (version === listVersion.current) setLoading(false);
    }
  }, [showToast]);

  const loadApplications = useCallback(async () => {
    if (!deleteInFlight.current) await readList();
  }, [readList]);

  useEffect(() => {
    void loadApplications();
    return () => { listVersion.current++; };
  }, [loadApplications]);

  // Live sync: new/updated/deleted applications appear without reloading the app.
  useEffect(() => {
    const channel = supabase
      .channel('applications-page-live-sync')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'applications' },
        () => loadApplications(),
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'applications' },
        () => loadApplications(),
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'applications' },
        () => loadApplications(),
      )
      .subscribe();

    // Fallback for iPhone/PWA: refresh every 15 seconds in case Realtime reconnects late.
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadApplications();
      }
    }, 15000);

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        loadApplications();
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      supabase.removeChannel(channel);
    };
  }, [loadApplications]);

  const filtered = useMemo(() => {
    return applications.filter(
      (app) => {
        if (search) {
          const q =
            search
              .toLowerCase()
              .trim();

          const num =
            (
              app.number || ''
            ).toLowerCase();

          const cust =
            (
              app.customer || ''
            ).toLowerCase();

          const addr =
            (
              app.address || ''
            ).toLowerCase();

          const con =
            (
              app.contractorName ||
              ''
            ).toLowerCase();

          const azk =
            (
              app.azkCode || ''
            ).toLowerCase();

          const phoneDigits =
            (
              app.contractorPhone ||
              ''
            ).replace(/\D/g, '');

          const searchDigits =
            q.replace(/\D/g, '');

          const phoneMatch =
            searchDigits.length >
              0 &&
            phoneDigits.includes(
              searchDigits
            );

          if (
            !num.includes(q) &&
            !cust.includes(q) &&
            !addr.includes(q) &&
            !con.includes(q) &&
            !azk.includes(q) &&
            !phoneMatch
          ) {
            return false;
          }
        }

        if (
          statusFilter &&
          app.status !==
            statusFilter
        ) {
          return false;
        }

        if (
          contractorFilter &&
          app.contractorId !==
            contractorFilter
        ) {
          return false;
        }

        if (
          dateFrom &&
          (app.date || '') <
            dateFrom
        ) {
          return false;
        }

        if (
          dateTo &&
          (app.date || '') >
            dateTo
        ) {
          return false;
        }

        if (dashboardFilter !== 'all') {
          const statusByDashboardFilter: Partial<Record<ApplicationDashboardFilter, ApplicationStatus>> = {
            new: 'Нова',
            accepted: 'Прийнята',
            work: 'В роботі',
            done: 'Виконана',
          };

          const requiredStatus = statusByDashboardFilter[dashboardFilter];
          if (requiredStatus && app.status !== requiredStatus) {
            return false;
          }

          if (dashboardFilter === 'overdue' || dashboardFilter === 'today' || dashboardFilter === 'tomorrow') {
            if (!app.deadline) return false;

            const deadline = new Date(app.deadline);
            if (Number.isNaN(deadline.getTime())) return false;

            const now = new Date();
            const startToday = new Date(now);
            startToday.setHours(0, 0, 0, 0);

            const startTomorrow = new Date(startToday);
            startTomorrow.setDate(startTomorrow.getDate() + 1);

            const startAfterTomorrow = new Date(startTomorrow);
            startAfterTomorrow.setDate(startAfterTomorrow.getDate() + 1);

            const isDone = app.status === 'Виконана' || app.status === 'Скасована';
            if (isDone) return false;

            if (dashboardFilter === 'overdue' && !(deadline < now)) return false;
            if (dashboardFilter === 'today' && !(deadline >= startToday && deadline < startTomorrow)) return false;
            if (dashboardFilter === 'tomorrow' && !(deadline >= startTomorrow && deadline < startAfterTomorrow)) return false;
          }
        }

        return true;
      }
    );
  }, [
    applications,
    search,
    statusFilter,
    contractorFilter,
    dateFrom,
    dateTo,
    dashboardFilter,
  ]);

  const hasFilters =
    statusFilter ||
    contractorFilter ||
    dateFrom ||
    dateTo;

  const filteredIds = useMemo(
    () => filtered.map((app) => app.id),
    [filtered],
  );

  // Selection always belongs to the current filter and live list.
  useEffect(() => {
    const visible = new Set(isOwner ? filteredIds : []);
    setSelectedIds(current => {
      const next = new Set([...current].filter(id => visible.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [isOwner, filteredIds]);

  const selectedVisible = filteredIds.filter(id => selectedIds.has(id));
  const selectedCount = selectedVisible.length;
  const selectableIds = filteredIds.slice(0, BULK_DELETE_LIMIT);
  const allFilteredSelected = selectableIds.length > 0 && selectableIds.every(id => selectedIds.has(id));
  const selectAllLabel = allFilteredSelected ? 'Зняти вибір' :
    filteredIds.length > BULK_DELETE_LIMIT ? `Вибрати перші ${BULK_DELETE_LIMIT}` : 'Вибрати всі';

  const toggleSelected = (id: string) => {
    if (!isOwner || deletingSelected) return;
    setSelectedIds(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else if (next.size < BULK_DELETE_LIMIT) next.add(id);
      return next;
    });
  };
  const toggleSelectAllFiltered = () => {
    if (isOwner && !deletingSelected) setSelectedIds(new Set(allFilteredSelected ? [] : selectableIds));
  };

  const handleDeleteSelectedApplications = async () => {
    if (!isOwner || deleteInFlight.current || !selectedCount || selectedCount > BULK_DELETE_LIMIT) return;
    const ids = selectedVisible;
    const confirmed = window.confirm(
      `Прибрати вибрані заявки з робочого списку (${ids.length})?\n\n` +
      'Заявки з історією виплат або зареєстрованих виправлень перейдуть до архіву разом з актами та історією. ' +
      'Решту заявок буде видалено разом із записами про роботи, актами, файлами та картками в Telegram.'
    );
    if (!confirmed) return;
    deleteInFlight.current = true;
    listVersion.current++;
    setDeletingSelected(true);
    setDeleteNotice('');
    setDeleteReasons(new Map());
    try {
      let result: DeleteSelectedApplicationsResult | undefined;
      let issue = '';
      try {
        result = await deleteSelectedApplications(ids);
      } catch (err) {
        issue = err instanceof Error ? err.message : 'Сервер не підтвердив операцію.';
      }
      // Only a fresh working-list read may remove rows. Older polls are ignored.
      const fresh = await readList();
      if (!fresh) {
        setDeleteNotice([issue, 'Не вдалося перевірити оновлений список. Оновіть сторінку перед повторною дією.'].filter(Boolean).join(' '));
        return;
      }
      const present = new Set(fresh.map(app => app.id));
      const stillListed = ids.filter(id => present.has(id));
      setSelectedIds(new Set(stillListed));
      if (selected && ids.includes(selected.id) && !present.has(selected.id)) setSelected(null);
      if (!result) {
        setDeleteNotice(`${issue} У робочому списку залишилося ${stillListed.length} із ${ids.length}.`);
        return;
      }
      const reasons = new Map(result.reasons);
      const failed = new Set(result.failedIds);
      for (const id of stillListed) {
        if (!reasons.has(id)) reasons.set(id, failed.has(id) ?
          'Сервер не зміг обробити заявку.' : 'Після оновлення заявка залишається у робочому списку.');
      }
      setDeleteReasons(reasons);
      const deleted = result.deletedIds.filter(id => !present.has(id)).length;
      const archived = result.archivedIds.filter(id => !present.has(id)).length;
      const summary = `Видалено: ${deleted}. В архіві: ${archived}.`;
      if (stillListed.length || failed.size) {
        setDeleteNotice(`${summary} Не вдалося: ${failed.size}. У робочому списку: ${stillListed.length}.`);
      } else {
        showToast(summary, 'success');
      }
    } finally {
      deleteInFlight.current = false;
      setDeletingSelected(false);
    }
  };

  return (
    <>
      <PageHeader
        pageTitle="Заявки"
        pageSubtitle={`${filtered.length} з ${applications.length} заявок`}
        actions={
          <div className="flex items-center gap-2">
            {isOwner && <button
              type="button"
              onClick={toggleSelectAllFiltered}
              disabled={!filteredIds.length || deletingSelected}
              className="flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm text-slate-300 disabled:opacity-40"
              aria-label={selectAllLabel}
              title={selectAllLabel}
            >
              <CheckCircle2 size={16} />
              <span className="hidden sm:inline">{selectAllLabel}</span>
            </button>}
          </div>
        }
      >
        <div className="bg-[#141720] border border-white/5 rounded-2xl p-3 sm:p-4 mb-4 sm:mb-5 space-y-3">
          {dashboardFilter !== 'all' && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-blue-500/15 bg-blue-500/[0.07] px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-[11px] uppercase tracking-wide text-blue-400/70">
                  Фільтр з головної
                </p>
                <p className="truncate text-sm font-medium text-blue-300">
                  {dashboardFilter === 'new'
                    ? 'Нова'
                    : dashboardFilter === 'accepted'
                    ? 'Прийнята'
                    : dashboardFilter === 'work'
                    ? 'В роботі'
                    : dashboardFilter === 'done'
                    ? 'Виконана'
                    : dashboardFilter === 'overdue'
                    ? 'Прострочені'
                    : dashboardFilter === 'today'
                    ? 'Дедлайн сьогодні'
                    : 'Дедлайн на завтра'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDashboardFilter('all')}
                className="shrink-0 rounded-lg bg-white/5 p-2 text-slate-400 hover:text-white"
                aria-label="Скинути фільтр"
              >
                <X size={15} />
              </button>
            </div>
          )}
          <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
            <div className="w-full sm:flex-1 sm:min-w-[200px] relative">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"
              />

              <input
                type="text"
                placeholder="Пошук за номером, АЗК, адресою, телефоном..."
                value={search}
                onChange={(event) =>
                  setSearch(
                    event.target.value
                  )
                }
                className="w-full bg-white/5 border border-white/5 rounded-xl pl-9 pr-4 py-2.5 text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-blue-500/50 focus:bg-white/[0.07] transition"
              />
            </div>

            <button
              onClick={() =>
                setShowFilters(
                  !showFilters
                )
              }
              className={`flex items-center gap-2 px-3 py-2.5 rounded-xl text-sm border transition-colors ${
                hasFilters
                  ? 'bg-blue-600/15 text-blue-400 border-blue-500/20'
                  : 'bg-white/5 text-slate-400 border-white/5 hover:text-slate-200'
              }`}
            >
              <Filter size={15} />
              Фільтри

              {hasFilters && (
                <span className="w-1.5 h-1.5 rounded-full bg-blue-400" />
              )}

              <ChevronDown
                size={14}
                className={`transition-transform ${
                  showFilters
                    ? 'rotate-180'
                    : ''
                }`}
              />
            </button>

            {hasFilters && (
              <button
                onClick={() => {
                  setStatusFilter('');
                  setContractorFilter('');
                  setDateFrom('');
                  setDateTo('');
                }}
                className="text-sm text-slate-500 hover:text-red-400 flex items-center gap-1 transition-colors"
              >
                <X size={14} />
                Скинути
              </button>
            )}
          </div>

          {showFilters && (
            <div className="flex flex-wrap gap-3 pt-2 border-t border-white/5">
              <select
                value={statusFilter}
                onChange={(event) =>
                  setStatusFilter(
                    event.target
                      .value as
                      | ApplicationStatus
                      | ''
                  )
                }
                className="bg-white/5 border border-white/5 rounded-lg px-3 py-1.5 text-sm text-slate-300 focus:outline-none focus:border-blue-500/50 transition"
              >
                <option value="">
                  Усі статуси
                </option>

                {STATUSES.map(
                  (status) => (
                    <option
                      key={status}
                      value={status}
                    >
                      {status}
                    </option>
                  )
                )}
              </select>

              <select
                value={
                  contractorFilter
                }
                onChange={(event) =>
                  setContractorFilter(
                    event.target.value
                  )
                }
                className="bg-white/5 border border-white/5 rounded-lg px-3 py-1.5 text-sm text-slate-300 focus:outline-none focus:border-blue-500/50 transition"
              >
                <option value="">
                  Усі підрядники
                </option>

                {contractors.map(
                  (contractor) => (
                    <option
                      key={
                        contractor.id
                      }
                      value={
                        contractor.id
                      }
                    >
                      {
                        contractor.name
                      }
                    </option>
                  )
                )}
              </select>

              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(event) =>
                    setDateFrom(
                      event.target.value
                    )
                  }
                  className="bg-white/5 border border-white/5 rounded-lg px-3 py-1.5 text-sm text-slate-300 focus:outline-none focus:border-blue-500/50 transition"
                />

                <span className="text-slate-600 text-sm">
                  —
                </span>

                <input
                  type="date"
                  value={dateTo}
                  onChange={(event) =>
                    setDateTo(
                      event.target.value
                    )
                  }
                  className="bg-white/5 border border-white/5 rounded-lg px-3 py-1.5 text-sm text-slate-300 focus:outline-none focus:border-blue-500/50 transition"
                />
              </div>
            </div>
          )}
        </div>

        {isOwner && deleteNotice && <div role="alert" className="mb-3 flex items-start justify-between gap-3 rounded-xl border border-amber-400/30 bg-[#252332] p-3 text-sm text-amber-100">
          <span>{deleteNotice}</span>
          <button type="button" aria-label="Закрити результат операції" onClick={() => setDeleteNotice('')}><X size={16} /></button>
        </div>}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Вигляд заявок" className="inline-flex rounded-xl border border-white/10 bg-[#141720] p-1">
            {([{ mode: 'board', label: 'Воронка', Icon: Columns3 }, { mode: 'list', label: 'Список', Icon: List }] as const).map(({ mode, label, Icon }) => (
              <button key={mode} type="button" aria-pressed={viewMode === mode} onClick={() => setViewMode(mode)}
                className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${viewMode === mode ? 'bg-blue-600/20 text-blue-300' : 'text-slate-400 hover:text-white'}`}>
                <Icon size={16} />{label}
              </button>
            ))}
          </div>
            <button
              type="button"
              onClick={() => setShowNewModal(true)}
              className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-600 px-3 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-500"
            >
              <Plus size={16} />
              Нова заявка
            </button>
          </div>
          {viewMode === 'board' && <span className="text-xs text-slate-400">Вартість продажу за заявками з урахуванням фільтрів</span>}
        </div>

        {viewMode === 'board' && (
          loading ? (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-white/5 bg-[#141720] p-10 text-sm text-slate-400">
              <Loader2 size={18} className="animate-spin" /> Завантаження заявок…
            </div>
          ) : error ? (
            <div role="alert" className="flex flex-col items-center gap-3 rounded-2xl border border-red-500/20 bg-[#141720] p-8 text-sm text-red-300">
              <AlertCircle size={24} />{error}
              <button type="button" onClick={loadApplications} className="flex items-center gap-2 rounded-lg bg-white/5 px-4 py-2 text-slate-200">
                <RefreshCw size={15} /> Спробувати знову
              </button>
            </div>
          ) : (
            <div className="min-w-0 max-w-full overflow-x-auto pb-5" role="region" aria-label="Воронка заявок" tabIndex={0}>
              <div className="grid min-w-[1150px] grid-cols-5 items-start gap-3">
                {buildApplicationFunnel(filtered).map(({ status, cards, total, unspecified }) => (
                  <section key={status} aria-label={status} className="min-w-0 overflow-hidden rounded-2xl border border-white/10 bg-[#0d1725]">
                    <div className={`h-1 ${MOBILE_STATUS_ACCENT[status]}`} />
                    <header className="border-b border-white/10 px-3 py-4">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="text-sm font-semibold text-slate-100">{status}</h2>
                        <span className="rounded-lg bg-white/10 px-2 py-1 text-xs font-semibold tabular-nums text-slate-300" aria-label={`${cards.length} заявок`}>{cards.length}</span>
                      </div>
                      <p className="mt-2 text-xl font-bold tabular-nums text-white">{status === 'Нова' || (cards.length > 0 && unspecified === cards.length) ? '—' : formatCurrency(total)}</p>
                      <p className="mt-1 text-[11px] text-slate-400">{status === 'Нова' ? 'Тариф після прийняття' : 'Загальна вартість продажу'}</p>
                      {status !== 'Нова' && unspecified > 0 && <p className="mt-1 text-[11px] text-amber-300/90">Без вартості: {unspecified}</p>}
                    </header>
                    <div className="min-h-[130px] space-y-2 p-2">
                      {cards.length === 0 && <p className="rounded-xl border border-dashed border-white/10 px-3 py-8 text-center text-xs text-slate-500">Немає заявок</p>}
                      {cards.map(app => {
                        const amount = cardAmount(app);
                        const isSelected = selectedIds.has(app.id);
                        const overdue = isApplicationOverdue(app);
                        return (
                          <article key={app.id} className={`relative overflow-hidden rounded-xl border bg-[#141f30] shadow-sm transition-colors hover:bg-[#19283a] ${isSelected ? 'border-red-500/50' : overdue ? 'border-rose-500/50' : 'border-white/10'}`}>
                            {isOwner && <button type="button" disabled={deletingSelected || (!isSelected && selectedCount >= BULK_DELETE_LIMIT)}
                              aria-pressed={isSelected} aria-label={isSelected ? 'Зняти вибір' : 'Вибрати заявку'}
                              onClick={() => toggleSelected(app.id)}
                              className={`absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-md border disabled:opacity-40 ${isSelected ? 'border-red-500/40 bg-red-500/15 text-red-300' : 'border-white/10 bg-[#0d1118] text-slate-400'}`}>
                              {isSelected ? <CheckCircle2 size={15} /> : <span className="h-3.5 w-3.5 rounded border border-current" />}
                            </button>}
                            <button type="button" onClick={() => onOpenApplication ? onOpenApplication(app.id) : setSelected(app)}
                              className="block w-full min-w-0 p-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400">
                              <div className={`min-w-0 ${isOwner ? 'pr-7' : ''}`}>
                                <bdi className="rpv-application-number block break-all font-mono text-[11px] font-semibold text-blue-400">{app.number}</bdi>
                                <p className="mt-1 text-[11px] text-slate-400">{formatDate(app.date)}</p>
                              </div>
                              <p className="mt-2 break-words text-sm font-semibold leading-5 text-white">{app.customer || 'Без замовника'}</p>
                              <p className="mt-1 text-sm font-semibold text-sky-300">{formatWorkVolume(saleVolume(app))}{!app.actualVolume && app.requestedVolume ? ' · план' : ''}</p>
                              <div className="mt-2 space-y-1.5 text-xs leading-4 text-slate-400">
                                <p className="flex items-start gap-1.5"><MapPin size={13} className="mt-0.5 shrink-0 text-slate-500" /><span className="line-clamp-2 break-words">{app.address || 'Адреса не вказана'}</span></p>
                                {app.status !== 'Нова' && <p className="flex items-start gap-1.5"><User size={13} className="mt-0.5 shrink-0 text-slate-500" /><span className="break-words">{app.contractorName && app.contractorName !== '—' ? app.contractorName : 'Виконавця не призначено'}</span></p>}
                              </div>
                              {(overdue || app.hasProblem || app.awaitingAct) && <div className="mt-2 flex flex-wrap gap-1">
                                {overdue && <span className="rounded bg-rose-500/15 px-1.5 py-1 text-[10px] font-medium text-rose-300">{overdueDurationText(app.deadline)}</span>}
                                {app.hasProblem && <span className="rounded bg-rose-500/15 px-1.5 py-1 text-[10px] text-rose-300">Проблема</span>}
                                {app.awaitingAct && <span className="rounded bg-amber-500/15 px-1.5 py-1 text-[10px] text-amber-300">Очікує акт</span>}
                              </div>}
                              <div className="mt-3 border-t border-white/10 pt-2">
                                <p className="text-[10px] text-slate-400">Вартість продажу</p>
                                <p className={`mt-0.5 text-sm font-bold tabular-nums ${amount !== null ? 'text-emerald-300' : 'text-slate-400'}`}>{app.status === 'Нова' ? 'Після прийняття' : amount !== null ? formatCurrency(amount) : 'Не вказано'}</p>
                                {app.status !== 'Нова' && !!app.saleUnitPrice && <p className="mt-1 text-[11px] text-slate-400">{formatCurrency(app.saleUnitPrice)}/м³</p>}
                              </div>
                              {deleteReasons.has(app.id) && <p role="alert" className="mt-2 text-xs text-amber-300">{deleteReasons.get(app.id)}</p>}
                            </button>
                          </article>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            </div>
          )
        )}

        {viewMode === 'list' && <>
        <div className="md:hidden space-y-3">
          {loading ? (
            <div className="rounded-2xl border border-white/5 bg-[#141720] px-4 py-10">
              <div className="flex items-center justify-center gap-2 text-slate-500">
                <Loader2 size={18} className="animate-spin" />
                <span className="text-sm">Завантаження заявок…</span>
              </div>
            </div>
          ) : error ? (
            <div className="rounded-2xl border border-red-500/10 bg-[#141720] px-4 py-8">
              <div className="flex flex-col items-center gap-3 text-center">
                <AlertCircle size={24} className="text-red-400" />
                <span className="text-sm text-red-400">{error}</span>
                <button
                  onClick={loadApplications}
                  className="flex items-center gap-2 rounded-xl bg-white/5 px-3 py-2 text-sm text-slate-300"
                >
                  <RefreshCw size={14} />
                  Спробувати знову
                </button>
              </div>
            </div>
          ) : filtered.length === 0 ? (
            <div className="rounded-2xl border border-white/5 bg-[#141720] px-4 py-10 text-center text-sm text-slate-500">
              Заявки не знайдено
            </div>
          ) : (
            filtered.map((app) => {
              const callPhone = (app.contractorPhone || app.phone || '').replace(/[^+\d]/g, '');

              return (
                <div
                  key={app.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpenApplication ? onOpenApplication(app.id) : setSelected(app)}
                  onKeyDown={(event) => {
                    if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                      event.preventDefault();
                      onOpenApplication ? onOpenApplication(app.id) : setSelected(app);
                    }
                  }}
                  className={`relative w-full overflow-hidden rounded-2xl border bg-[#141720] p-3.5 pl-4.5 text-left shadow-[0_10px_30px_rgba(0,0,0,0.15)] transition active:scale-[0.99] ${
                    isApplicationOverdue(app)
                      ? 'border-rose-500/50 bg-rose-500/[0.035] ring-1 ring-rose-500/15'
                      : selectedIds.has(app.id)
                        ? 'border-red-500/40 ring-1 ring-red-500/20'
                        : 'border-white/5'
                  }`}
                >
                  {isOwner && <button
                    type="button"
                    disabled={deletingSelected || (!selectedIds.has(app.id) && selectedCount >= BULK_DELETE_LIMIT)}
                    aria-pressed={selectedIds.has(app.id)}
                    aria-label={selectedIds.has(app.id) ? 'Зняти вибір' : 'Вибрати заявку'}
                    onClick={(event) => {
                      event.stopPropagation();
                      toggleSelected(app.id);
                    }}
                    className={`absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-lg border transition ${
                      selectedIds.has(app.id)
                        ? 'border-red-500/40 bg-red-500/15 text-red-300'
                        : 'border-white/10 bg-[#0d1118]/90 text-slate-500'
                    }`}
                  >
                    {selectedIds.has(app.id) ? (
                      <CheckCircle2 size={17} />
                    ) : (
                      <span className="h-4 w-4 rounded border border-current" />
                    )}
                  </button>}
                  <span
                    className={`absolute inset-y-0 left-0 w-1 ${MOBILE_STATUS_ACCENT[app.status]}`}
                  />

                  {deleteReasons.has(app.id) && <p role="alert" className="mb-3 pr-12 text-sm text-amber-300">{deleteReasons.get(app.id)}</p>}

                  <div className={`mb-3 flex items-start justify-between gap-3 ${isOwner ? 'pr-10' : ''}`}>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-mono text-lg font-bold tracking-tight text-blue-400">
                          <bdi className="rpv-application-number">{app.number}</bdi>
                        </span>
                        <span className="rounded-md bg-white/[0.04] px-2 py-0.5 text-[11px] text-slate-500">
                          {formatDate(app.date)}
                        </span>
                      </div>

                      <div className="mt-1.5 truncate text-base font-semibold text-white">
                        {app.customer || 'Без замовника'}
                      </div>
                      <div className="mt-2 text-xl font-bold text-sky-300">{formatWorkVolume(app.actualVolume)}</div>
                    </div>

                    <StatusBadge
                      label={displayApplicationStatus(app)}
                      className={applicationStatusColor(app)}
                    />
                  </div>

                  {isApplicationOverdue(app) && (
                    <div className="mb-2 rounded-lg border border-rose-500/20 bg-rose-500/10 px-2.5 py-1.5 text-xs font-semibold text-rose-300">
                      ⚠️ {overdueDurationText(app.deadline)}
                    </div>
                  )}

                  <div className="space-y-2">
                    <div className="flex items-start gap-2 text-sm text-slate-400">
                      <MapPin size={16} className="mt-0.5 shrink-0 text-slate-600" />
                      <span className="line-clamp-2 leading-5">
                        {app.address || 'Адреса не вказана'}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 text-sm text-slate-400">
                      <User size={16} className="shrink-0 text-slate-600" />
                      <span className="truncate">
                        {app.contractorName && app.contractorName !== '—' ? app.contractorName : 'Виконавця не призначено'}
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-white/5 pt-3">
                    <span className="text-xs text-slate-500">
                      Виплата виконавцю
                    </span>
                    <span className="text-base font-semibold text-white">
                      {(app.amount ?? 0).toLocaleString('uk-UA')} ₴
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-3 gap-2">
                    {callPhone ? (
                      <a
                        href={`tel:${callPhone}`}
                        onClick={(event) => event.stopPropagation()}
                        className="flex min-h-12 items-center justify-center gap-1.5 rounded-xl border border-white/5 bg-white/[0.035] px-2 text-xs font-medium text-slate-300 active:bg-white/[0.08]"
                      >
                        <Phone size={15} />
                        Подзвонити
                      </a>
                    ) : (
                      <button
                        type="button"
                        disabled
                        onClick={(event) => event.stopPropagation()}
                        className="flex min-h-12 items-center justify-center gap-1.5 rounded-xl border border-white/5 bg-white/[0.02] px-2 text-xs font-medium text-slate-600"
                      >
                        <Phone size={15} />
                        Подзвонити
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpenApplication ? onOpenApplication(app.id) : setSelected(app);
                      }}
                      className="flex min-h-12 items-center justify-center gap-1.5 rounded-xl border border-blue-500/15 bg-blue-500/[0.07] px-2 text-xs font-medium text-blue-400 active:bg-blue-500/[0.13]"
                    >
                      <ExternalLink size={15} />
                      Відкрити
                    </button>

                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpenApplication ? onOpenApplication(app.id) : setSelected(app);
                      }}
                      className="flex min-h-12 items-center justify-center gap-1.5 rounded-xl border border-violet-500/15 bg-violet-500/[0.07] px-2 text-xs font-medium text-violet-400 active:bg-violet-500/[0.13]"
                    >
                      <User size={15} />
                      {app.status === 'Нова' ? 'Прийняти' : 'Призначити'}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="hidden md:block bg-[#141720] border border-white/5 rounded-xl overflow-hidden">
          <div className="overflow-x-auto mobile-no-scrollbar">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/5 bg-white/[0.02]">
                  {isOwner && <th className="w-12 px-4 py-3">
                    <button
                      type="button"
                      onClick={toggleSelectAllFiltered}
                      disabled={!filteredIds.length || deletingSelected}
                      className={`flex h-5 w-5 items-center justify-center rounded border ${
                        allFilteredSelected
                          ? 'border-red-500/50 bg-red-500/15 text-red-300'
                          : 'border-white/15 text-slate-500'
                      }`}
                      aria-label={selectAllLabel}
                    >
                      {allFilteredSelected && <CheckCircle2 size={14} />}
                    </button>
                  </th>}
                  {[
                    '№ заявки',
                    'Дата',
                    'Замовник',
                    'Адреса',
                    'Підрядник',
                    'Тел. підрядника',
                    'Статус',
                    'Виплата',
                    'Дії',
                  ].map((heading) => (
                    <th
                      key={heading}
                      className="text-left text-xs text-slate-500 font-medium px-4 py-3 whitespace-nowrap"
                    >
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody>
                {loading ? (
                  <tr>
                    <td
                      colSpan={isOwner ? 10 : 9}
                      className="text-center py-12"
                    >
                      <div className="flex items-center justify-center gap-2 text-slate-500">
                        <Loader2
                          size={18}
                          className="animate-spin"
                        />

                        <span className="text-sm">
                          Завантаження заявок…
                        </span>
                      </div>
                    </td>
                  </tr>
                ) : error ? (
                  <tr>
                    <td
                      colSpan={isOwner ? 10 : 9}
                      className="text-center py-12"
                    >
                      <div className="flex flex-col items-center gap-3 text-slate-500">
                        <AlertCircle
                          size={24}
                          className="text-red-400"
                        />

                        <span className="text-sm text-red-400">
                          {error}
                        </span>

                        <button
                          onClick={
                            loadApplications
                          }
                          className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm text-slate-300 bg-white/5 hover:bg-white/10 transition-colors"
                        >
                          <RefreshCw
                            size={14}
                          />
                          Спробувати знову
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : filtered.length ===
                  0 ? (
                  <tr>
                    <td
                      colSpan={isOwner ? 10 : 9}
                      className="text-center py-12 text-slate-500"
                    >
                      Заявки не знайдено
                    </td>
                  </tr>
                ) : (
                  filtered.map(
                    (app, index) => (
                      <tr
                        key={app.id}
                        className={`border-b hover:bg-white/[0.02] transition-colors cursor-pointer ${
                          selectedIds.has(app.id)
                            ? 'border-red-500/20 bg-red-500/[0.04]'
                            : 'border-white/5'
                        } ${
                          index ===
                          filtered.length -
                            1
                            ? 'border-0'
                            : ''
                        }`}
                        onClick={() =>
                          onOpenApplication ? onOpenApplication(app.id) : setSelected(app)
                        }
                      >
                        {isOwner && <td className="px-4 py-3">
                          <button
                            type="button"
                            disabled={deletingSelected || (!selectedIds.has(app.id) && selectedCount >= BULK_DELETE_LIMIT)}
                            aria-pressed={selectedIds.has(app.id)}
                            onClick={(event) => {
                              event.stopPropagation();
                              toggleSelected(app.id);
                            }}
                            className={`flex h-5 w-5 items-center justify-center rounded border ${
                              selectedIds.has(app.id)
                                ? 'border-red-500/50 bg-red-500/15 text-red-300'
                                : 'border-white/15 text-slate-500'
                            }`}
                            aria-label={selectedIds.has(app.id) ? 'Зняти вибір' : 'Вибрати заявку'}
                          >
                            {selectedIds.has(app.id) && <CheckCircle2 size={14} />}
                          </button>
                        </td>}

                        <td className="px-4 py-3">
                          <span className="font-mono text-xs text-blue-400">
                            <bdi className="rpv-application-number">{app.number}</bdi>
                          </span>
                          {deleteReasons.has(app.id) && <p role="alert" className="mt-1 max-w-64 whitespace-normal text-xs text-amber-300">{deleteReasons.get(app.id)}</p>}
                        </td>

                        <td className="px-4 py-3 text-slate-400 whitespace-nowrap">
                          {formatDate(
                            app.date
                          )}
                        </td>

                        <td className="px-4 py-3 text-slate-200 font-medium max-w-[160px] truncate">
                          {app.customer}<div className="mt-1 text-sm font-semibold text-sky-300">{formatWorkVolume(app.actualVolume)}</div>
                        </td>

                        <td className="px-4 py-3 text-slate-400 max-w-[180px] truncate">
                          {app.address}
                        </td>

                        <td className="px-4 py-3 text-slate-400 max-w-[160px] truncate">
                          {
                            app.contractorName
                          }
                        </td>

                        <td className="px-4 py-3 text-slate-400 whitespace-nowrap">
                          {
                            app.contractorPhone
                          }
                        </td>

                        <td className="px-4 py-3">
                          <StatusBadge
                            label={displayApplicationStatus(app)}
                            className={applicationStatusColor(app)}
                          />
                        </td>

                        <td className="px-4 py-3 text-slate-200 font-medium whitespace-nowrap">
                          {(
                            app.amount ?? 0
                          ).toLocaleString(
                            'uk-UA'
                          )}{' '}
                          ₴
                        </td>

                        <td className="px-4 py-3">
                          <button
                            onClick={(
                              event
                            ) => {
                              event.stopPropagation();
                              onOpenApplication ? onOpenApplication(app.id) : setSelected(app);
                            }}
                            className="text-xs text-blue-400 hover:text-blue-300 hover:underline transition-colors"
                          >
                            Деталі
                          </button>
                        </td>
                      </tr>
                    )
                  )
                )}
              </tbody>
            </table>
          </div>
        </div>
        </>}
        {isOwner && selectedCount > 0 && <div className="h-20" aria-hidden="true" />}
      </PageHeader>

      {isOwner && selectedCount > 0 && createPortal(
        <div role="group" aria-label="Масові дії із заявками"
          className="fixed inset-x-3 bottom-[calc(74px+env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-md flex-wrap items-center gap-2 rounded-2xl border border-slate-600 bg-[#102336] p-2.5 text-slate-100 shadow-xl lg:bottom-5">
          {deleteNotice && <p className="w-full px-1 text-xs text-amber-200">{deleteNotice}</p>}
          <strong className="mr-auto pl-1 text-sm" role="status">Вибрано {selectedCount}</strong>
          <button type="button" disabled={deletingSelected} onClick={() => setSelectedIds(new Set())}
            className="min-h-11 rounded-lg px-2 text-sm text-slate-300 disabled:opacity-50">Зняти вибір</button>
          <button type="button" disabled={deletingSelected} onClick={handleDeleteSelectedApplications}
            className="flex min-h-11 items-center gap-1.5 rounded-lg bg-red-800 px-3 text-sm font-semibold text-white disabled:opacity-50">
            {deletingSelected ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}
            Видалити
          </button>
        </div>, document.body
      )}

      {selected && <ApplicationActionDrawer application={selected} onClose={() => setSelected(null)} onChanged={async () => { const updated=await readList(); const row=updated?.find(a=>a.id===selected.id); if(row)setSelected(row); }} />}

      {showNewModal && (
        <NewApplicationModal
          onClose={() =>
            setShowNewModal(false)
          }
          onCreated={
            loadApplications
          }
        />
      )}
    </>
  );
}
