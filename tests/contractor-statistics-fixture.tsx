// Synthetic UI scenarios only. Vite does not include this entry in production.
import React from 'react';
import { createRoot } from 'react-dom/client';
import type { ContractorGroup, ContractorMetrics, ContractorOrder } from '../src/lib/contractorStatistics';

const blank: ContractorMetrics = {
  rpv_m3: null, rpv_order_m3: null, rpv_note_m3: null, comment_assigned_orders: 0,
  volume_review_orders: 0, grease_m3: null, cleaning_m: null, washing_services: null,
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
  sources: i === 0 ? ['keycrm', 'rpv'] : ['keycrm'], orders: 0,
  completed_orders: 0, native_orders: 0, keycrm_orders: 0, last_work_day: null, metrics: { ...blank },
}));
const jobs: ContractorOrder[] = [
  { order_key: 'keycrm:test-001', source: 'keycrm', order_no: 'TEST-001', application_id: null,
    site_id: '40000000-0000-0000-0000-000000000001', contractor_key: contacts[0].contractor_key,
    contractor: contacts[0].contractor, evidence: 'assigned', assignment_basis: 'order_item',
    day: '2026-11-20', date_basis: 'первинний акт', status: 'ВЫПОЛНЕН', completed: true,
    network: 'UPG', region: 'Київська область', site: 'м. Тестове, вул. Прикладна, 7', azk_code: '0007',
    services: [{ service: 'РПВ', qty: 7, unit: 'м³', evidence: 'первинний акт' }],
    rpv_confirmed_m3: 7, rpv_order_m3: 7, rpv_note_m3: null, volume_basis: 'confirmed', volume_note: null,
    volume_review: false, upg_billable_m3: 10, crm_procurement_uah: 2660,
    native_accrued_uah: null, native_paid_uah: null, native_debt_uah: null,
    payment_state: 'unknown', quantity_unallocated: false },
  { order_key: 'rpv:test-002', source: 'rpv', order_no: 'G-TEST-002',
    application_id: '30000000-0000-0000-0000-000000000002', site_id: null,
    contractor_key: contacts[0].contractor_key, contractor: contacts[0].contractor, evidence: 'assigned', assignment_basis: 'native',
    day: '2026-11-28', date_basis: 'прийняття роботи', status: 'completed', completed: true,
    network: 'WOG', region: 'Київська область', site: 'м. Тестове, вул. Прикладна, 11', azk_code: '0011',
    services: [{ service: 'РПВ', qty: 5.5, unit: 'м³', evidence: 'прийнята робота' }],
    rpv_confirmed_m3: 5.5, rpv_order_m3: 5.5, rpv_note_m3: null, volume_basis: 'confirmed', volume_note: null,
    volume_review: false, upg_billable_m3: null, crm_procurement_uah: null,
    native_accrued_uah: 2200, native_paid_uah: 0, native_debt_uah: 2200,
    payment_state: 'pending', quantity_unallocated: false },
  { order_key: 'keycrm:test-003', source: 'keycrm', order_no: 'TEST-003', application_id: null, site_id: null,
    contractor_key: contacts[1].contractor_key, contractor: contacts[1].contractor, evidence: 'assigned', assignment_basis: 'order_item',
    day: '2026-11-15', date_basis: 'дата звіту', status: 'АКТ ПІДПИСАНИЙ_', completed: true,
    network: 'WOG', region: 'Дніпропетровська область', site: 'м. Тестове, вул. Умовна, 25', azk_code: '0025',
    services: [{ service: 'Прочищення', qty: 25.5, unit: 'пог. м', evidence: 'позиція CRM' },
      { service: 'Гідродинамічне розмивання', qty: 1, unit: 'послуга', evidence: 'позиція CRM' },
      { service: 'Жир · відкачування й очищення', qty: null, unit: 'м³', evidence: 'кількість не підтверджено' }],
    rpv_confirmed_m3: null, rpv_order_m3: null, rpv_note_m3: null, volume_basis: null, volume_note: null,
    volume_review: false, upg_billable_m3: null, crm_procurement_uah: 3200,
    native_accrued_uah: null, native_paid_uah: null, native_debt_uah: null,
    payment_state: 'unknown', quantity_unallocated: false },
  { order_key: 'keycrm:test-note', source: 'keycrm', order_no: 'TEST-NOTE', application_id: null, site_id: null,
    contractor_key: contacts[0].contractor_key, contractor: contacts[0].contractor, evidence: 'assigned', assignment_basis: 'manager_comment',
    day: '2026-11-21', date_basis: 'дата звіту', status: 'ВЫПОЛНЕН', completed: true,
    network: 'UPG', region: 'Київська область', site: 'м. Тестове, вул. Прикладна, 19', azk_code: '0019',
    services: [{ service: 'РПВ', qty: 12.5, unit: 'м³', evidence: 'коментар менеджера · обсяг замовлення' }],
    rpv_confirmed_m3: null, rpv_order_m3: 12.5, rpv_note_m3: 12.5, volume_basis: 'comment',
    volume_note: 'Потрібно відкачати 12,5 куба. Підрядник: [телефон приховано].',
    volume_review: false, upg_billable_m3: null, crm_procurement_uah: null,
    native_accrued_uah: null, native_paid_uah: null, native_debt_uah: null,
    payment_state: 'unknown', quantity_unallocated: false },
  { order_key: 'keycrm:test-volume-review', source: 'keycrm', order_no: 'TEST-VOLUME-REVIEW', application_id: null, site_id: null,
    contractor_key: contacts[1].contractor_key, contractor: contacts[1].contractor, evidence: 'assigned', assignment_basis: 'client_card',
    day: '2026-11-22', date_basis: 'дата звіту', status: 'ВЫПОЛНЕН', completed: true,
    network: 'WOG', region: 'Дніпропетровська область', site: 'м. Тестове, вул. Умовна, 31', azk_code: '0031',
    services: [{ service: 'РПВ', qty: null, unit: 'м³', evidence: 'кількість у записі неоднозначна' }],
    rpv_confirmed_m3: null, rpv_order_m3: null, rpv_note_m3: null, volume_basis: null,
    volume_note: 'Відкачати 10 або 15 кубів; точний обсяг уточнити.', volume_review: true,
    upg_billable_m3: null, crm_procurement_uah: null,
    native_accrued_uah: null, native_paid_uah: null, native_debt_uah: null,
    payment_state: 'unknown', quantity_unallocated: false },
];
const review: ContractorOrder[] = [{ ...jobs[0], order_key: 'keycrm:assignment-review', order_no: 'TEST-ASSIGNMENT-REVIEW',
  evidence: 'comment', assignment_basis: 'conflict', completed: false, services: [],
  rpv_confirmed_m3: null, rpv_order_m3: null, rpv_note_m3: null, volume_basis: null, volume_note: null,
  volume_review: false, upg_billable_m3: null, crm_procurement_uah: null, payment_state: 'unknown' }];
