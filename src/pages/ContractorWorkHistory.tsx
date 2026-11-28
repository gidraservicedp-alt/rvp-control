import { useEffect, useState, type FormEvent } from 'react';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';

type Filters = { query: string; from: string; to: string };
type Service = { service: string; qty: number | null; unit: string | null; evidence: string | null };
type Group = { contractor: string; contractor_key: string; orders: number; completed_orders: number };
type View = 'groups' | 'orders' | 'mentions';
type Assignment = {
  contractor_key: string;
  evidence: 'assigned' | 'comment';
  order_no: string;
  day: string | null;
  date_basis: string;
  contractor: string;
  status: string;
  completed: boolean;
  site: string | null;
  buyer: string | null;
  azk_code: string | null;
  services: Service[];
  rpv_confirmed_m3: number | null;
  upg_billable_m3: number | null;
};
type History = {
  total_orders: number;
  unassigned_orders: number;
  total_included_orders: number;
  total_contractors: number;
  total_assignments: number;
  completed_orders: number;
  mention_links: number;
  mentioned_orders: number;
  rows: (Assignment | Group)[];
  page_size: number;
};

const emptyFilters: Filters = { query: '', from: '', to: '' };
const numbers = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 });
const dates = new Intl.DateTimeFormat('uk-UA', { timeZone: 'UTC' });
const inputStyle = 'min-h-11 w-full min-w-0 rounded-lg border border-slate-600 bg-slate-950 px-3 text-base text-white';
const buttonStyle = 'inline-flex min-h-11 items-center justify-center gap-1 rounded-lg border border-slate-600 px-3 text-sm font-medium text-slate-200 disabled:opacity-40';

function formatDay(iso: string) {
  return dates.format(new Date(iso.slice(0, 10) + 'T00:00:00Z'));
}

function AssignmentCard({ job }: { job: Assignment }) {
  return (
    <article className="min-w-0 rounded-xl border border-slate-700 bg-[#132236] p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-0 break-words text-base font-semibold text-white">{job.contractor}</h3>
        <span className={`rounded-md px-2 py-1 text-xs ${job.completed ? 'bg-emerald-950 text-emerald-200' : 'bg-slate-700 text-slate-200'}`}>{job.status}</span>
      </div>
      {job.evidence === 'comment' && <p className="mt-2 text-xs font-medium text-amber-200">Телефон згадано · призначення не підтверджено</p>}
      <p className="mt-1 text-sm font-medium text-sky-200">KeyCRM № {job.order_no}</p>
      {job.day && <p className="mt-1 text-sm text-slate-300">{job.date_basis} · <time dateTime={job.day}>{formatDay(job.day)}</time></p>}
      <p className="mt-3 break-words text-sm font-semibold text-slate-100">
        {[job.buyer, job.azk_code && `АЗК ${job.azk_code}`].filter(Boolean).join(' · ') || (job.site ? 'Об’єкт' : 'Об’єкт не вказано')}
      </p>
      {job.site && <p className="mt-0.5 break-words text-sm text-slate-300">{job.site}</p>}
      {job.evidence !== 'comment' && (job.services.length > 0 ? (
        <div className="mt-3 border-t border-slate-700 pt-3"><h4 className="mb-2 text-xs font-semibold text-slate-300">Послуги заявки</h4>
        <ul className="grid gap-2">
          {job.services.map((line, index) => (
            <li key={index} className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
              <span className="min-w-0 break-words text-slate-200">{line.service}</span>
              <span className="text-right font-medium tabular-nums text-slate-100">
                {line.qty == null ? 'Кількість не вказано' : [numbers.format(line.qty), line.unit].filter(Boolean).join(' ')}
              </span>
              {line.evidence && <small className="w-full break-words text-slate-400">{line.evidence}</small>}
            </li>
          ))}
        </ul></div>
      ) : <p className="mt-3 text-sm text-slate-400">Послугу не вказано.</p>)}
      {job.evidence !== 'comment' && (job.rpv_confirmed_m3 != null || job.upg_billable_m3 != null) && (
        <dl className="mt-3 grid gap-1 border-t border-slate-700 pt-2 text-sm">
          {job.rpv_confirmed_m3 != null && <div className="flex flex-wrap justify-between gap-x-2">
            <dt className="text-slate-300">Підтверджено РПВ за заявкою</dt><dd className="font-semibold text-sky-200">{numbers.format(job.rpv_confirmed_m3)} м³</dd>
          </div>}
          {job.upg_billable_m3 != null && <div className="flex flex-wrap justify-between gap-x-2">
            <dt className="text-slate-300">РПВ до розрахунку UPG</dt><dd className="font-semibold text-slate-200">{numbers.format(job.upg_billable_m3)} м³</dd>
          </div>}
        </dl>
      )}
    </article>
  );
}

