import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Loader2, Phone, RefreshCw, Search, UsersRound } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { normalizeStatus } from '@/utils/helpers';
import {
  emptyContractorFilters,
  type ContractorFilters, type ContractorGroup, type ContractorMetrics,
  type ContractorOrder, type ContractorStatistics, type ContractorView,
} from '@/lib/contractorStatistics';
import './contractor-statistics.css';

const numbers = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 });
const money = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 2 });
const dates = new Intl.DateTimeFormat('uk-UA', { timeZone: 'UTC' });
const serviceNames: Record<string, string> = {
  rpv: 'Відкачування РПВ', grease: 'Жировловлювачі', cleaning: 'Прочищення',
  washing: 'Гідродинамічне розмивання', other: 'Інші послуги',
};
const sourceNames = { keycrm: 'KeyCRM', rpv: 'РПВ Контроль' };

function formatDay(value: string | null) {
  if (!value) return 'Немає дати';
  const date = new Date(value.slice(0, 10) + 'T00:00:00Z');
  return Number.isNaN(date.valueOf()) ? 'Немає дати' : dates.format(date);
}

function Quantity({ value, unit = '' }: { value: number | null; unit?: string }) {
  return value == null ? <span className="cs-unknown" title="Немає даних про обсяг">—</span>
    : <>{numbers.format(value)}{unit && <span className="cs-unit"> {unit}</span>}</>;
}

// Older RPC responses remain usable while the database and browser update.
function orderVolume(metrics: ContractorMetrics): number | null {
  return metrics.rpv_order_m3 ?? metrics.rpv_m3 ?? null;
}

function VolumeSources({ metrics }: { metrics: ContractorMetrics }) {
  return <span className="cs-volume-sources">
    {metrics.rpv_m3 != null && <span>Підтверджений факт: <strong>{numbers.format(metrics.rpv_m3)} м³</strong></span>}
    {metrics.rpv_note_m3 != null && <span>Із заявок / коментарів: <strong>{numbers.format(metrics.rpv_note_m3)} м³</strong></span>}
  </span>;
}

function assignmentLabel(job: ContractorOrder) {
  switch (job.assignment_basis ?? (job.source === 'rpv' ? 'native' : job.evidence === 'assigned' ? 'order_item' : 'conflict')) {
    case 'manager_comment': return 'Підрядник за телефоном у коментарі';
    case 'client_card': return 'Підрядник за телефоном у картці';
    case 'order_item': return 'Підрядник у позиції KeyCRM';
    case 'native': return 'Призначено в РПВ Контроль';
    default: return 'Призначення потребує звірки';
  }
}

function Currency({ value }: { value: number | null }) {
  return value == null ? <span className="cs-unknown" title="Суму не підтверджено">—</span>
    : <>{money.format(value)}<span className="cs-unit"> грн</span></>;
}

function Tags({ values }: { values: string[] }) {
  const tags = [...new Set(values)];
  return tags.length ? <div className="cs-tags">{tags.map(tag => <span key={tag}>{tag}</span>)}</div> : null;
}

function DataNotes({ metrics, financialAccess }: { metrics: ContractorMetrics; financialAccess: boolean }) {
  const notes = [
    financialAccess && metrics.unknown_payment_orders > 0 && `Оплати KeyCRM: звірити ${numbers.format(metrics.unknown_payment_orders)}`,
    financialAccess && metrics.missing_amount_orders > 0 && `Суми для звірки: ${numbers.format(metrics.missing_amount_orders)}`,
    metrics.missing_quantity_orders > 0 && `Неповні обсяги: ${numbers.format(metrics.missing_quantity_orders)}`,
    metrics.unallocated_orders > 0 && `Обсяги не розподілені: ${numbers.format(metrics.unallocated_orders)}`,
    (metrics.volume_review_orders ?? 0) > 0 && `Обсяг потребує звірки: ${numbers.format(metrics.volume_review_orders)}`,
  ].filter(Boolean);
  return notes.length ? <ul className="cs-data-notes" aria-label="Дані для звірки">{notes.map(note => <li key={String(note)}>{note}</li>)}</ul> : null;
}

