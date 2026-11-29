import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AlertCircle, BarChart3, ChevronDown, Loader2, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  emptyStatisticsFilters, fetchStatistics,
  type StatisticsFilters, type StatisticsFinance, type StatisticsGroup,
  type StatisticsMonth, type StatisticsReport,
} from '@/lib/statisticsApi';
import './rpv-statistics.css';

const number = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 2 });
const currency = new Intl.NumberFormat('uk-UA', { style: 'currency', currency: 'UAH', maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat('uk-UA', { notation: 'compact', maximumFractionDigits: 1 });
const monthNames = new Intl.DateTimeFormat('uk-UA', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const sourceLabels = { all: 'Усі джерела', keycrm: 'KeyCRM', rpv: 'РПВ Контроль' };
const COLORS = { keycrm: '#76b8f0', rpv: '#9a8de2', confirmed: '#6ed2b5', comment: '#e8bb72', paid: '#6ed2b5', debt: '#e8bb72' };
const axisStyle = { fontSize: 12, fill: '#9fb5ca' };
const tooltipStyle = { background: '#12283e', border: '1px solid #49617a', borderRadius: '9px', color: '#eef6ff', fontSize: '13px', lineHeight: 1.5 };

function amount(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? number.format(value) : '—';
}

function money(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? currency.format(value) : 'Немає даних';
}

function dayLabel(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : value;
}

function monthLabel(value: string): string {
  const match = /^(\d{4})-(\d{2})/.exec(value);
  return match ? `${match[2]}.${match[1]}` : value;
}

function monthTitle(value: string): string {
  return /^\d{4}-\d{2}$/.test(value)
    ? monthNames.format(new Date(`${value}-01T12:00:00Z`))
    : value;
}

function periodLabel(filters: StatisticsFilters): string {
  if (filters.from && filters.to) return `${dayLabel(filters.from)} — ${dayLabel(filters.to)}`;
  if (filters.from) return `Від ${dayLabel(filters.from)}`;
  if (filters.to) return `До ${dayLabel(filters.to)}`;
  return 'Увесь період';
}

type Result = { key: string; report?: StatisticsReport; error?: string; limited?: boolean };

type Column<Row> = { id: string; label: string; cell: (row: Row) => ReactNode };

function DataTable<Row>({ caption, columns, rows, rowKey }: {
  caption: string;
  columns: Column<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
}) {
  return <div className="rpvs-table-scroll" role="region" aria-label={caption} tabIndex={0}>
    <table className="rpvs-table">
      <caption className="rpvs-sr-only">{caption}</caption>
      <thead><tr>{columns.map(column => <th key={column.id} scope="col">{column.label}</th>)}</tr></thead>
      <tbody>{rows.map(row => <tr key={rowKey(row)}>{columns.map((column, index) => index === 0
        ? <th key={column.id} scope="row">{column.cell(row)}</th>
        : <td key={column.id}>{column.cell(row)}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}

function Legend({ items }: { items: { label: string; color: string }[] }) {
  return <ul className="rpvs-legend">{items.map(item => <li key={item.label}>
    <span style={{ background: item.color }} aria-hidden="true" />{item.label}
  </li>)}</ul>;
}

function ChartEmpty({ children }: { children: ReactNode }) {
  return <div className="rpvs-chart-empty"><BarChart3 size={24} aria-hidden="true" /><p>{children}</p></div>;
}

function MonthlyCharts({ months, active }: { months: StatisticsMonth[]; active: boolean }) {
  const hasVolumes = months.some(month => month.orders > 0 && (month.rpv_confirmed_m3 != null || month.rpv_note_m3 != null));
  const tableLabel = `Дані за всі місяці · ${amount(months.length)}`;
  return <div className="rpvs-charts-grid">
    <figure className="rpvs-panel rpvs-chart-panel">
      <figcaption><h3>Замовлення по місяцях</h3><p>Уся вибрана історія з поділом за джерелами.</p></figcaption>
      <Legend items={[{ label: 'KeyCRM', color: COLORS.keycrm }, { label: 'РПВ Контроль', color: COLORS.rpv }]} />
      {months.length ? <>
        {active && <div className="rpvs-chart" aria-hidden="true"><ResponsiveContainer width="100%" height={245} minWidth={0}>
          <BarChart data={months} margin={{ top: 8, right: 6, bottom: 0, left: 0 }} accessibilityLayer={false}>
            <CartesianGrid vertical={false} stroke="#2a4056" strokeDasharray="3 3" />
            <XAxis dataKey="month" tick={axisStyle} tickFormatter={monthLabel} minTickGap={26} interval="preserveStartEnd" height={32} axisLine={false} tickLine={false} tickMargin={10} />
            <YAxis tick={axisStyle} tickFormatter={value => compact.format(Number(value))} allowDecimals={false} width={44} axisLine={false} tickLine={false} />
            <Tooltip contentStyle={tooltipStyle} labelFormatter={label => monthTitle(String(label))} formatter={(value, name) => [amount(typeof value === 'number' ? value : null), name]} cursor={{ fill: '#9fb5ca10' }} />
            <Bar dataKey="keycrm_orders" name="KeyCRM" fill={COLORS.keycrm} stackId="orders" maxBarSize={32} isAnimationActive={false} />
            <Bar dataKey="native_orders" name="РПВ Контроль" fill={COLORS.rpv} stackId="orders" maxBarSize={32} radius={[3, 3, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer></div>}
        <details className="rpvs-chart-data">
          <summary>{tableLabel}<ChevronDown size={16} aria-hidden="true" /></summary>
          <DataTable caption="Кількість замовлень за кожним місяцем" rows={months} rowKey={row => row.month} columns={[
            { id: 'month', label: 'Місяць', cell: row => monthLabel(row.month) },
            { id: 'orders', label: 'Усього', cell: row => amount(row.orders) },
            { id: 'keycrm', label: 'KeyCRM', cell: row => amount(row.keycrm_orders) },
            { id: 'native', label: 'РПВ Контроль', cell: row => amount(row.native_orders) },
            { id: 'completed', label: 'Виконано', cell: row => amount(row.completed_orders) },
          ]} />
        </details>
      </> : <ChartEmpty>За вибраними фільтрами немає датованих замовлень.</ChartEmpty>}
    </figure>
    <figure className="rpvs-panel rpvs-chart-panel">
      <figcaption><h3>Обсяг РПВ по місяцях, м³</h3><p>Відомі обсяги виконаних замовлень.</p></figcaption>
      <Legend items={[{ label: 'Підтверджений факт', color: COLORS.confirmed }, { label: 'Із заявки / коментаря', color: COLORS.comment }]} />
      {hasVolumes ? active && <div className="rpvs-chart" aria-hidden="true"><ResponsiveContainer width="100%" height={245} minWidth={0}>
        <BarChart data={months} margin={{ top: 8, right: 6, bottom: 0, left: 0 }} accessibilityLayer={false}>
          <CartesianGrid vertical={false} stroke="#2a4056" strokeDasharray="3 3" />
          <XAxis dataKey="month" tick={axisStyle} tickFormatter={monthLabel} minTickGap={26} interval="preserveStartEnd" height={32} axisLine={false} tickLine={false} tickMargin={10} />
          <YAxis tick={axisStyle} tickFormatter={value => compact.format(Number(value))} width={44} axisLine={false} tickLine={false} />
          <Tooltip contentStyle={tooltipStyle} labelFormatter={label => monthTitle(String(label))} formatter={(value, name) => [`${amount(typeof value === 'number' ? value : null)} м³`, name]} cursor={{ fill: '#9fb5ca10' }} />
          <Bar dataKey="rpv_confirmed_m3" name="Підтверджений факт" fill={COLORS.confirmed} stackId="volume" maxBarSize={32} isAnimationActive={false} />
          <Bar dataKey="rpv_note_m3" name="Із заявки / коментаря" fill={COLORS.comment} stackId="volume" maxBarSize={32} radius={[3, 3, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer></div> : <ChartEmpty>Відомих обсягів РПВ для місячного графіка немає.</ChartEmpty>}
      {months.length > 0 && <details className="rpvs-chart-data">
        <summary>{tableLabel}<ChevronDown size={16} aria-hidden="true" /></summary>
        <DataTable caption="Обсяг РПВ за кожним місяцем, кубічні метри" rows={months} rowKey={row => row.month} columns={[
          { id: 'month', label: 'Місяць', cell: row => monthLabel(row.month) },
          { id: 'confirmed', label: 'Факт, м³', cell: row => amount(row.rpv_confirmed_m3) },
          { id: 'comment', label: 'Із тексту, м³', cell: row => amount(row.rpv_note_m3) },
          { id: 'total', label: 'Разом, м³', cell: row => amount(row.rpv_order_m3) },
          { id: 'missing', label: 'Без обсягу', cell: row => amount(row.missing_volume_orders) },
        ]} />
        <p className="rpvs-table-note">«—» — обсяг не зазначено. Нуль у порожньому місяці означає відсутність замовлень.</p>
      </details>}
    </figure>
  </div>;
}

function GroupBreakdown({ title, groups }: { title: string; groups: StatisticsGroup[] }) {
  return <section className="rpvs-panel rpvs-breakdown-panel">
    <h3>{title}</h3>
    {groups.length ? <ul className="rpvs-group-list" tabIndex={0} aria-label={title}>{groups.map(group => <li key={group.name}>
      <h4>{group.name}</h4>
      <dl><div><dt>Замовлень</dt><dd>{amount(group.orders)}</dd></div>
        <div><dt>Виконано</dt><dd>{amount(group.completed_orders)}</dd></div>
        <div><dt>РПВ, м³</dt><dd>{amount(group.rpv_order_m3)}</dd></div></dl>
    </li>)}</ul> : <p className="rpvs-muted">Немає замовлень за вибраними фільтрами.</p>}
  </section>;
}

function FinanceSection({ finance, report, active }: { finance: StatisticsFinance; report: StatisticsReport; active: boolean }) {
  const hasNative = report.summary.native_orders > 0;
  const hasCrm = report.summary.keycrm_orders > 0;
  const hasMonthlyFinance = finance.monthly.some(month => [month.accrued_uah, month.paid_uah, month.debt_uah].some(value => value != null && value !== 0));
  return <section className="rpvs-finance-section">
    {hasNative && <div className="rpvs-panel">
      <header className="rpvs-section-heading"><h3>Розрахунки з підрядниками · РПВ Контроль</h3><p>Лише суми, зафіксовані в РПВ Контроль для вибраних замовлень.</p></header>
      <dl className="rpvs-finance-totals">
        <div><dt>Нараховано</dt><dd>{money(finance.accrued_uah)}</dd></div>
        <div><dt>Виплачено</dt><dd>{money(finance.paid_uah)}</dd></div>
        <div><dt>Залишок до виплати</dt><dd>{money(finance.debt_uah)}</dd></div>
      </dl>
      {finance.missing_amount_orders > 0 && <p className="rpvs-notice">Неповні суми: {amount(finance.missing_amount_orders)} замовлень. Відомі суми наведені окремо; пропуски потребують звірки.</p>}
      {hasMonthlyFinance && <figure className="rpvs-finance-chart">
        <figcaption><h4>Виплати за місяцем робіт</h4><p>Місяць замовлення; стан розрахунків на момент завантаження.</p></figcaption>
        <Legend items={[{ label: 'Виплачено', color: COLORS.paid }, { label: 'Залишок до виплати', color: COLORS.debt }]} />
        {active && <div className="rpvs-chart" aria-hidden="true"><ResponsiveContainer width="100%" height={230} minWidth={0}>
          <BarChart data={finance.monthly} margin={{ top: 8, right: 6, bottom: 0, left: 0 }} accessibilityLayer={false}>
            <CartesianGrid vertical={false} stroke="#2a4056" strokeDasharray="3 3" />
            <XAxis dataKey="month" tick={axisStyle} tickFormatter={monthLabel} minTickGap={26} interval="preserveStartEnd" height={32} axisLine={false} tickLine={false} tickMargin={10} />
            <YAxis tick={axisStyle} tickFormatter={value => compact.format(Number(value))} width={50} axisLine={false} tickLine={false} />
            <Tooltip contentStyle={tooltipStyle} labelFormatter={label => monthTitle(String(label))} formatter={(value, name) => [money(typeof value === 'number' ? value : null), name]} cursor={{ fill: '#9fb5ca10' }} />
            <Bar dataKey="paid_uah" name="Виплачено" fill={COLORS.paid} maxBarSize={24} radius={[3, 3, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="debt_uah" name="Залишок до виплати" fill={COLORS.debt} maxBarSize={24} radius={[3, 3, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer></div>}
        <details className="rpvs-chart-data"><summary>Таблиця розрахунків за місяцями<ChevronDown size={16} aria-hidden="true" /></summary>
          <DataTable caption="Розрахунки з підрядниками РПВ Контроль за місяцем робіт, гривні" rows={finance.monthly} rowKey={row => row.month} columns={[
            { id: 'month', label: 'Місяць робіт', cell: row => monthLabel(row.month) },
            { id: 'accrued', label: 'Нараховано, грн', cell: row => amount(row.accrued_uah) },
            { id: 'paid', label: 'Виплачено, грн', cell: row => amount(row.paid_uah) },
            { id: 'debt', label: 'Залишок, грн', cell: row => amount(row.debt_uah) },
          ]} />
        </details>
      </figure>}
    </div>}
    {hasCrm && <div className="rpvs-panel">
      <header className="rpvs-section-heading"><h3>Суми в архіві KeyCRM</h3><p>Збережені суми замовлень і закупівлі.</p></header>
      <dl className="rpvs-finance-totals rpvs-crm-totals">
        <div><dt>Сума замовлень</dt><dd>{money(finance.crm_amount_uah)}</dd><small>Суму зазначено: {amount(finance.crm_amount_orders)} замовлень</small></div>
        <div><dt>Закупівля за позиціями CRM</dt><dd>{money(finance.crm_procurement_uah)}</dd><small>Суму зазначено: {amount(finance.crm_procurement_orders)} замовлень</small></div>
      </dl>
      <p className="rpvs-muted">Ці суми не підтверджують оплату замовником чи виплату підряднику. Історичні платежі потребують окремої звірки.</p>
    </div>}
  </section>;
}

export default function RPVStatistics({ active = true }: { active?: boolean }) {
  const [draft, setDraft] = useState<StatisticsFilters>({ ...emptyStatisticsFilters });
  const [filters, setFilters] = useState<StatisticsFilters>({ ...emptyStatisticsFilters });
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [networkOptions, setNetworkOptions] = useState<string[]>([]);
  const requestKey = JSON.stringify([filters, attempt]);
  const current = result?.key === requestKey ? result : null;
  const report = current?.report;
  const loading = !current;
  const dateError = [draft.from, draft.to].some(value => value && (value < '2000-01-01' || value > '2100-12-31'))
    ? 'Вкажіть дати від 01.01.2000 до 31.12.2100.'
    : draft.from && draft.to && draft.from > draft.to
      ? 'Дата «від» має бути не пізніше дати «до».'
      : '';
  const filterCount = [filters.from || filters.to, filters.source === 'all' ? '' : filters.source, filters.network].filter(Boolean).length;
  const networks = useMemo(() => [...new Set([...networkOptions, draft.network, filters.network].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'uk')), [networkOptions, draft.network, filters.network]);

  useEffect(() => {
    if (!active || result?.key === requestKey) return;
    const controller = new AbortController();
    fetchStatistics(filters, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      if ('limited' in data) { setResult({ key: requestKey, limited: true }); return; }
      if (!data.summary || !Number.isFinite(data.summary.orders) || !Array.isArray(data.monthly)
        || !Array.isArray(data.statuses) || !Array.isArray(data.networks) || !Array.isArray(data.regions)
        || !Array.isArray(data.options?.networks)) {
        throw new Error('Сервер повернув неповні дані статистики. Спробуйте ще раз.');
      }
      setNetworkOptions(data.options.networks);
      setResult({ key: requestKey, report: data });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ key: requestKey, error: error instanceof Error ? error.message : 'Не вдалося завантажити статистику.' });
    });
    return () => controller.abort();
  }, [active, filters, requestKey, result]);

  function applyFilters() {
    if (dateError) return;
    setFilters({ ...draft });
  }

  function resetFilters() {
    setDraft({ ...emptyStatisticsFilters });
    setFilters({ ...emptyStatisticsFilters });
  }

  const months = useMemo(() => report ? [...report.monthly].sort((a, b) => a.month.localeCompare(b.month)) : [], [report]);
  const summary = report?.summary;
  const maxStatus = Math.max(1, ...(report?.statuses.map(status => status.count) ?? []));
  const hasOtherVolumes = summary && [summary.grease_m3, summary.cleaning_m, summary.washing_services].some(value => value != null);

  return <section className="rpv-statistics" aria-label="Статистика всієї історії РПВ">
    <div className="rpvs-toolbar">
      <div className="rpvs-scope"><strong>{periodLabel(filters)}</strong><span>{sourceLabels[filters.source]}{filters.network ? ` · ${filters.network}` : ''}</span></div>
      <button type="button" className="rpvs-button rpvs-refresh" onClick={() => setAttempt(value => value + 1)} disabled={loading} aria-label="Оновити статистику РПВ" title="Оновити статистику">
        <RefreshCw size={16} className={loading ? 'animate-spin' : undefined} aria-hidden="true" />
      </button>
      <details className="rpvs-filters">
        <summary><SlidersHorizontal size={15} aria-hidden="true" />Фільтри{filterCount > 0 && <span className="rpvs-filter-count">{filterCount}</span>}<ChevronDown size={16} aria-hidden="true" /></summary>
        <form onSubmit={event => { event.preventDefault(); applyFilters(); }}>
          <div className="rpvs-filter-fields">
            <label><span>Дата від</span><input type="date" min="2000-01-01" max="2100-12-31" value={draft.from} onChange={event => { const value = event.currentTarget.value; setDraft(previous => ({ ...previous, from: value })); }} /></label>
            <label><span>Дата до</span><input type="date" min="2000-01-01" max="2100-12-31" value={draft.to} onChange={event => { const value = event.currentTarget.value; setDraft(previous => ({ ...previous, to: value })); }} /></label>
            <label><span>Джерело</span><select value={draft.source} onChange={event => { const value = event.currentTarget.value as StatisticsFilters['source']; setDraft(previous => ({ ...previous, source: value })); }}>
              <option value="all">Усі джерела</option><option value="keycrm">KeyCRM</option><option value="rpv">РПВ Контроль</option>
            </select></label>
            <label><span>Мережа</span><select value={draft.network} onChange={event => { const value = event.currentTarget.value; setDraft(previous => ({ ...previous, network: value })); }}>
              <option value="">Усі мережі</option>{networks.map(network => <option key={network} value={network}>{network}</option>)}
            </select></label>
          </div>
          {dateError && <p className="rpvs-form-error" role="alert">{dateError}</p>}
          <div className="rpvs-filter-actions"><button type="submit" className="rpvs-button is-primary" disabled={Boolean(dateError)}>Застосувати</button>
            <button type="button" className="rpvs-button" onClick={resetFilters}>Увесь період · усі джерела</button></div>
          <p className="rpvs-filter-note">Нові фільтри діють після натискання «Застосувати».</p>
        </form>
      </details>
    </div>

    {loading ? <div className="rpvs-loading" role="status"><Loader2 size={20} className="animate-spin" aria-hidden="true" /><span>Завантажуємо всю вибрану історію…</span></div>
      : current?.limited ? <div className="rpvs-state" role="status"><AlertCircle size={22} aria-hidden="true" /><div><h3>Ліміт переглядів вичерпано</h3><p>Денний ліміт статистики для вашої ролі вже використано.</p></div><button type="button" className="rpvs-button" onClick={() => setAttempt(value => value + 1)}>Спробувати ще раз</button></div>
      : current?.error ? <div className="rpvs-state is-error" role="alert"><AlertCircle size={22} aria-hidden="true" /><div><h3>Статистика не завантажилась</h3><p>{current.error}</p></div><button type="button" className="rpvs-button" onClick={() => setAttempt(value => value + 1)}>Спробувати ще раз</button></div>
      : report && summary && <>
        <dl className="rpvs-summary">
          <div><dt>Замовлення в обліку</dt><dd>{amount(summary.orders)}</dd><small>РПВ Контроль: {amount(summary.native_orders)}</small></div>
          <div><dt>Архів KeyCRM</dt><dd>{amount(summary.keycrm_orders)}</dd><small>У вибраній історії</small></div>
          <div><dt>Виконано</dt><dd>{amount(summary.completed_orders)}</dd><small>Із них РПВ: {amount(summary.completed_rpv_orders)}</small></div>
          <div className="rpvs-volume-total"><dt>РПВ · обсяг замовлень</dt><dd>{amount(summary.rpv_order_m3)}<span> м³</span></dd>
            <small><span>Факт <b>{amount(summary.rpv_confirmed_m3)} м³</b></span><span>Із тексту <b>{amount(summary.rpv_note_m3)} м³</b></span></small></div>
        </dl>

        <div className="rpvs-coverage" aria-label="Повнота історичних даних">
          <span className={summary.missing_volume_orders > 0 ? 'needs-review' : ''}>Без обсягу РПВ: <strong>{amount(summary.missing_volume_orders)}</strong></span>
          <span className={summary.volume_review_orders > 0 ? 'needs-review' : ''}>Звірити обсяг: <strong>{amount(summary.volume_review_orders)}</strong></span>
          <span className={summary.undated_orders > 0 ? 'needs-review' : ''}>Без дати: <strong>{amount(summary.undated_orders)}</strong></span>
          <span>Без підрядника: <strong>{amount(summary.unassigned_orders)}</strong></span>
        </div>
        {summary.undated_orders > 0 && <p className="rpvs-notice">{filters.from || filters.to
          ? `Замовлень без дати: ${amount(summary.undated_orders)}. У підсумки вибраного періоду не включено.`
          : `Замовлень без дати: ${amount(summary.undated_orders)}. Враховано в підсумках за весь період; у місячних графіках не відображено.`}</p>}

        {summary.orders === 0 && <div className="rpvs-empty"><BarChart3 size={24} aria-hidden="true" /><p>За вибраними фільтрами замовлень немає.</p><button type="button" className="rpvs-button" onClick={resetFilters}>Показати всю історію</button></div>}
        {summary.orders > 0 && <>
          <MonthlyCharts months={months} active={active} />
          {hasOtherVolumes && <section className="rpvs-panel rpvs-other-services"><h3>Інші послуги</h3><dl>
            <div><dt>Жировідходи</dt><dd>{amount(summary.grease_m3)}<span> м³</span></dd></div>
            <div><dt>Прочищення</dt><dd>{amount(summary.cleaning_m)}<span> пог. м</span></dd></div>
            <div><dt>Розмивання</dt><dd>{amount(summary.washing_services)}<span> послуг</span></dd></div>
          </dl></section>}
          <div className="rpvs-breakdowns">
            <section className="rpvs-panel rpvs-breakdown-panel"><h3>Статуси замовлень</h3>
              <ul className="rpvs-status-list" tabIndex={0} aria-label="Кількість замовлень за статусами">{report.statuses.map(status => <li key={status.status}>
                <div><span>{status.status}</span><strong>{amount(status.count)}</strong></div>
                <span className="rpvs-status-track" aria-hidden="true"><span style={{ width: `${Math.max(0, status.count) / maxStatus * 100}%` }} /></span>
              </li>)}</ul>
            </section>
            <GroupBreakdown title="За мережами" groups={report.networks} />
            <GroupBreakdown title="За регіонами об’єктів" groups={report.regions} />
          </div>
          {report.financial_access && report.finance && <FinanceSection finance={report.finance} report={report} active={active} />}
        </>}

        <details className="rpvs-method"><summary>Що входить у статистику<ChevronDown size={16} aria-hidden="true" /></summary><div>
          <p>Враховано замовлення KeyCRM і РПВ Контроль, зокрема без призначеного підрядника. Скасовані замовлення рахуються окремо: <strong>{amount(summary.excluded_cancelled_orders)}</strong>.</p>
          <p>Обсяг РПВ — сума відомих обсягів виконаних замовлень. За наявності використовується підтверджений факт; інакше — однозначний обсяг із заявки або коментаря. Одне замовлення не додається двічі.</p>
          <p>«Без обсягу РПВ» стосується виконаних замовлень РПВ або замовлень із невизначеною послугою. Замовлення лише інших відомих послуг не включаються в цей показник.</p>
          <p>«—» означає відсутність даних. Замовлення без дати входять у підсумок за весь період; діапазон дат і місячні графіки їх виключають.</p>
          {report.bounds?.from && report.bounds?.to && <p>Доступна історія для джерела й мережі: <strong>{dayLabel(report.bounds.from)} — {dayLabel(report.bounds.to)}</strong>.</p>}
        </div></details>
      </>}
  </section>;
}
