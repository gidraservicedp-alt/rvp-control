// Synthetic UI scenarios only. Vite does not include this entry in production.
import React from 'react';
import { createRoot } from 'react-dom/client';
import type { ContractorGroup, ContractorMetrics, ContractorOrder } from '../src/lib/contractorStatistics';

const blank: ContractorMetrics = {
  rpv_m3: null, grease_m3: null, cleaning_m: null, washing_services: null,
  upg_billable_m3: null, crm_procurement_uah: null, native_accrued_uah: null,
  native_paid_uah: null, native_debt_uah: null, missing_quantity_orders: 0,
  unallocated_orders: 0, unknown_payment_orders: 0, missing_amount_orders: 0,
};
const contacts: ContractorGroup[] = Array.from({ length: 17 }, (_, i) => ({
  contractor_key: `90000000-0000-0000-0000-${String(i + 1).padStart(12, '0')}`,
  contractor: i === 0 ? 'Тестовий підрядник · Київська область' : i === 1 ? 'Тестова команда прочищення' : `Резервний контакт ${i + 1}`,
  card_id: `90000000-0000-0000-0000-${String(i + 1).padStart(12, '0')}`,
  worker_id: i === 0 ? '70000000-0000-0000-0000-000000000001' : null,
  phone: `+38000000${String(i + 1).padStart(4, '0')}`,
  tags: i === 0 ? ['Глеваха', 'Боярка', 'Відкачування'] : i === 1 ? ['Дніпро', 'Гідродинаміка'] : ['Резерв'],
  networks: i === 0 ? ['UPG', 'WOG'] : i === 1 ? ['WOG'] : [],
  regions: i === 0 ? ['Київська область'] : i === 1 ? ['Дніпропетровська область'] : [],
  sources: i === 0 ? ['keycrm', 'rpv'] : ['keycrm'], orders: i === 0 ? 2 : i === 1 ? 1 : 0,
  completed_orders: i < 2 ? i === 0 ? 2 : 1 : 0, native_orders: i === 0 ? 1 : 0,
  keycrm_orders: i < 2 ? 1 : 0, last_work_day: i === 0 ? '2026-11-28' : i === 1 ? '2026-11-15' : null,
  metrics: i === 0 ? { ...blank, rpv_m3: 12.5, upg_billable_m3: 10, crm_procurement_uah: 2660,
    native_accrued_uah: 2200, native_paid_uah: 0, native_debt_uah: 2200, unknown_payment_orders: 1 }
    : i === 1 ? { ...blank, cleaning_m: 25.5, washing_services: 1, crm_procurement_uah: 3200,
      missing_quantity_orders: 1, unknown_payment_orders: 1 } : { ...blank },
}));
const jobs: ContractorOrder[] = [
  { order_key: 'keycrm:test-001', source: 'keycrm', order_no: 'TEST-001', application_id: null,
    site_id: '40000000-0000-0000-0000-000000000001', contractor_key: contacts[0].contractor_key,
    contractor: contacts[0].contractor, evidence: 'assigned', day: '2026-11-20', date_basis: 'первинний акт',
    status: 'ВЫПОЛНЕН', completed: true, network: 'UPG', region: 'Київська область',
    site: 'м. Тестове, вул. Прикладна, 7', azk_code: '0007',
    services: [{ service: 'РПВ', qty: 7, unit: 'м³', evidence: 'первинний акт' }],
    rpv_confirmed_m3: 7, upg_billable_m3: 10, crm_procurement_uah: 2660,
    native_accrued_uah: null, native_paid_uah: null, native_debt_uah: null,
    payment_state: 'unknown', quantity_unallocated: false },
  { order_key: 'rpv:test-002', source: 'rpv', order_no: 'G-TEST-002',
    application_id: '30000000-0000-0000-0000-000000000002', site_id: null,
    contractor_key: contacts[0].contractor_key, contractor: contacts[0].contractor, evidence: 'assigned',
    day: '2026-11-28', date_basis: 'прийняття роботи', status: 'completed', completed: true,
    network: 'WOG', region: 'Київська область', site: 'м. Тестове, вул. Прикладна, 11', azk_code: '0011',
    services: [{ service: 'РПВ', qty: 5.5, unit: 'м³', evidence: 'прийнята робота' }],
    rpv_confirmed_m3: 5.5, upg_billable_m3: null, crm_procurement_uah: null,
    native_accrued_uah: 2200, native_paid_uah: 0, native_debt_uah: 2200,
    payment_state: 'pending', quantity_unallocated: false },
  { order_key: 'keycrm:test-003', source: 'keycrm', order_no: 'TEST-003', application_id: null, site_id: null,
    contractor_key: contacts[1].contractor_key, contractor: contacts[1].contractor, evidence: 'assigned',
    day: '2026-11-15', date_basis: 'дата звіту', status: 'АКТ ПІДПИСАНИЙ_', completed: true,
    network: 'WOG', region: 'Дніпропетровська область', site: 'м. Тестове, вул. Умовна, 25', azk_code: '0025',
    services: [{ service: 'Прочищення', qty: 25.5, unit: 'пог. м', evidence: 'позиція CRM' },
      { service: 'Гідродинамічне розмивання', qty: 1, unit: 'послуга', evidence: 'позиція CRM' },
      { service: 'Жир · відкачування й очищення', qty: null, unit: 'м³', evidence: 'кількість не підтверджено' }],
    rpv_confirmed_m3: null, upg_billable_m3: null, crm_procurement_uah: 3200,
    native_accrued_uah: null, native_paid_uah: null, native_debt_uah: null,
    payment_state: 'unknown', quantity_unallocated: false },
];
const mentions: ContractorOrder[] = [{ ...jobs[0], order_key: 'keycrm:mention-test', order_no: 'TEST-MENTION',
  evidence: 'comment', completed: false, services: [], rpv_confirmed_m3: null, upg_billable_m3: null,
  crm_procurement_uah: null, payment_state: 'unknown' }];