function VolumeMetrics({ metrics }: { metrics: ContractorMetrics }) {
  return <dl className="cs-volume-metrics">
    <div><dt>РПВ · обсяг замовлень</dt><dd><Quantity value={orderVolume(metrics)} unit="м³" /></dd><VolumeSources metrics={metrics} /></div>
    <div><dt>Жировловлювачі</dt><dd><Quantity value={metrics.grease_m3} unit="м³" /></dd></div>
    <div><dt>Прочищення</dt><dd><Quantity value={metrics.cleaning_m} unit="пог. м" /></dd></div>
    <div><dt>Розмивання</dt><dd><Quantity value={metrics.washing_services} unit="послуг" /></dd></div>
  </dl>;
}

function FinanceMetrics({ metrics, nativeOrders }: { metrics: ContractorMetrics; nativeOrders?: number }) {
  return <dl className="cs-finance-metrics">
    <div><dt>Закупівля KeyCRM</dt><dd><Currency value={metrics.crm_procurement_uah} /></dd></div>
    <div><dt>Нараховано РПВ</dt><dd><Currency value={nativeOrders === 0 ? null : metrics.native_accrued_uah} /></dd></div>
    <div><dt>Сплачено РПВ</dt><dd><Currency value={nativeOrders === 0 ? null : metrics.native_paid_uah} /></dd></div>
    <div><dt>Борг РПВ</dt><dd className={metrics.native_debt_uah ? 'cs-debt' : ''}><Currency value={nativeOrders === 0 ? null : metrics.native_debt_uah} /></dd></div>
  </dl>;
}

