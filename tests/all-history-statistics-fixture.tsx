// Synthetic browser scenario only; this entry is not included in production.
// Contacts and business sums are not used. All dates and quantities are invented.
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { StatisticsGroup, StatisticsReport, StatisticsSource, StatisticsVolumes } from '../src/lib/statisticsApi';
import type { WorkspaceRoute } from '../src/workspace/navigation';

type Deal = {
  source: 'keycrm' | 'rpv'; day: string | null; network: string; region: string;
  completed: boolean; cancelled: boolean; assigned: boolean; review: boolean;
  kind: 'rpv' | 'grease' | 'cleaning' | 'washing' | 'other';
  actual: number | null; note: number | null; quantity: number | null;
};
const parameters = new URLSearchParams(location.search);
const role = parameters.get('role') || 'owner';
const scenario = parameters.get('scenario') || '';
const makeDeal = (value: Partial<Deal>): Deal => ({
  source: 'keycrm', day: '2026-05-01', network: 'UPG', region: 'Київська область',
  completed: true, cancelled: false, assigned: true, review: false, kind: 'rpv',
  actual: null, note: null, quantity: null, ...value,
});
const monthDay = (year: number, index: number) => new Date(Date.UTC(year, index, 5)).toISOString().slice(0, 10);
const networkFields = (index: number) => index % 2
  ? { network: 'WOG', region: 'Полтавська область' }
  : { network: 'UPG', region: 'Київська область' };
const deals: Deal[] = [
  ...Array.from({ length: 1080 }, (_, index) => makeDeal({
    ...networkFields(index), day: monthDay(2021, Math.floor(index / 30)), kind: 'other', assigned: false,
  })),
  ...Array.from({ length: 24 }, (_, index) => {
    const kind: Deal['kind'] = index % 8 === 0 ? 'grease' : index % 8 === 1 ? 'cleaning' : index % 8 === 2 ? 'washing' : 'rpv';
    const review = kind === 'rpv' && index % 7 === 0;
    const fromNote = kind === 'rpv' && !review && index % 4 === 3;
    return makeDeal({ ...networkFields(index), day: monthDay(2024, index), kind,
      completed: index % 6 !== 0, assigned: index % 3 !== 0, review,
      actual: kind === 'rpv' && !review && !fromNote ? 4 + index % 3 : null,
      note: fromNote ? 7.5 : null,
      quantity: kind === 'grease' ? 3 : kind === 'cleaning' ? 12.5 : kind === 'washing' ? 2 : null,
    });
  }),
  ...Array.from({ length: 18 }, (_, index) => makeDeal({
    ...networkFields(index), source: 'rpv', day: monthDay(2025, index),
    completed: index % 5 !== 0, assigned: index % 4 !== 0,
    kind: index % 6 === 5 ? 'other' : 'rpv', actual: index % 6 === 5 ? null : 3.5 + index % 4,
  })),
  makeDeal({ day: null, actual: 2, assigned: false }),
  makeDeal({ source: 'rpv', ...networkFields(1), day: null, actual: 3.5, assigned: false }),
  makeDeal({ day: '2027-03-01', note: 4.25, assigned: false }),
  makeDeal({ day: '2026-04-01', actual: 999, cancelled: true }),
  makeDeal({ source: 'rpv', ...networkFields(1), day: '2026-04-01', actual: 999, cancelled: true }),
];

const knownSum = (values: (number | null)[], noOrders: boolean) => noOrders ? 0
  : values.some(value => value != null) ? values.reduce<number>((sum, value) => sum + (value ?? 0), 0) : null;
const actual = (deal: Deal) => deal.completed && deal.kind === 'rpv' ? deal.actual : null;
const note = (deal: Deal) => deal.completed && deal.kind === 'rpv' && deal.actual == null ? deal.note : null;
const orderVolume = (deal: Deal) => actual(deal) ?? note(deal);
const missingVolume = (deal: Deal) => deal.completed && ((deal.kind === 'rpv' && orderVolume(deal) == null)
  || (deal.source === 'rpv' && deal.kind === 'other'));