const options = { networks: ['UPG', 'WOG'], regions: ['Київська область', 'Дніпропетровська область'],
  services: ['rpv', 'grease', 'cleaning', 'washing', 'other'] };
const serviceLabels: Record<string, string> = { rpv: 'РПВ', grease: 'Жир', cleaning: 'Прочищення', washing: 'Гідродинамічне' };
const parameters = new URLSearchParams(location.search);
const financialAccess = parameters.get('role') !== 'dispatcher';
const oldResponse = parameters.get('legacy') === '1';
const sum = (values: (number | null)[]) => values.some(value => value != null)
  ? values.reduce<number>((total, value) => total + (value ?? 0), 0) : null;
function metrics(rows: ContractorOrder[]): ContractorMetrics {
  const completed = rows.filter(row => row.completed);
  const serviceQty = (name: string, unit: string) => sum(completed.flatMap(row => row.services)
    .filter(service => service.service.includes(name) && service.unit === unit).map(service => service.qty));
  return { ...blank,
    rpv_m3: sum(completed.map(row => row.rpv_confirmed_m3)), rpv_order_m3: sum(completed.map(row => row.rpv_order_m3)),
    rpv_note_m3: sum(completed.map(row => row.rpv_note_m3)),
    comment_assigned_orders: rows.filter(row => ['manager_comment', 'client_card'].includes(row.assignment_basis)).length,
    volume_review_orders: completed.filter(row => row.volume_review).length,
    grease_m3: serviceQty('Жир', 'м³'), cleaning_m: serviceQty('Прочищення', 'пог. м'), washing_services: serviceQty('розмивання', 'послуга'),
    upg_billable_m3: sum(completed.map(row => row.upg_billable_m3)),
    crm_procurement_uah: financialAccess ? sum(rows.map(row => row.crm_procurement_uah)) : null,
    native_accrued_uah: financialAccess ? sum(rows.map(row => row.native_accrued_uah)) : null,
    native_paid_uah: financialAccess ? sum(rows.map(row => row.native_paid_uah)) : null,
    native_debt_uah: financialAccess ? sum(rows.map(row => row.native_debt_uah)) : null,
    unknown_payment_orders: financialAccess ? completed.filter(row => row.payment_state === 'unknown').length : 0,
    missing_amount_orders: financialAccess ? completed.filter(row => row.source === 'keycrm' ? row.crm_procurement_uah == null : row.native_accrued_uah == null).length : 0,
    missing_quantity_orders: completed.filter(row => row.volume_review || row.services.some(service => service.qty == null)).length,
    unallocated_orders: completed.filter(row => row.quantity_unallocated).length,
  };
}
function profile(contact: ContractorGroup, rows: ContractorOrder[]): ContractorGroup {
  const selected = rows.filter(row => row.contractor_key === contact.contractor_key);
  const completed = selected.filter(row => row.completed);
  return { ...contact, orders: selected.length, completed_orders: completed.length,
    native_orders: selected.filter(row => row.source === 'rpv').length,
    keycrm_orders: selected.filter(row => row.source === 'keycrm').length,
    last_work_day: completed.map(row => row.day).filter((day): day is string => day != null).sort().at(-1) || null,
    metrics: metrics(selected) };
}
const nativeFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!url.includes('supabase.co')) return nativeFetch(input, init);
  if (!url.includes('/rpc/rpv_contractor_overview')) return new Response('[]', { headers: { 'content-type': 'application/json' } });
  const q = JSON.parse(String(init?.body || '{}'));
  if (q.p_query === 'помилка') return new Response(JSON.stringify({ code: 'TEST', message: 'Synthetic error' }), { status: 500, headers: { 'content-type': 'application/json' } });
  const found = contacts.filter(contact => (!q.p_contractor || contact.contractor_key === q.p_contractor) &&
    (!q.p_query || [contact.contractor, contact.phone, ...contact.tags].join(' ').toLowerCase().includes(q.p_query.toLowerCase())));
  const matches = (job: ContractorOrder) => found.some(contact => contact.contractor_key === job.contractor_key) &&
    (!q.p_from || job.day! >= q.p_from) && (!q.p_to || job.day! <= q.p_to) &&
    (!q.p_network || job.network === q.p_network) && (!q.p_region || job.region === q.p_region) &&
    (!q.p_service || job.services.some(service => service.service.includes(serviceLabels[q.p_service] || 'Інше')));
  const selectedJobs = jobs.filter(matches);
  const selectedReview = review.filter(matches);
  const list = q.p_view === 'mentions' ? selectedReview : selectedJobs;
  const filteredContacts = found.filter(contact => !(q.p_from || q.p_to || q.p_network || q.p_region || q.p_service) ||
    selectedJobs.some(job => job.contractor_key === contact.contractor_key)).map(contact => profile(contact, selectedJobs));
  const visibleOrders = list.map(job => financialAccess ? job : { ...job,
    crm_procurement_uah: null, native_accrued_uah: null, native_paid_uah: null, native_debt_uah: null, payment_state: 'restricted' });
  const rows = q.p_view === 'groups' ? filteredContacts : visibleOrders;
  const chosenContact = q.p_contractor ? contacts.find(contact => contact.contractor_key === q.p_contractor) : null;
  const response = { total_contractors: filteredContacts.length, total_orders: selectedJobs.length,
    total_assignments: selectedJobs.length, completed_orders: selectedJobs.filter(job => job.completed).length,
    mention_links: selectedReview.length, mentioned_orders: selectedReview.length, total_included_orders: 8, unassigned_orders: 3,
    total_rows: rows.length, page_size: 15, financial_access: financialAccess, options,
    summary: metrics(selectedJobs), profile: chosenContact ? profile(chosenContact, selectedJobs) : null,
    rows: rows.slice((q.p_page || 0) * 15, (q.p_page || 0) * 15 + 15) };
  const legacyKeys = new Set(['rpv_order_m3', 'rpv_note_m3', 'comment_assigned_orders', 'volume_review_orders',
    'assignment_basis', 'volume_basis', 'volume_note', 'volume_review']);
  return new Response(JSON.stringify(response, oldResponse ? (key, value) => legacyKeys.has(key) ? undefined : value : undefined),
    { headers: { 'content-type': 'application/json' } });
};
const [{ default: Statistics }, { AppProvider }] = await Promise.all([
  import('../src/pages/Statistics'), import('../src/context/AppContext'), import('../src/index.css'),
]);
createRoot(document.getElementById('root')!).render(<AppProvider><Statistics /></AppProvider>);