function ContractorRoster({ groups, financialAccess, open }: {
  groups: ContractorGroup[]; financialAccess: boolean; open: (group: ContractorGroup) => void;
}) {
  return <>
    <div className="cs-table-wrap" tabIndex={0} role="region" aria-label="Таблиця підрядників, можна прокрутити горизонтально">
      <table className="cs-table">
        <caption className="sr-only">Підрядники, підтверджені роботи, обсяги та розрахунки за вибраними умовами</caption>
        <thead><tr>
          <th scope="col">Підрядник</th><th scope="col">Замовлення</th>
          <th scope="col">РПВ, м³<br /><span>обсяг замовлень</span></th>
          <th scope="col">Жировловлювачі,<br />м³</th><th scope="col">Прочищення,<br />пог. м</th>
          <th scope="col">Розмивання,<br />послуг</th>
          {financialAccess && <><th scope="col">Закупівля<br />KeyCRM</th><th scope="col">Розрахунки<br />РПВ Контроль</th></>}
          <th scope="col">Остання<br />виконана робота</th>
        </tr></thead>
        <tbody>{groups.map(group => <tr key={group.contractor_key}>
          <th scope="row"><button className="cs-person-button" type="button" onClick={() => open(group)}>
            <strong>{group.contractor}</strong><span>Картка та історія</span>
          </button><Tags values={group.tags.slice(0, 3)} />
            {group.regions.length > 0 && <p className="cs-row-region">{group.regions.join(' · ')}</p>}
          </th>
          <td><strong>{numbers.format(group.orders)}</strong><small>виконано / закрито {numbers.format(group.completed_orders)}</small>
            {group.keycrm_orders > 0 && <small>KeyCRM · {numbers.format(group.keycrm_orders)}</small>}
            {group.native_orders > 0 && <small>РПВ · {numbers.format(group.native_orders)}</small>}
            {(group.metrics.comment_assigned_orders ?? 0) > 0 && <small>За телефоном у заявці · {numbers.format(group.metrics.comment_assigned_orders)}</small>}
          </td>
          <td><Quantity value={orderVolume(group.metrics)} /><VolumeSources metrics={group.metrics} />
            {(group.metrics.volume_review_orders ?? 0) > 0 && <small className="cs-attention">Обсяг потребує звірки: {numbers.format(group.metrics.volume_review_orders)}</small>}
            {group.metrics.upg_billable_m3 != null && <small>UPG до розрахунку<br />{numbers.format(group.metrics.upg_billable_m3)} м³</small>}
          </td>
          <td><Quantity value={group.metrics.grease_m3} /></td>
          <td><Quantity value={group.metrics.cleaning_m} /></td>
          <td><Quantity value={group.metrics.washing_services} /></td>
          {financialAccess && <>
            <td><Currency value={group.metrics.crm_procurement_uah} />
              {group.metrics.unknown_payment_orders > 0 && <small className="cs-attention">Оплати: потрібна звірка</small>}
            </td>
            <td>{group.native_orders > 0 ? <dl className="cs-inline-finance">
              <div><dt>Нараховано</dt><dd><Currency value={group.metrics.native_accrued_uah} /></dd></div>
              <div><dt>Сплачено</dt><dd><Currency value={group.metrics.native_paid_uah} /></dd></div>
              <div><dt>Борг</dt><dd className={group.metrics.native_debt_uah ? 'cs-debt' : ''}><Currency value={group.metrics.native_debt_uah} /></dd></div>
            </dl> : <span className="cs-unknown">Немає обліку РПВ</span>}
              {group.metrics.missing_amount_orders > 0 && <small className="cs-attention">Суми для звірки: {group.metrics.missing_amount_orders}</small>}
            </td>
          </>}
          <td>{group.last_work_day ? <time dateTime={group.last_work_day}>{formatDay(group.last_work_day)}</time> : <span className="cs-unknown">Ще немає</span>}
            {group.metrics.missing_quantity_orders > 0 && <small className="cs-attention">Неповні обсяги: {group.metrics.missing_quantity_orders}</small>}
            {group.metrics.unallocated_orders > 0 && <small className="cs-attention">Не розподілено: {group.metrics.unallocated_orders}</small>}
          </td>
        </tr>)}</tbody>
      </table>
    </div>
    <div className="cs-mobile-roster">{groups.map(group => <article className="cs-contractor-card" key={group.contractor_key}>
      <div className="cs-card-heading"><button type="button" className="cs-person-button" onClick={() => open(group)}>
        <strong>{group.contractor}</strong><span>Картка та історія</span>
      </button>{group.phone && <a className="cs-call" href={`tel:${group.phone}`} aria-label={`Зателефонувати ${group.contractor}`}><Phone size={18} /></a>}</div>
      <Tags values={[...group.sources.map(source => sourceNames[source]), ...group.tags.slice(0, 3)]} />
      {group.orders === 0 ? <p className="cs-no-work">Ще немає підтверджених робіт</p> : <>
        <div className="cs-order-counts"><p><strong>{numbers.format(group.orders)}</strong> замовлень</p><p><strong>{numbers.format(group.completed_orders)}</strong> виконано / закрито</p></div>
        {(group.metrics.comment_assigned_orders ?? 0) > 0 && <p className="cs-evidence-count">За телефоном у заявці · {numbers.format(group.metrics.comment_assigned_orders)} замовлень</p>}
        <dl className="cs-known-volumes">
          {orderVolume(group.metrics) != null && <div className="cs-order-volume-cell"><dt>РПВ · обсяг замовлень</dt><dd><Quantity value={orderVolume(group.metrics)} unit="м³" /></dd><VolumeSources metrics={group.metrics} /></div>}
          {group.metrics.grease_m3 != null && <div><dt>Жировловлювачі</dt><dd><Quantity value={group.metrics.grease_m3} unit="м³" /></dd></div>}
          {group.metrics.cleaning_m != null && <div><dt>Прочищення</dt><dd><Quantity value={group.metrics.cleaning_m} unit="пог. м" /></dd></div>}
          {group.metrics.washing_services != null && <div><dt>Розмивання</dt><dd><Quantity value={group.metrics.washing_services} unit="послуг" /></dd></div>}
        </dl>
        {(group.metrics.volume_review_orders ?? 0) > 0 && <p className="cs-volume-review cs-attention">Обсяг потребує звірки: {numbers.format(group.metrics.volume_review_orders)}</p>}
        {financialAccess && <div className="cs-card-finance-insight">
          {group.metrics.native_debt_uah != null && group.metrics.native_debt_uah > 0 && <p><span>Борг РПВ</span><strong className="cs-debt"><Currency value={group.metrics.native_debt_uah} /></strong></p>}
          {group.metrics.crm_procurement_uah != null && <p><span>Закупівля KeyCRM</span><strong><Currency value={group.metrics.crm_procurement_uah} /></strong></p>}
          {group.metrics.unknown_payment_orders > 0 && <small>Оплати KeyCRM потребують звірки</small>}
          {group.metrics.missing_amount_orders > 0 && <small className="cs-attention">Суми для звірки: {numbers.format(group.metrics.missing_amount_orders)}</small>}
        </div>}
        <details className="cs-card-breakdown"><summary>Усі показники<ChevronDown size={16} aria-hidden="true" /></summary><div>
          <VolumeMetrics metrics={group.metrics} />
          {group.metrics.upg_billable_m3 != null && <p className="cs-billable">UPG до розрахунку: <strong>{numbers.format(group.metrics.upg_billable_m3)} м³</strong></p>}
          {financialAccess && <FinanceMetrics metrics={group.metrics} nativeOrders={group.native_orders} />}
          <p className="cs-last-work">Остання виконана робота: {group.last_work_day ? <time dateTime={group.last_work_day}>{formatDay(group.last_work_day)}</time> : 'ще немає'}</p>
          <DataNotes metrics={group.metrics} financialAccess={financialAccess} />
        </div></details>
      </>}
    </article>)}</div>
  </>;
}