const volumes = (rows: Deal[]): StatisticsVolumes => ({
  rpv_confirmed_m3: knownSum(rows.map(actual), rows.length === 0),
  rpv_note_m3: knownSum(rows.map(note), rows.length === 0),
  rpv_order_m3: knownSum(rows.map(orderVolume), rows.length === 0),
});
const count = (rows: Deal[], predicate: (deal: Deal) => boolean) => rows.filter(predicate).length;
function groups(rows: Deal[], field: 'network' | 'region'): StatisticsGroup[] {
  return [...new Set(rows.map(deal => deal[field]))].sort().map(name => {
    const selected = rows.filter(deal => deal[field] === name);
    return { name, orders: selected.length, completed_orders: count(selected, deal => deal.completed),
      rpv_order_m3: volumes(selected).rpv_order_m3 };
  });
}
function report(body: Record<string, unknown>): StatisticsReport {
  const source = String(body.p_source || 'all') as StatisticsSource;
  const network = String(body.p_network || '');
  const from = String(body.p_from || ''), to = String(body.p_to || '');
  const sourceMatches = (deal: Deal) => (source === 'all' || deal.source === source) && (!network || deal.network === network);
  const dateMatches = (deal: Deal) => (!from || (deal.day != null && deal.day >= from)) && (!to || (deal.day != null && deal.day <= to));
  const context = scenario === 'empty' ? [] : deals.filter(deal => !deal.cancelled && sourceMatches(deal));
  const selected = context.filter(dateMatches);
  const dates = context.flatMap(deal => deal.day ? [deal.day] : []).sort();
  const bounds = { from: dates[0] || null, to: dates[dates.length - 1] || null };
  const months: string[] = [];
  const start = (from || bounds.from || '').slice(0, 7), end = (to || bounds.to || '').slice(0, 7);
  if (start && end && start <= end) {
    const cursor = new Date(`${start}-01T00:00:00Z`);
    while (cursor.toISOString().slice(0, 7) <= end && months.length < 1200) {
      months.push(cursor.toISOString().slice(0, 7));
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
  }
  const monthly = months.map(month => {
    const rows = selected.filter(deal => deal.day?.startsWith(month));
    return { month, orders: rows.length, completed_orders: count(rows, deal => deal.completed),
      keycrm_orders: count(rows, deal => deal.source === 'keycrm'), native_orders: count(rows, deal => deal.source === 'rpv'),
      missing_volume_orders: count(rows, missingVolume), ...volumes(rows) };
  });
  const completed = selected.filter(deal => deal.completed);
  const quantity = (kind: Deal['kind']) => knownSum(completed.filter(deal => deal.kind === kind).map(deal => deal.quantity), selected.length === 0);
  const statuses = ['Виконано', 'У роботі'].map(status => ({ status,
    count: count(selected, deal => (status === 'Виконано') === deal.completed) })).filter(row => row.count > 0);
  const financialAccess = role !== 'dispatcher';
  return {
    financial_access: financialAccess,
    summary: { orders: selected.length, completed_orders: completed.length,
      keycrm_orders: count(selected, deal => deal.source === 'keycrm'), native_orders: count(selected, deal => deal.source === 'rpv'),
      excluded_cancelled_orders: scenario === 'empty' ? 0 : count(deals, deal => deal.cancelled && sourceMatches(deal) && dateMatches(deal)),
      undated_orders: count(context, deal => deal.day == null), unassigned_orders: count(selected, deal => !deal.assigned),
      volume_review_orders: count(completed, deal => deal.review), missing_volume_orders: count(selected, missingVolume),
      rpv_orders: count(selected, deal => deal.kind === 'rpv'), completed_rpv_orders: count(completed, deal => deal.kind === 'rpv'),
      ...volumes(selected), grease_m3: quantity('grease'), cleaning_m: quantity('cleaning'), washing_services: quantity('washing') },
    monthly, statuses, networks: groups(selected, 'network'), regions: groups(selected, 'region'), bounds,
    source_counts: { keycrm: count(context, deal => deal.source === 'keycrm'), rpv: count(context, deal => deal.source === 'rpv') },
    options: { networks: ['UPG', 'WOG'] },
    finance: financialAccess ? { accrued_uah: null, paid_uah: null, debt_uah: null,
      missing_amount_orders: count(completed, deal => deal.source === 'rpv'),
      crm_amount_uah: null, crm_amount_orders: 0, crm_procurement_uah: null, crm_procurement_orders: 0,
      monthly: monthly.map(month => ({ month: month.month, accrued_uah: null, paid_uah: null, debt_uah: null })) } : null,
  };
}

const emptyContractorMetrics = {
  rpv_m3: null, rpv_order_m3: null, rpv_note_m3: null, comment_assigned_orders: 0, volume_review_orders: 0,
  grease_m3: null, cleaning_m: null, washing_services: null, upg_billable_m3: null, crm_procurement_uah: null,
  native_accrued_uah: null, native_paid_uah: null, native_debt_uah: null, missing_quantity_orders: 0,
  unallocated_orders: 0, unknown_payment_orders: 0, missing_amount_orders: 0,
};
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const realFetch = window.fetch.bind(window);
let firstError = scenario === 'error_once';
let statisticsRequests = 0;
let contractorRequests = 0;
let lastRequest = '—';
function recordRequest() { window.dispatchEvent(new Event('statistics-fixture-request')); }
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
  const isSupabase = url.hostname.endsWith('.supabase.co') || url.pathname.startsWith('/rest/v1/') || url.pathname.startsWith('/functions/v1/');
  if (!isSupabase) return realFetch(input, init);
  const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
  if (url.pathname.endsWith('/rpc/rpv_statistics')) {
    statisticsRequests++;
    lastRequest = `${body.p_source || 'all'} · ${body.p_network || 'усі мережі'} · ${body.p_from || 'початок'} — ${body.p_to || 'кінець'}`;
    recordRequest();
    const delay = scenario === 'race' ? body.p_network === 'WOG' ? 1800 : 80 : Math.min(2000, Number(parameters.get('delay')) || 0);
    // Deliberately allow late responses in the race scenario: the component must reject stale state.
    if (delay) await new Promise(resolve => window.setTimeout(resolve, delay));
    if (scenario === 'limited') return json({ limited: true });
    if (scenario === 'forbidden') return json({ code: '42501', message: 'Synthetic permission denied' }, 403);
    if (firstError) { firstError = false; return json({ code: 'TEST', message: 'Синтетична помилка. Спробуйте ще раз.' }, 500); }
    return json(report(body));
  }
  if (url.pathname.endsWith('/rpc/rpv_contractor_overview')) {
    contractorRequests++; recordRequest();
    return json({ total_contractors: 0, total_orders: 0, total_assignments: 0, completed_orders: 0,
      mention_links: 0, mentioned_orders: 0, total_included_orders: 0, unassigned_orders: 0,
      total_rows: 0, page_size: 15, financial_access: role !== 'dispatcher',
      options: { networks: ['UPG', 'WOG'], regions: [], services: [] },
      summary: emptyContractorMetrics, profile: null, rows: [] });
  }
  return json({ code: 'TEST_UNEXPECTED', message: `Unmocked synthetic request: ${url.pathname}` }, 500);
};

