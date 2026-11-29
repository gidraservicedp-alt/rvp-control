// Development-only synthetic scenario. This entry is not part of the production build.
// Every contact, address, document and quantity below is invented; monetary values are null.
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { ArchivedOrder } from '../src/lib/archivedOrders';
import type { ContractorHistoryJob } from '../src/components/ContractorHistoryList';
import type { WorkspaceRoute } from '../src/workspace/navigation';

const parameters = new URLSearchParams(location.search);
const officeRole = parameters.get('role') || 'owner';
const scenario = parameters.get('scenario') || '';
const entry = parameters.get('entry') || 'directory';
const requestDelay = Math.min(2000, Math.max(0, Number(parameters.get('delay')) || 0));
const uuid = (kind: string, n: number) => `${kind}0000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const contacts = Array.from({ length: 10 }, (_, index) => ({
  card: index === 3 ? null : uuid('9', index + 1),
  worker: index === 0 || index === 3 ? uuid('7', index + 1) : null,
  phone: index === 3 ? null : `+38000000${String(index + 1).padStart(4, '0')}`,
  title: ['Тестовий підрядник Альфа', 'Тестовий контакт без історії',
    'Тестова команда з довгою назвою для перевірки картки на невеликому екрані',
    'Тестовий виконавець лише РПВ'][index] || `Тестовий резерв ${index + 1}`,
  tags: index === 0 ? ['Тестове', 'РПВ', 'Прочищення'] : ['Синтетичні дані'],
  cost: null,
  jobs: index === 0 ? 12 : index === 2 ? 1 : 0,
}));

const jobs: ContractorHistoryJob[] = Array.from({ length: 13 }, (_, index) => ({
  order_no: `TEST-${String(index + 1).padStart(3, '0')}`,
  day: index === 3 ? null : `2026-05-${String(22 - index).padStart(2, '0')}`,
  site: index === 6 ? null : index === 7
    ? 'Тестовий об’єкт на дуже довгій вулиці Прикладній, будинок 123, в’їзд із провулка Перевірочного біля умовного складського приміщення'
    : `Тестове · вул. Прикладна, ${index + 1}`,
  status: index === 3 ? 'НОВИЙ' : index === 4 ? 'К ОПЛАТЕ' : index === 5 ? 'НЕЗНАЙОМИЙ СТАТУС'
    : index % 3 === 0 ? 'АКТ ПІДПИСАНИЙ_' : 'ВЫПОЛНЕН',
  assigned: index !== 2,
}));

function archiveDetail(job: ContractorHistoryJob): ArchivedOrder {
  const completed = ['ВЫПОЛНЕН', 'АКТ ПІДПИСАНИЙ_'].includes(job.status || '');
  const fromNote = job.order_no === 'TEST-002';
  const needsReview = job.order_no === 'TEST-003';
  const qty = completed && !needsReview ? fromNote ? 7.5 : 4 : null;
  const financialAccess = officeRole !== 'dispatcher';
  return {
    order_no: job.order_no, status: job.status || '', completed,
    day: job.day, date_basis: completed ? fromNote ? 'дата звіту' : 'первинний акт' : 'створення заявки',
    created_day: '2026-05-01', network: 'ТЕСТ', azk_code: 'TEST-01', site_id: uuid('4', 1),
    site: job.site, region: 'Тестова область',
    rpv_confirmed_m3: fromNote ? null : qty, rpv_note_m3: fromNote ? qty : null,
    rpv_order_m3: qty, volume_basis: qty == null ? null : fromNote ? 'comment' : 'confirmed',
    volume_note: fromNote ? 'РПВ 7.5 м³' : null, volume_review: needsReview,
    financial_access: financialAccess,
    services: job.order_no === 'TEST-007' ? [] : [
      { service: 'РПВ', qty, unit: 'м³', evidence: fromNote ? 'коментар менеджера' : 'первинний акт' },
      ...(job.order_no === 'TEST-001' ? [{ service: 'Прочищення', qty: 12.5, unit: 'пог. м', evidence: 'позиція CRM' }] : []),
    ],
    contractors: [{ name: contacts[0].title, phone: contacts[0].phone, assigned: !needsReview,
      assignment_basis: needsReview ? 'conflict' : fromNote ? 'manager_comment' : 'order_item' },
      ...(needsReview ? [{ name: 'Тестова команда Бета', phone: contacts[2].phone, assigned: true, assignment_basis: 'order_item' }] : [])],
    sources: financialAccess ? [
      { label: 'Коментар менеджера', text: 'Синтетичний коментар для перевірки читабельності. Планове обслуговування тестового об’єкта.\nПісля завершення робіт додано тестовий опис.' },
      { label: 'Заявка', text: 'Синтетична картка. Довгий текст має переноситися всередині панелі та залишатися читабельним на телефоні.' },
    ] : [],
    files: job.order_no === 'TEST-001' ? ['Синтетичний_акт.pdf', 'Тестове_фото.jpg'] : [],
    finance: financialAccess ? { customer_total_uah: null, crm_procurement_uah: null, payment_state: 'unknown' } : null,
  };
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'Content-Type': 'application/json' },
});
const realFetch = window.fetch.bind(window);
let firstDetailError = scenario === 'error_once';
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
  const isSupabase = url.hostname.endsWith('.supabase.co') || url.pathname.startsWith('/rest/v1/') || url.pathname.startsWith('/functions/v1/');
  if (!isSupabase) return realFetch(input, init);
  if (requestDelay) await new Promise(resolve => window.setTimeout(resolve, requestDelay));
  let body: Record<string, unknown> = Object.fromEntries(url.searchParams);
  if (init?.body) body = { ...body, ...JSON.parse(String(init.body)) };
  else if (input instanceof Request && input.method !== 'GET') body = { ...body, ...await input.clone().json() };

  if (url.pathname.endsWith('/rpc/rpv_office_directory')) {
    const query = String(body.p_query || '').toLocaleLowerCase('uk-UA');
    if (query === 'помилка') return json({ code: 'TEST', message: 'Синтетична помилка довідника.' }, 500);
    if (query === 'ліміт') return json({ limited: true });
    const selected = contacts.filter(contact => [contact.title, contact.phone, ...contact.tags].join(' ').toLocaleLowerCase('uk-UA').includes(query));
    const page = Number(body.p_page) || 0;
    return json({ rows: selected.slice(page * 8, page * 8 + 8), total: selected.length });
  }
  if (url.pathname.endsWith('/rpv-portal') && body.action === 'office.supplier_archive') {
    if (body.card) {
      const page = Number(body.page) || 0;
      const selected = body.card === contacts[0].card ? jobs : body.card === contacts[2].card ? jobs.slice(1, 3) : [];
      return json({ rows: selected.slice(page * 8, page * 8 + 8), more: selected.length > page * 8 + 8 });
    }
    const query = String(body.query || '').toLocaleLowerCase('uk-UA');
    const selected = body.contractor ? contacts.filter(contact => contact.worker === body.contractor)
      : contacts.filter(contact => [contact.title, contact.phone].join(' ').toLocaleLowerCase('uk-UA').includes(query));
    return json({ cards: selected.filter(contact => contact.card).map(contact => ({ id: contact.card, card_title: contact.title })) });
  }
  if (url.pathname.endsWith('/rpc/rpv_archived_order')) {
    if (scenario === 'forbidden') return json({ code: '42501', message: 'Synthetic permission denied' }, 403);
    if (scenario === 'limited') return json({ limited: true });
    if (scenario === 'not_found') return json({ not_found: true });
    if (firstDetailError) {
      firstDetailError = false;
      return json({ code: 'TEST', message: 'Синтетична помилка. Повторіть відкриття картки.' }, 500);
    }
    const job = jobs.find(item => item.order_no === body.p_order_no);
    return json(job ? archiveDetail(job) : { not_found: true });
  }
  // The fixture never falls through to a live database, auth service or function.
  return json({ code: 'TEST_UNEXPECTED', message: `Unmocked synthetic request: ${url.pathname}` }, 500);
};

const [{ default: PhoneDirectory }, { default: SupplierArchive }, { default: ArchivedOrderWorkspace },
  { readRoute, routeSearch }, { supabase }, { AppProvider }] = await Promise.all([
  import('../src/pages/PhoneDirectory'), import('../src/pages/SupplierArchive'),
  import('../src/workspace/ArchivedOrderWorkspace'), import('../src/workspace/navigation'),
  import('../src/lib/supabase'), import('../src/context/AppContext'),
  import('../src/index.css'), import('../src/workspace/workspace.css'),
]);
supabase.auth.getSession = async () => ({ data: { session: null }, error: null });
if (!parameters.has('page')) {
  parameters.set('page', 'contractors');
  history.replaceState(null, '', `${location.pathname}?${parameters}`);
}

function Fixture() {
  const [route, setRoute] = useState<WorkspaceRoute>(() => readRoute(location.search));
  useEffect(() => {
    const changed = () => setRoute(readRoute(location.search));
    window.addEventListener('popstate', changed);
    return () => window.removeEventListener('popstate', changed);
  }, []);
  const navigate = (next: WorkspaceRoute, replace = false, state: { rpvArchiveReturn?: string } = {}) => {
    const search = new URLSearchParams(routeSearch(next));
    for (const key of ['role', 'scenario', 'entry', 'delay']) {
      const value = parameters.get(key);
      if (value) search.set(key, value);
    }
    const url = `${location.pathname}?${search}`;
    if (`${location.pathname}${location.search}` !== url) history[replace ? 'replaceState' : 'pushState'](state, '', url);
    setRoute(next);
  };
  const openArchive = (orderNo: string) => {
    const current = readRoute(location.search);
    navigate({ ...current, archiveOrder: orderNo }, false, {
      rpvArchiveReturn: `${location.pathname}${routeSearch({ ...current, archiveOrder: undefined })}`,
    });
  };
  const closeArchive = () => {
    const parent = { ...readRoute(location.search), archiveOrder: undefined };
    if (history.state?.rpvArchiveReturn === `${location.pathname}${routeSearch(parent)}`) history.back();
    else navigate(parent, true);
  };
  return <AppProvider>
    <style>{`
      .qa-shell{max-width:1100px;margin:auto;padding:24px 18px 60px}
      .qa-banner{font-size:12px;color:#8ba0ba;margin-bottom:18px;line-height:1.6}
      .qa-banner a{color:#92c5fb;margin-right:14px}.qa-route{display:block;overflow-wrap:anywhere;color:#7592b1}
      .qa-profile{position:fixed;inset:20px;z-index:100;background:#0b1b30;border:1px solid #28415d;border-radius:20px;padding:24px;overflow:auto}
      .qa-profile h2{margin:18px 0}.qa-profile .ws-button{margin-right:10px}
      @media(max-width:600px){.qa-shell{padding:16px 12px 40px}.qa-profile{inset:8px;padding:16px}}
    `}</style>
    <main className="qa-shell">
      <header className="qa-banner">Перевірка історії · лише синтетичні дані · роль: {officeRole}
        <nav><a href="?page=contractors">Довідник</a><a href="?page=contractors&entry=supplier">Архів постачальників</a>
          <a href="?page=contractors&role=dispatcher">Диспетчер</a></nav>
        <output className="qa-route" aria-label="Поточний маршрут">{routeSearch(route)}</output>
      </header>
      {entry === 'supplier' ? <SupplierArchive onOpenArchivedOrder={openArchive} />
        : <PhoneDirectory openWorker={record => navigate({ ...route, record })} onOpenArchivedOrder={openArchive} />}
    </main>
    {route.record && <section className="qa-profile" role="dialog" aria-label="Тестовий профіль РПВ">
      <button type="button" className="ws-button" onClick={() => navigate({ ...route, record: undefined }, true)}>Закрити тестовий профіль</button>
      <h2>Тестовий профіль виконавця РПВ</h2><p>{route.record}</p>
      <SupplierArchive contractor={route.record} onOpenArchivedOrder={openArchive} />
    </section>}
    {route.site && <section className="qa-profile" role="dialog" aria-label="Тестовий паспорт об’єкта">
      <h2>Тестовий паспорт об’єкта</h2><p>{route.site}</p>
      <button type="button" className="ws-button" onClick={() => navigate({ ...route, page: 'contractors', site: undefined }, true)}>До підрядників</button>
    </section>}
    {route.archiveOrder && <ArchivedOrderWorkspace orderNo={route.archiveOrder} onClose={closeArchive}
      onOpenSite={site => navigate({ page: 'objects', site })} />}
  </AppProvider>;
}

createRoot(document.getElementById('root')!).render(<Fixture />);
