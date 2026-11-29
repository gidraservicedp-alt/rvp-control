import { supabase } from '@/lib/supabase';

export type StatisticsSource = 'all' | 'keycrm' | 'rpv';

export type StatisticsFilters = {
  from: string;
  to: string;
  source: StatisticsSource;
  network: string;
};

export const emptyStatisticsFilters: StatisticsFilters = {
  from: '', to: '', source: 'all', network: '',
};

export type StatisticsVolumes = {
  /** Approved actual volume, including positive owner-reviewed archive values. */
  rpv_confirmed_m3: number | null;
  /** Clear comment/card quantities used only when actual volume is unavailable. */
  rpv_note_m3: number | null;
  /** Completed-order total: actual volume, otherwise the clear note quantity. */
  rpv_order_m3: number | null;
};

export type StatisticsSummary = StatisticsVolumes & {
  orders: number;
  completed_orders: number;
  keycrm_orders: number;
  native_orders: number;
  excluded_cancelled_orders: number;
  /** Undated orders before date filtering; excluded when a date limit is set. */
  undated_orders: number;
  unassigned_orders: number;
  volume_review_orders: number;
  missing_volume_orders: number;
  rpv_orders: number;
  completed_rpv_orders: number;
  grease_m3: number | null;
  cleaning_m: number | null;
  washing_services: number | null;
};

export type StatisticsMonth = StatisticsVolumes & {
  month: string;
  orders: number;
  completed_orders: number;
  keycrm_orders: number;
  native_orders: number;
  missing_volume_orders: number;
};

export type StatisticsGroup = {
  name: string;
  orders: number;
  completed_orders: number;
  rpv_order_m3: number | null;
};

export type StatisticsFinanceMonth = {
  month: string;
  accrued_uah: number | null;
  paid_uah: number | null;
  debt_uah: number | null;
};

export type StatisticsFinance = {
  /** Native contractor settlements grouped by the order's work month. */
  accrued_uah: number | null;
  paid_uah: number | null;
  debt_uah: number | null;
  missing_amount_orders: number;
  /** CRM order amounts are not evidence of customer or contractor payment. */
  crm_amount_uah: number | null;
  crm_amount_orders: number;
  crm_procurement_uah: number | null;
  crm_procurement_orders: number;
  monthly: StatisticsFinanceMonth[];
};

export type StatisticsReport = {
  financial_access: boolean;
  summary: StatisticsSummary;
  monthly: StatisticsMonth[];
  statuses: { status: string; count: number }[];
  networks: StatisticsGroup[];
  regions: StatisticsGroup[];
  /** Bounds and source counts respect source/network, before date filtering. */
  bounds: { from: string | null; to: string | null };
  source_counts: { keycrm: number; rpv: number };
  options: { networks: string[] };
  finance: StatisticsFinance | null;
};

export type StatisticsResponse = StatisticsReport | { limited: true };

/** One aggregate RPC covers the full archive, without a client-side row limit. */
export async function fetchStatistics(
  filters: StatisticsFilters = emptyStatisticsFilters,
  signal?: AbortSignal,
): Promise<StatisticsResponse> {
  const request = supabase.rpc('rpv_statistics', {
    p_from: filters.from || null,
    p_to: filters.to || null,
    p_source: filters.source,
    p_network: filters.network || null,
  });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);

  if (error) {
    if (error.code === '42501') {
      throw new Error('Немає доступу до статистики архіву. Зверніться до власника системи.');
    }
    throw new Error(`Не вдалося завантажити статистику: ${error.message}`);
  }
  if (!data || typeof data !== 'object') {
    throw new Error('Сервер не повернув статистику. Спробуйте ще раз.');
  }
  return data as StatisticsResponse;
}