const [{ default: Statistics }, { AppProvider }, { readRoute, routeSearch }, { supabase }] = await Promise.all([
  import('../src/pages/Statistics'), import('../src/context/AppContext'), import('../src/workspace/navigation'),
  import('../src/lib/supabase'), import('../src/index.css'), import('../src/workspace/workspace.css'),
]);
supabase.auth.getSession = async () => ({ data: { session: null }, error: null });
if (!parameters.has('page')) parameters.set('page', 'statistics');
if (!parameters.has('stats')) parameters.set('stats', 'rpv');
history.replaceState(null, '', `${location.pathname}?${parameters}`);

function Fixture() {
  const [route, setRoute] = useState<WorkspaceRoute>(() => readRoute(location.search));
  const [requests, setRequests] = useState({ statistics: statisticsRequests, contractors: contractorRequests, last: lastRequest });
  useEffect(() => {
    const changed = () => setRoute(readRoute(location.search));
    const requested = () => setRequests({ statistics: statisticsRequests, contractors: contractorRequests, last: lastRequest });
    window.addEventListener('popstate', changed);
    window.addEventListener('statistics-fixture-request', requested);
    requested();
    return () => { window.removeEventListener('popstate', changed); window.removeEventListener('statistics-fixture-request', requested); };
  }, []);
  const selectTab = (stats: 'contractors' | 'rpv') => {
    const next = { ...route, stats };
    const search = new URLSearchParams(routeSearch(next));
    for (const key of ['role', 'scenario', 'delay']) if (parameters.get(key)) search.set(key, parameters.get(key)!);
    history.pushState(null, '', `${location.pathname}?${search}`);
    setRoute(next);
  };
  return <AppProvider>
    <style>{`.qa-statistics{max-width:1440px;margin:auto;padding:18px}.qa-statistics-banner{font-size:12px;line-height:1.6;color:#8ba0ba;margin-bottom:18px;overflow-wrap:anywhere}.qa-statistics-banner output{display:block}.qa-statistics-banner a{color:#93c5fd;margin-right:14px}@media(max-width:600px){.qa-statistics{padding:12px}}`}</style>
    <main className="qa-statistics">
      <header className="qa-statistics-banner">Синтетична перевірка · 1125 включених замовлень · роль: {role}
        <nav><a href="?page=statistics&stats=rpv">Уся історія</a><a href="?page=statistics&stats=contractors">Неактивний графік</a><a href="?page=statistics&stats=rpv&role=dispatcher">Диспетчер</a></nav>
        <output aria-label="Запити синтетичного сценарію">Графіки: {requests.statistics} · Підрядники: {requests.contractors} · Останній запит: {requests.last}</output>
      </header>
      <Statistics activeTab={route.stats || 'contractors'} onTabChange={selectTab} />
    </main>
  </AppProvider>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