export default function ContractorWorkHistory() {
  const [draft, setDraft] = useState(emptyFilters);
  const [filters, setFilters] = useState(emptyFilters);
  const [view, setView] = useState<View>('groups');
  const [selected, setSelected] = useState<Pick<Group, 'contractor' | 'contractor_key'> | null>(null);
  const [page, setPage] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const requestKey = JSON.stringify([filters, view, page, selected?.contractor_key, attempt]);
  const [loaded, setLoaded] = useState<{ key: string; data: History } | null>(null);
  const history = loaded?.key === requestKey ? loaded.data : null;
  const [error, setError] = useState('');
  const [limited, setLimited] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoaded(null);
    setError('');
    setLimited(false);
    async function load() {
      const response = await supabase.rpc('rpv_contractor_statistics', {
        p_from: filters.from || null,
        p_to: filters.to || null,
        p_query: filters.query,
        p_page: page,
        p_group: view === 'groups',
        p_mentions: view === 'mentions',
        p_contractor: selected?.contractor_key ?? null,
      }).abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (response.error) {
        setError(response.error.code === '42501' ? 'У вашої ролі немає доступу до історії підрядників.' : 'Не вдалося завантажити історію підрядників.');
      } else if (response.data?.limited) {
        setLimited(true);
      } else if (Array.isArray(response.data?.rows) && response.data.page_size > 0) {
        setLoaded({ key: requestKey, data: response.data as History });
      } else {
        setError('Сервер повернув неповні дані історії.');
      }
    }
    load().catch(() => {
      if (!controller.signal.aborted) setError('Не вдалося завантажити історію підрядників.');
    });
    return () => controller.abort();
  }, [filters, page, requestKey, view, selected]);

  function apply(event: FormEvent) {
    event.preventDefault();
    setPage(0);
    setFilters({ ...draft, query: draft.query.trim() });
    if (draft.query.trim() !== filters.query) setSelected(null);
  }

  const period = filters.from && filters.to ? `${formatDay(filters.from)} – ${formatDay(filters.to)}`
    : filters.from ? `Від ${formatDay(filters.from)}`
    : filters.to ? `До ${formatDay(filters.to)}` : 'Усі періоди';
  const count = !history ? 0 : view === 'groups' ? history.total_contractors :
    view === 'mentions' ? history.mention_links : history.total_assignments;
  const pages = history ? Math.ceil(count / history.page_size) : 0;
  const switchView = (next: View) => {
    setView(next); setSelected(null); setPage(0);
  };

  return (
    <section className="mx-auto grid w-full max-w-5xl gap-4" aria-labelledby="crm-work-title">
      <header>
        <h2 id="crm-work-title" className="text-xl font-semibold text-white">Історія робіт підрядників</h2>

      </header>
      <nav aria-label="Вигляд історії" className="flex flex-wrap gap-2">
        {([['groups','За підрядниками'], ['orders','Призначені заявки'], ['mentions','Згадки в коментарях']] as const).map(([mode, label]) => (
          <button key={mode} type="button" aria-pressed={view === mode} onClick={() => switchView(mode)}
            className={buttonStyle + (view === mode ? ' border-sky-500 bg-sky-950 text-white' : '')}>{label}</button>
        ))}
      </nav>
      {selected && <div className="flex flex-wrap items-center justify-between gap-2 text-sky-200">
        <strong>{selected.contractor}</strong><button className={buttonStyle} onClick={() => switchView('groups')}>До підрядників</button>
      </div>}
      <form onSubmit={apply} className="grid min-w-0 grid-cols-1 gap-3 rounded-xl border border-slate-700 bg-[#101e2f] p-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="grid min-w-0 gap-1 text-sm text-slate-300 lg:col-span-2">Підрядник
          <input type="search" maxLength={80} className={inputStyle} value={draft.query}
            placeholder="Ім’я, тег або цифри телефону" onChange={e => setDraft({ ...draft, query: e.target.value })} />
        </label>
        <label className="grid min-w-0 gap-1 text-sm text-slate-300">Від
          <input type="date" className={inputStyle} value={draft.from} max={draft.to || undefined}
            onChange={e => setDraft({ ...draft, from: e.target.value })} />
        </label>
        <label className="grid min-w-0 gap-1 text-sm text-slate-300">До
          <input type="date" className={inputStyle} value={draft.to} min={draft.from || undefined}
            onChange={e => setDraft({ ...draft, to: e.target.value })} />
        </label>
        <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-4">
          <button type="submit" className="min-h-11 rounded-lg bg-sky-800 px-4 text-sm font-semibold text-white">Показати</button>
          {(draft.query || draft.from || draft.to || filters.query || filters.from || filters.to) && (
            <button type="button" className={buttonStyle} onClick={() => {
              setDraft(emptyFilters); setFilters(emptyFilters); setPage(0);
            }}>Скинути</button>
          )}
        </div>
      </form>
      {error ? <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-rose-200">{error}
        <button className={buttonStyle} onClick={() => setAttempt(attempt + 1)}>Повторити</button>
      </div> : limited ? <p role="status">Денний ліміт переглядів історії вичерпано.</p>
      : !history ? <p role="status" className="flex items-center gap-2 text-sm text-slate-300"><Loader2 size={16} className="animate-spin"/> Завантажуємо історію…</p>
      : <>
        <p className="text-sm font-medium text-sky-200">{[period, filters.query].filter(Boolean).join(' · ')}</p>
        {view !== 'mentions' && <dl className="grid grid-cols-3 gap-2">
          {([['Підрядники', history.total_contractors], ['Заявки', history.total_orders], ['Виконані або закриті', history.completed_orders]] as const).map(([label, value]) => (
            <div key={label} className="rounded-xl border border-slate-700 bg-[#132236] p-2.5 sm:p-4">
              <dt className="text-xs text-slate-300 sm:text-sm">{label}</dt>
              <dd className="mt-2 text-xl font-semibold tabular-nums text-white">{numbers.format(value)}</dd>
            </div>
          ))}
        </dl>}
        {view !== 'mentions' && !selected && !filters.query && history.unassigned_orders > 0 && (
          <p className="text-sm text-slate-300">Без підтвердженого підрядника за цей період — {numbers.format(history.unassigned_orders)} із {numbers.format(history.total_included_orders)} заявок KeyCRM.</p>
        )}
        {view === 'groups' ? <>
          <h2 className="text-base font-semibold text-slate-100">Підрядники з призначеними заявками</h2>
          {history.rows.length ? <div className="grid min-w-0 gap-2 lg:grid-cols-2">
            {(history.rows as Group[]).map(group => <button type="button" key={group.contractor_key}
              onClick={() => { setSelected({ contractor: group.contractor, contractor_key: group.contractor_key }); setView('orders'); setPage(0); }}
              className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-slate-700 bg-[#132236] p-4 text-left hover:border-sky-500">
              <span className="min-w-0"><strong className="block break-words text-base text-white">{group.contractor}</strong>
                <span className="mt-1 block text-sm text-slate-300">Призначено {numbers.format(group.orders)} · Виконано або закрито {numbers.format(group.completed_orders)}</span></span>
              <ChevronRight aria-hidden="true" className="shrink-0 text-sky-300" size={18}/>
            </button>)}
          </div> : <p role="status" className="text-sm text-slate-300">За цими умовами підрядників немає.</p>}
        </> : <>
          <h2 className="text-base font-semibold text-slate-100">{view === 'mentions'
            ? `Згадки · ${numbers.format(history.mention_links)} у ${numbers.format(history.mentioned_orders)} заявках`
            : `Призначення · ${numbers.format(history.total_assignments)}`}</h2>
          {history.rows.length ? <div className="grid min-w-0 gap-3 lg:grid-cols-2">
            {(history.rows as Assignment[]).map(job => <AssignmentCard key={job.order_no + '|' + job.contractor_key} job={job}/>)}
          </div> : <p role="status" className="text-sm text-slate-300">{view === 'mentions' ? 'За цими умовами згадок немає.' : 'За цими умовами призначень немає.'}</p>}
        </>}
        {pages > 1 && <nav aria-label="Сторінки історії" className="flex flex-wrap items-center justify-between gap-2">
          <button className={buttonStyle} disabled={page === 0} onClick={() => setPage(page - 1)}><ChevronLeft size={16} /> Назад</button>
          <span className="text-sm text-slate-300">Сторінка {page + 1} із {pages}</span>
          <button className={buttonStyle} disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Далі <ChevronRight size={16} /></button>
        </nav>}
      </>}
    </section>
  );
}
