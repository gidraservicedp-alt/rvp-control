/** Shared contract for the office-only contractor statistics RPC. */
export type ContractorView = 'groups' | 'orders' | 'mentions';

export type ContractorFilters = {
  query: string;
  from: string;
  to: string;
  network: string;
  region: string;
  service: string;
};

export const emptyContractorFilters: ContractorFilters = {
  query: '', from: '', to: '', network: '', region: '', service: '',
};

export type ContractorMetrics = {
  /** Completed-order total: confirmed actual, otherwise a clear note quantity. */
  rpv_order_m3: number | null;
  /** Only the note quantities used as fallback in the order total. */
  rpv_note_m3: number | null;
  comment_assigned_orders: number;
  volume_review_orders: number;
  rpv_m3: number | null;
  grease_m3: number | null;
  cleaning_m: number | null;
  washing_services: number | null;
  upg_billable_m3: number | null;
  crm_procurement_uah: number | null;
  native_accrued_uah: number | null;
  native_paid_uah: number | null;
  native_debt_uah: number | null;
  missing_quantity_orders: number;
  unallocated_orders: number;
  unknown_payment_orders: number;
  missing_amount_orders: number;
};

export type ContractorGroup = {
  contractor_key: string;
  contractor: string;
  card_id: string | null;
  worker_id: string | null;
  phone: string | null;
  tags: string[];
  networks: string[];
  regions: string[];
  sources: ('keycrm' | 'rpv')[];
  orders: number;
  completed_orders: number;
  native_orders: number;
  keycrm_orders: number;
  last_work_day: string | null;
  metrics: ContractorMetrics;
};

export type ContractorService = {
  service: string;
  qty: number | null;
  unit: string | null;
  evidence: string | null;
};

export type ContractorOrder = {
  order_key: string;
  source: 'keycrm' | 'rpv';
  order_no: string;
  application_id: string | null;
  site_id: string | null;
  contractor_key: string;
  contractor: string;
  evidence: 'assigned' | 'comment';
  assignment_basis: 'order_item' | 'manager_comment' | 'client_card' | 'native' | 'conflict';
  day: string | null;
  date_basis: string;
  status: string;
  completed: boolean;
  network: string | null;
  region: string | null;
  site: string | null;
  azk_code: string | null;
  services: ContractorService[];
  rpv_confirmed_m3: number | null;
  rpv_order_m3: number | null;
  rpv_note_m3: number | null;
  volume_basis: 'confirmed' | 'comment' | null;
  volume_note: string | null;
  volume_review: boolean;
  upg_billable_m3: number | null;
  crm_procurement_uah: number | null;
  native_accrued_uah: number | null;
  native_paid_uah: number | null;
  native_debt_uah: number | null;
  payment_state: 'paid' | 'pending' | 'unknown' | 'not_completed' | 'restricted';
  quantity_unallocated: boolean;
};

export type ContractorStatistics = {
  total_contractors: number;
  total_orders: number;
  total_assignments: number;
  completed_orders: number;
  mention_links: number;
  mentioned_orders: number;
  total_included_orders: number;
  unassigned_orders: number;
  total_rows: number;
  page_size: number;
  financial_access: boolean;
  options: { networks: string[]; regions: string[]; services: string[] };
  summary: ContractorMetrics;
  profile: ContractorGroup | null;
  rows: (ContractorGroup | ContractorOrder)[];
};
