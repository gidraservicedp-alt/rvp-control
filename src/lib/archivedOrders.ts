export type ArchiveStatus = { label: string; tone: 'completed' | 'cancelled' | 'pending' | 'neutral' };

const statuses: Record<string, ArchiveStatus> = {
  'ВЫПОЛНЕН': { label: 'Виконано', tone: 'completed' },
  'ЗАМОВЛЕННЯ ВИКОНАНЕ': { label: 'Виконано', tone: 'completed' },
  'ВИКОНАНА': { label: 'Виконано', tone: 'completed' },
  'COMPLETED': { label: 'Виконано', tone: 'completed' },
  'АКТ ПІДПИСАНИЙ_': { label: 'Акт підписано', tone: 'completed' },
  'АКТ ПІДПИСАНИЙ': { label: 'Акт підписано', tone: 'completed' },
  'ОПЛАЧЕН ЗАКАЗЧИКОМ': { label: 'Оплачено замовником', tone: 'completed' },
  'ОТМЕНЕН': { label: 'Скасовано', tone: 'cancelled' },
  'ОТМЕНЕНО': { label: 'Скасовано', tone: 'cancelled' },
  'СКАСОВАНО': { label: 'Скасовано', tone: 'cancelled' },
  'СКАСОВАНА': { label: 'Скасовано', tone: 'cancelled' },
  'CANCELLED': { label: 'Скасовано', tone: 'cancelled' },
  'CANCELED': { label: 'Скасовано', tone: 'cancelled' },
  'К ОПЛАТЕ': { label: 'До оплати', tone: 'pending' },
  'ФОРМУВАННЯ РАХУНКУ': { label: 'Формування рахунку', tone: 'pending' },
  'В РАБОТЕ': { label: 'У роботі', tone: 'pending' },
  'В РОБОТІ': { label: 'У роботі', tone: 'pending' },
  'НОВИЙ': { label: 'Нове', tone: 'neutral' },
  'НОВЫЙ': { label: 'Нове', tone: 'neutral' },
};

export function archivedStatus(status: string): ArchiveStatus {
  const value = status.trim();
  return statuses[value.toLocaleUpperCase('uk-UA').replace(/Ё/g, 'Е')] ?? {
    label: value ? value.charAt(0).toLocaleUpperCase('uk-UA') + value.slice(1).toLocaleLowerCase('uk-UA') : 'Статус не вказано',
    tone: 'neutral',
  };
}

/** Archive dates are calendar days. Do not shift them through a device timezone. */
export function formatArchiveDay(value: string | null): string {
  if (!value) return 'Дата не вказана';
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(value);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : value;
}

export type ArchivedOrder = {
  order_no: string;
  status: string;
  completed: boolean;
  day: string | null;
  date_basis: string | null;
  created_day: string | null;
  network: string | null;
  azk_code: string | null;
  site_id: string | null;
  site: string | null;
  region: string | null;
  rpv_confirmed_m3: number | null;
  rpv_note_m3: number | null;
  rpv_order_m3: number | null;
  volume_basis: 'confirmed' | 'comment' | null;
  volume_note: string | null;
  volume_review: boolean;
  financial_access: boolean;
  services: { service: string; qty: number | null; unit: string | null; evidence: string | null }[];
  contractors: { name: string; phone: string | null; assigned: boolean; assignment_basis: string }[];
  sources: { label: string; text: string }[];
  files: string[];
  finance: { customer_total_uah: number | null; crm_procurement_uah: number | null; payment_state: 'unknown' } | null;
};

export type ArchivedOrderResponse = ArchivedOrder | { not_found: true } | { limited: true };