function OrderCard({ job, financialAccess }: { job: ContractorOrder; financialAccess: boolean }) {
  const isMention = job.evidence === 'comment';
  const title = `${job.source === 'keycrm' ? 'KeyCRM' : 'РПВ'} № ${job.order_no}`;
  const volume = job.rpv_order_m3 ?? job.rpv_confirmed_m3 ?? null;
  const basis = job.volume_basis ?? (job.rpv_confirmed_m3 != null ? 'confirmed' : null);
  return <article className="cs-order-card">
    <header><div><h4>{job.contractor}</h4><p className="rpv-application-number">{title}</p></div>
      <span className={`cs-status ${job.completed ? 'is-completed' : ''}`}>{job.source === 'rpv' ? normalizeStatus(job.status) : job.status}</span></header>
    <p className={`cs-assignment-basis ${isMention ? 'cs-attention' : ''}`}>{assignmentLabel(job)}</p>
    <p className="cs-order-place">{[job.network, job.azk_code && `АЗК ${job.azk_code}`].filter(Boolean).join(' · ') || 'Об’єкт не вказано'}</p>
    {job.site && <p className="cs-order-address">{job.site}</p>}
    {job.region && <p className="cs-location">{job.region}</p>}
    <p className="cs-order-date">{job.day ? <><time dateTime={job.day}>{formatDay(job.day)}</time> · {job.date_basis}</> : 'Дата роботи не підтверджена'}</p>
    {isMention ? <p className="cs-notice">У джерелах указано різних підрядників. Це призначення потребує звірки; роботи й обсяги за ним не додано до підсумків.</p>
      : <div className="cs-order-highlights">
        {volume != null && <p>РПВ · обсяг замовлення <strong>{numbers.format(volume)} м³</strong></p>}
        {volume != null && basis === 'confirmed' && <p className="cs-volume-basis">Підтверджений фактичний обсяг</p>}
        {volume != null && basis === 'comment' && <p className="cs-volume-basis">Обсяг із заявки / коментаря</p>}
        {job.volume_review && <p className="cs-attention">Обсяг потребує звірки</p>}
        {job.upg_billable_m3 != null && <p>UPG до розрахунку <strong>{numbers.format(job.upg_billable_m3)} м³</strong></p>}
        {financialAccess && job.payment_state === 'unknown' && <p className="cs-attention">Оплата підряднику: потрібна звірка</p>}
        {financialAccess && job.payment_state === 'paid' && <p>Сплачено підряднику <strong><Currency value={job.native_paid_uah} /></strong></p>}
        {financialAccess && job.payment_state === 'pending' && <p className="cs-attention">До сплати <strong>{job.native_accrued_uah == null || job.native_debt_uah == null ? 'суму не вказано' : <Currency value={job.native_debt_uah} />}</strong></p>}
      </div>}
    <details className="cs-order-details"><summary>Деталі замовлення<ChevronDown size={17} aria-hidden="true" /></summary>
      <div className="cs-detail-body">
        {!isMention && <>
          {job.volume_note && (basis === 'comment' || job.volume_review) && <blockquote className="cs-volume-note"><span>Обсяг, розпізнаний у заявці / коментарі</span><p>{job.volume_note}</p></blockquote>}
          <h5>Послуги та кількості з джерел</h5>
          {job.quantity_unallocated && <p className="cs-notice">У замовленні кілька підрядників. Обсяги між ними ще не розподілені.</p>}
          {job.services.length ? <ul className="cs-service-list">{job.services.map((line, index) => <li key={`${index}-${line.service}`}>
            <span>{line.service}</span><strong>{line.qty == null ? 'Кількість не підтверджена' : <Quantity value={line.qty} unit={line.unit || ''} />}</strong>
            {line.evidence && <small>{line.evidence}</small>}
          </li>)}</ul> : <p className="cs-muted">Послуги не вказані.</p>}
          {financialAccess && <><h5>Розрахунки за замовленням</h5>
            {job.source === 'keycrm' ? <><dl className="cs-inline-finance"><div><dt>Закупівля з позицій CRM</dt><dd><Currency value={job.crm_procurement_uah} /></dd></div></dl>
              <p className="cs-muted">Виплату підряднику потрібно звірити. Оплата замовником не підтверджує розрахунок із підрядником.</p></>
              : <dl className="cs-inline-finance">
                <div><dt>Нараховано</dt><dd><Currency value={job.native_accrued_uah} /></dd></div>
                <div><dt>Сплачено</dt><dd><Currency value={job.native_paid_uah} /></dd></div>
                <div><dt>Борг</dt><dd><Currency value={job.native_debt_uah} /></dd></div>
              </dl>}
          </>}
        </>}
        <nav className="cs-order-links" aria-label={`Переходи для ${title}`}>
          {job.application_id && job.source === 'rpv' && <a className="cs-button" href={`?page=statistics&application=${encodeURIComponent(job.application_id)}`}>Відкрити заявку РПВ</a>}
          {job.site_id && <a className="cs-button" href={`?page=objects&site=${encodeURIComponent(job.site_id)}`}>Паспорт об’єкта</a>}
        </nav>
        {job.source === 'keycrm' && !isMention && <p className="cs-muted">Історичні дані KeyCRM · перегляд замовлення</p>}
      </div>
    </details>
  </article>;
}