const options = { networks: ['UPG', 'WOG'], regions: ['Київська область', 'Дніпропетровська область'],
  services: ['rpv', 'grease', 'cleaning', 'washing', 'other'] };
const financialAccess = new URLSearchParams(location.search).get('role') !== 'dispatcher';
const nativeFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!url.includes('supabase.co')) return nativeFetch(input, init);
  if (!url.includes('/rpc/rpv_contractor_overview')) return new Response('[]', { headers: { 'content-type': 'application/json' } });
  const q = JSON.parse(String(init?.body || '{}'));
  if (q.p_query === 'помилка') return new Response(JSON.stringify({ code: 'TEST', message: 'Synthetic error' }), { status: 500, headers: { 'content-type': 'application/json' } });
  const found = contacts.filter(c => (!q.p_contractor || c.contractor_key === q.p_contractor) &&
    (!q.p_query || [c.contractor, c.phone, ...c.tags].join(' ').toLowerCase().includes(q.p_query.toLowerCase())));
  const list = (q.p_view === 'mentions' ? mentions : jobs).filter(j => found.some(c => c.contractor_key === j.contractor_key) &&
    (!q.p_from || j.day! >= q.p_from) && (!q.p_to || j.day! <= q.p_to) &&
    (!q.p_network || j.network === q.p_network) && (!q.p_region || j.region === q.p_region) &&
    (!q.p_service || j.services.some(s => ({ rpv: 'РПВ', grease: 'Жир', cleaning: 'Прочищення', washing: 'Гідродинамічне' }[q.p_service as string] || 'Інше') && s.service.includes(({ rpv: 'РПВ', grease: 'Жир', cleaning: 'Прочищення', washing: 'Гідродинамічне' } as Record<string, string>)[q.p_service] || 'Інше'))));
  const filteredContacts = found.filter(c => !(q.p_from || q.p_to || q.p_network || q.p_region || q.p_service) || list.some(j => j.contractor_key === c.contractor_key));
  const rows = q.p_view === 'groups' ? filteredContacts : list;
  const summary = { ...blank, rpv_m3: 12.5, cleaning_m: 25.5, washing_services: 1, upg_billable_m3: 10,
    crm_procurement_uah: 5860, native_accrued_uah: 2200, native_paid_uah: 0, native_debt_uah: 2200,
    missing_quantity_orders: 1, unknown_payment_orders: 2 };
  const response = { total_contractors: filteredContacts.length, total_orders: list.length,
    total_assignments: list.length, completed_orders: list.filter(j => j.completed).length,
    mention_links: mentions.length, mentioned_orders: 1, total_included_orders: 6, unassigned_orders: 3,
    total_rows: rows.length, page_size: 15, financial_access: financialAccess, options,
    summary, profile: q.p_contractor ? contacts.find(c => c.contractor_key === q.p_contractor) : null,
    rows: rows.slice((q.p_page || 0) * 15, (q.p_page || 0) * 15 + 15) };
  return new Response(JSON.stringify(response), { headers: { 'content-type': 'application/json' } });
};
const [{ default: Statistics }, { AppProvider }] = await Promise.all([
  import('../src/pages/Statistics'), import('../src/context/AppContext'), import('../src/index.css'),
]);
createRoot(document.getElementById('root')!).render(<AppProvider><Statistics /></AppProvider>);