function Profile({ group, financialAccess, back }: { group: ContractorGroup; financialAccess: boolean; back: () => void }) {
  return <section className="cs-profile" aria-label={`Картка підрядника ${group.contractor}`}>
    <button type="button" className="cs-button" onClick={back}><ChevronLeft size={17} aria-hidden="true" /> До всіх підрядників</button>
    <div className="cs-profile-heading"><div className="cs-profile-avatar"><UsersRound size={25} aria-hidden="true" /></div>
      <div><h3>{group.contractor}</h3>{group.phone ? <a className="cs-profile-phone" href={`tel:${group.phone}`}><Phone size={16} />{group.phone}</a> : <p className="cs-muted">Телефон не вказано</p>}</div>
    </div>
    <Tags values={[...group.sources.map(source => sourceNames[source]), ...group.tags]} />
    {(group.regions.length > 0 || group.networks.length > 0) && <div className="cs-profile-geography">
      {group.regions.length > 0 && <p><span>Регіони робіт</span>{group.regions.join(' · ')}</p>}
      {group.networks.length > 0 && <p><span>Мережі</span>{group.networks.join(' · ')}</p>}
    </div>}
    <div className="cs-order-counts"><p><strong>{numbers.format(group.keycrm_orders)}</strong> KeyCRM</p><p><strong>{numbers.format(group.native_orders)}</strong> РПВ Контроль</p>
      <p><strong>{numbers.format(group.completed_orders)}</strong> виконано / закрито</p>
      {(group.metrics.comment_assigned_orders ?? 0) > 0 && <p><strong>{numbers.format(group.metrics.comment_assigned_orders)}</strong> за телефоном у заявці</p>}</div>
    <VolumeMetrics metrics={group.metrics} />
    {group.metrics.upg_billable_m3 != null && <p className="cs-billable">UPG до розрахунку: <strong>{numbers.format(group.metrics.upg_billable_m3)} м³</strong>. Фактичний обсяг показано окремо.</p>}
    {financialAccess && <FinanceMetrics metrics={group.metrics} nativeOrders={group.native_orders} />}
    <p className="cs-last-work">Остання виконана робота: {group.last_work_day ? <time dateTime={group.last_work_day}>{formatDay(group.last_work_day)}</time> : 'ще немає'}</p>
    <DataNotes metrics={group.metrics} financialAccess={financialAccess} />
    {group.worker_id && <a className="cs-button cs-profile-link" href={`?page=contractors&record=${encodeURIComponent(group.worker_id)}`}>Профіль у РПВ Контроль</a>}
  </section>;
}

export default function ContractorWorkHistory() {
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<ContractorFilters>(emptyContractorFilters);
  const [view, setView] = useState<ContractorView>('groups');
  const [selected, setSelected] = useState<Pick<ContractorGroup, 'contractor_key' | 'contractor'> | null>(null);
  const [page, setPage] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [options, setOptions] = useState<ContractorStatistics['options']>({ networks: [], regions: [], services: [] });
  const requestKey = JSON.stringify([filters, view, page, selected?.contractor_key, attempt]);
  const [loaded, setLoaded] = useState<{ key: string; data: ContractorStatistics } | null>(null);
  const history = loaded?.key === requestKey ? loaded.data : null;
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [limitedKey, setLimitedKey] = useState('');
  const [dateError, setDateError] = useState('');
  const resultHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const query = search.trim();
    if (query === filters.query) return;
    const timer = window.setTimeout(() => {
      setFilters(current => ({ ...current, query }));
      setPage(0); setSelected(null); setView('groups');
    }, 450);
    return () => window.clearTimeout(timer);
  }, [search, filters.query]);

  useEffect(() => {
    if (filters.from && filters.to && filters.from > filters.to) {
      setDateError('Дата «Від» має бути раніше дати «До».');
      return;
    }
    setDateError('');
    setLoaded(null);
    setFailure(null);
    setLimitedKey('');
    const controller = new AbortController();
    async function load() {
      const response = await supabase.rpc('rpv_contractor_overview', {
        p_from: filters.from || null, p_to: filters.to || null, p_query: filters.query,
        p_page: page, p_view: view, p_contractor: selected?.contractor_key ?? null,
        p_network: filters.network || null, p_region: filters.region || null, p_service: filters.service || null,
      }).abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (response.error) {
        setFailure({ key: requestKey, message: response.error.code === '42501'
          ? 'У вашої ролі немає доступу до статистики підрядників.'
          : 'Не вдалося завантажити статистику підрядників.' });
      } else if (response.data?.limited) {
        setLimitedKey(requestKey);
      } else if (Array.isArray(response.data?.rows) && response.data.page_size > 0 && response.data.summary && Array.isArray(response.data.options?.networks) && Array.isArray(response.data.options?.regions) && Array.isArray(response.data.options?.services)) {
        const data = response.data as ContractorStatistics;
        setLoaded({ key: requestKey, data });
        setOptions(data.options);
      } else {
        setFailure({ key: requestKey, message: 'Сервер повернув неповні дані статистики.' });
      }
    }
    load().catch(() => {
      if (!controller.signal.aborted) setFailure({ key: requestKey, message: 'Не вдалося завантажити статистику підрядників.' });
    });
    return () => controller.abort();
  }, [filters, page, requestKey, view, selected]);

  function filter<K extends keyof ContractorFilters>(key: K, value: ContractorFilters[K]) {
    setFilters(current => ({ ...current, [key]: value }));
    setPage(0);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (search.trim() !== filters.query) {
      setFilters(current => ({ ...current, query: search.trim() }));
      setSelected(null); setView('groups');
    }
    setPage(0);
  }

  function showGroups() { setSelected(null); setView('groups'); setPage(0); }
  function selectGroup(group: ContractorGroup) {
    setSelected({ contractor_key: group.contractor_key, contractor: group.contractor });
    setView('orders'); setPage(0);
  }

  function changePage(next: number) {
    setPage(next);
    resultHeading.current?.focus({ preventScroll: true });
    resultHeading.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const period = filters.from && filters.to ? `${formatDay(filters.from)} – ${formatDay(filters.to)}`
    : filters.from ? `Від ${formatDay(filters.from)}` : filters.to ? `До ${formatDay(filters.to)}` : 'Усі періоди';
  const pages = history ? Math.ceil(history.total_rows / history.page_size) : 0;
  const error = failure?.key === requestKey ? failure.message : '';
  const hasFilters = search || Object.values(filters).some(Boolean);
  const selectedOptions = (values: string[], selectedValue: string) => selectedValue && !values.includes(selectedValue) ? [selectedValue, ...values] : values;

  return <section className="contractor-statistics" aria-labelledby="contractor-statistics-title">
    <header className="cs-heading"><div><h2 id="contractor-statistics-title">Підрядники</h2><p>Роботи, обсяги та розрахунки з KeyCRM і РПВ Контроль</p></div>
      <button type="button" className="cs-button" aria-label="Оновити статистику підрядників" onClick={() => setAttempt(value => value + 1)}><RefreshCw size={16} aria-hidden="true" /><span>Оновити</span></button>
    </header>
    <form className="cs-filters" onSubmit={submit}>
      <label className="cs-search"><span>Знайти підрядника</span><div><Search size={18} aria-hidden="true" />
        <input type="search" maxLength={80} value={search} placeholder="Ім’я, телефон, місто або тег" onChange={event => setSearch(event.target.value)} />
      </div></label>
      <button type="button" className="cs-button cs-mobile-refresh" aria-label="Оновити статистику підрядників" onClick={() => setAttempt(value => value + 1)}><RefreshCw size={17} aria-hidden="true" /></button>
      <details className="cs-advanced-filters">
        <summary>Фільтри{[filters.from, filters.to, filters.network, filters.region, filters.service].some(Boolean) && <span className="cs-filter-count">{[filters.from, filters.to, filters.network, filters.region, filters.service].filter(Boolean).length}</span>}<ChevronDown size={17} aria-hidden="true" /></summary>
        <div className="cs-filter-fields">
          <label><span>Від</span><input type="date" value={filters.from} max={filters.to || undefined} onChange={event => filter('from', event.target.value)} /></label>
          <label><span>До</span><input type="date" value={filters.to} min={filters.from || undefined} onChange={event => filter('to', event.target.value)} /></label>
          <label><span>Мережа</span><select value={filters.network} onChange={event => filter('network', event.target.value)}>
            <option value="">Усі мережі</option>{selectedOptions(options.networks, filters.network).map(network => <option key={network} value={network}>{network}</option>)}
          </select></label>
          <label><span>Регіон робіт</span><select value={filters.region} onChange={event => filter('region', event.target.value)}>
            <option value="">Усі регіони</option>{selectedOptions(options.regions, filters.region).map(region => <option key={region} value={region}>{region}</option>)}
          </select></label>
          <label><span>Послуга</span><select value={filters.service} onChange={event => filter('service', event.target.value)}>
            <option value="">Усі послуги</option>{selectedOptions(options.services, filters.service).map(service => <option key={service} value={service}>{serviceNames[service] || service}</option>)}
          </select></label>
          <div className="cs-filter-actions"><button type="submit" className="cs-button cs-primary">Показати</button>
            {hasFilters && <button type="button" className="cs-button" onClick={() => { setSearch(''); setFilters(emptyContractorFilters); setPage(0); }}>Скинути фільтри</button>}
          </div>
        </div>
      </details>
      {[filters.from, filters.to, filters.network, filters.region, filters.service].some(Boolean) && <p className="cs-applied-filters">{[period, filters.network, filters.region, filters.service && (serviceNames[filters.service] || filters.service)].filter(Boolean).join(' · ')}</p>}
    </form>
    <nav className="cs-views" aria-label="Вигляд статистики підрядників">
      {([['groups', 'Усі підрядники'], ['orders', 'Призначені замовлення'], ['mentions', 'Потребує звірки']] as const).map(([mode, label]) =>
        <button key={mode} type="button" className={`cs-button ${view === mode ? 'is-selected' : ''}`} aria-pressed={view === mode}
          onClick={() => { setView(mode); setPage(0); if (mode === 'groups') setSelected(null); }}><span className="cs-tab-wide">{label}</span><span className="cs-tab-short">{mode === 'groups' ? 'Підрядники' : mode === 'orders' ? 'Замовлення' : 'Звірка'}</span></button>)}
    </nav>
    {dateError ? <p className="cs-error" role="alert">{dateError}</p>
      : error ? <div className="cs-error" role="alert"><p>{error}</p><button className="cs-button" type="button" onClick={() => setAttempt(value => value + 1)}>Повторити</button></div>
        : limitedKey === requestKey ? <p className="cs-notice" role="status">Денний ліміт переглядів для вашої ролі вичерпано.</p>
          : !history ? <div className="cs-loading" role="status"><Loader2 size={20} className="animate-spin" aria-hidden="true" /> Завантажуємо статистику…</div>
            : <>
              {selected && history.profile && <Profile group={history.profile} financialAccess={history.financial_access} back={showGroups} />}
              {selected && !history.profile && <div className="cs-notice"><p>Підрядника не знайдено.</p><button type="button" className="cs-button" onClick={showGroups}>До всіх підрядників</button></div>}
              {!selected && view !== 'mentions' && <>
                <dl className="cs-summary">
                  <div><dt>Підрядники</dt><dd>{numbers.format(history.total_contractors)}</dd><small>у вибірці</small></div>
                  <div><dt>Замовлення</dt><dd>{numbers.format(history.total_orders)}</dd><small>{numbers.format(history.completed_orders)} виконано / закрито</small>{(history.summary.comment_assigned_orders ?? 0) > 0 && <small>За телефоном у заявці: {numbers.format(history.summary.comment_assigned_orders)}</small>}</div>
                  <div className="cs-summary-order-volume"><dt>РПВ · обсяг замовлень</dt><dd><Quantity value={orderVolume(history.summary)} unit="м³" /></dd><VolumeSources metrics={history.summary} /></div>
                  {history.financial_access ? <div><dt>Борг РПВ за вибіркою</dt><dd className={history.summary.native_debt_uah ? 'cs-debt' : ''}><Currency value={history.summary.native_debt_uah} /></dd><small>{history.summary.missing_amount_orders > 0 ? `Суми для звірки: ${numbers.format(history.summary.missing_amount_orders)}. ` : ''}Історичні оплати CRM потребують звірки</small></div>
                    : <div><dt>Прочищення</dt><dd><Quantity value={history.summary.cleaning_m} unit="пог. м" /></dd><small>підтверджені роботи</small></div>}
                </dl>
                <details className="cs-summary-details"><summary>Усі обсяги та розрахунки<ChevronDown size={17} aria-hidden="true" /></summary><div>
                  <VolumeMetrics metrics={history.summary} />
                  {history.summary.upg_billable_m3 != null && <p className="cs-billable">UPG до розрахунку: <strong>{numbers.format(history.summary.upg_billable_m3)} м³</strong></p>}
                  {history.financial_access && <FinanceMetrics metrics={history.summary} />}
                  <DataNotes metrics={history.summary} financialAccess={history.financial_access} />
                </div></details>
              </>}
              {view === 'mentions' && <p className="cs-notice">Тут залишилися суперечливі призначення: у джерелах указано різних підрядників. Однозначні телефони в коментарях уже враховано в історії замовлень.</p>}
              <div className="cs-results-heading"><h3 ref={resultHeading} tabIndex={-1}>
                {view === 'groups' ? `Усі підрядники · ${numbers.format(history.total_rows)}`
                  : view === 'mentions' ? `Потребує звірки · ${numbers.format(history.mention_links)}`
                    : `Історія замовлень · ${numbers.format(history.total_rows)}`}
              </h3>{pages > 1 && <span>Сторінка {page + 1} із {pages}</span>}</div>
              {history.rows.length ? view === 'groups'
                ? <ContractorRoster groups={history.rows as ContractorGroup[]} financialAccess={history.financial_access} open={selectGroup} />
                : <div className="cs-order-list">{(history.rows as ContractorOrder[]).map(job => <OrderCard key={`${job.order_key}|${job.contractor_key}`} job={job} financialAccess={history.financial_access} />)}</div>
                : <div className="cs-empty" role="status"><UsersRound size={28} aria-hidden="true" /><p>{view === 'groups' ? 'За цими умовами підрядників немає.' : view === 'mentions' ? 'Суперечливих призначень за цими умовами немає.' : 'За цими умовами підтверджених замовлень немає.'}</p>
                  {hasFilters && <p>Спробуйте інший період або скиньте фільтри.</p>}</div>}
              {pages > 1 && <nav className="cs-pagination" aria-label="Сторінки статистики підрядників">
                <button type="button" className="cs-button" disabled={page === 0} onClick={() => changePage(page - 1)}><ChevronLeft size={17} aria-hidden="true" />Назад</button>
                <span>{page + 1} / {pages}</span>
                <button type="button" className="cs-button" disabled={page + 1 >= pages} onClick={() => changePage(page + 1)}>Далі<ChevronRight size={17} aria-hidden="true" /></button>
              </nav>}
              <footer className="cs-footnotes">
                <p>Обсяг замовлень за виконаними роботами складається з підтвердженого факту та однозначних обсягів із заявок / коментарів, коли факту немає. Ці джерела показано окремо. «—» означає відсутність даних; суперечливі обсяги потребують звірки. Розрахунковий мінімум UPG показано окремо.</p>
                {history.financial_access && <p>Закупівля KeyCRM — сума відомих цін у позиціях замовлень. Виплати та борг РПВ — підтверджені записи за вибраними замовленнями; історичний борг KeyCRM до звірки не визначений.</p>}
                {!selected && !filters.query && history.unassigned_orders > 0 && <p>Без підтвердженого підрядника у вибірці: <strong>{numbers.format(history.unassigned_orders)}</strong> із {numbers.format(history.total_included_orders)} замовлень. Їх не додано до показників конкретних виконавців.</p>}
              </footer>
            </>}
  </section>;
}
