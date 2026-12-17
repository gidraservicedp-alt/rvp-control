import {fetchAssignedArchives} from './supplierAssignmentApi';
import { supabase } from '@/lib/supabase';
import type { Application } from '@/types';
import { normalizeStatus, normalizePayoutStatus } from '@/utils/helpers';

interface ContractorRow {
  id: string;
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
  region_name: string | null;
}

interface ApplicationRow {
  id: string;
  application_number: string | null;
  azk_code: string | null;
  order_date_text: string | null;
  title: string;
  description: string | null;
  address: string | null;
  status: string;
  deadline_at: string | null;
  scheduled_at: string | null;
  manager_comment: string | null;
  actual_volume: number | null;
  requested_volume: number | null;
  sale_unit_price: number | null;
  unit_price: number;
  payout_amount: number;
  payout_status: string;
  payout_receipt_name: string | null;
  payout_receipt_file_id: string | null;
  payout_receipt_type: string | null;
  paid_at: string | null;
  created_at: string;
  contractor_id: string | null;
  contractor: ContractorRow | null;
  customer_site_id: string | null;
  contractor_stage: string | null;
  awaiting_act: boolean | null;
  has_problem: boolean | null;
  problem_comment: string | null;
}

const APPLICATION_SELECT = `
  id,
  application_number,
  azk_code,
  order_date_text,
  title,
  description,
  address,
  status,
  deadline_at,
  scheduled_at,
  manager_comment,
  actual_volume, requested_volume, sale_unit_price,
  unit_price,
  payout_amount,
  payout_status,
  payout_receipt_name,
  payout_receipt_file_id,
  payout_receipt_type,
  paid_at,
  created_at,
  contractor_id,
  customer_site_id, contractor_stage, awaiting_act, has_problem, problem_comment,
  contractor:contractors (
    id,
    first_name,
    last_name,
    phone,
    region_name
  )
`;

function buildContractorName(contractor: ContractorRow | null): string {
  if (!contractor) return '—';

  const parts = [
    contractor.first_name,
    contractor.last_name,
  ].filter(p => p && p.trim());

  return parts.join(' ') || '—';
}

function mapRowToApplication(row: ApplicationRow): Application {
  const contractorName = buildContractorName(row.contractor);
  const contractorPhone = row.contractor?.phone ?? '—';
  const payoutAmount = Number(row.payout_amount)|| (row.payout_status!=='paid'?Math.round(Number(row.actual_volume)*Number(row.unit_price)*100)/100:0)||0;

  return {
    id: row.id,
    number: row.application_number ?? '—',
    // order_date_text can contain human text like 'завтра до 18:00',
    // so it must not be passed to Date/formatDate. Use the real ISO timestamp.
    date: row.created_at,
    customer: row.title,
    address: row.address ?? '—',
    contractorId: row.contractor_id ?? '',
    contractorName,
    contractorPhone,
    phone: contractorPhone,
    status: normalizeStatus(row.status),
    amount: payoutAmount,
    scheduledDate: row.scheduled_at ?? '',
    description: row.description ?? '',
    managerComment: row.manager_comment ?? '',
    actualVolume: Number(row.actual_volume ?? 0),
    requestedVolume: row.requested_volume === null ? undefined : Number(row.requested_volume),
    saleUnitPrice: row.sale_unit_price === null ? undefined : Number(row.sale_unit_price),
    unitPrice: Number(row.unit_price ?? 0),
    payoutAmount,
    payoutStatus: normalizePayoutStatus(row.payout_status),
    payoutReceipt: row.payout_receipt_file_id ?? undefined,
    payoutReceiptName: row.payout_receipt_name ?? undefined,
    payoutReceiptType: row.payout_receipt_type ?? undefined,
    azkCode: row.azk_code ?? undefined,
    deadline: row.deadline_at ?? undefined,
    customerSiteId: row.customer_site_id ?? undefined,
    contractorStage: row.contractor_stage ?? undefined,
    awaitingAct: !!row.awaiting_act,
    hasProblem: !!row.has_problem,
    problemComment: row.problem_comment ?? undefined,
  };
}

async function attachArchiveContacts(apps: Application[]): Promise<Application[]> {
  const pending=apps.filter(a=>!a.contractorId && a.status==='Прийнята' && a.contractorStage==='offered').map(a=>a.id);
  const contacts=new Map<string,Awaited<ReturnType<typeof fetchAssignedArchives>>[number]>();
  for(let offset=0;offset<pending.length;offset+=500) {
    try { for(const contact of await fetchAssignedArchives(pending.slice(offset,offset+500))) contacts.set(contact.application_id,contact); }
    catch { /* Archive lookup must not block the applications list. */ }
  }
  return apps.map(app=>{const c=contacts.get(app.id);return c?{...app,archiveContractorId:c.card_id,contractorName:c.title+' · KeyCRM',contractorPhone:c.phone,phone:c.phone}:app;});
}

export async function fetchApplications(siteId?: string): Promise<Application[]> {
  const rows: ApplicationRow[] = [];
  for (let offset = 0; ; offset += 500) {
    const fields = siteId ? APPLICATION_SELECT : APPLICATION_SELECT + ',rpv_order_archives()';
    let query = supabase.from('applications').select(fields)
      .order('created_at', { ascending: false }).order('id').range(offset, offset + 499);
    query = siteId ? query.eq('customer_site_id', siteId) : query.is('rpv_order_archives', null);
    const { data, error } = await query;
    if (error) throw new Error(`Не вдалося завантажити заявки: ${error.message}`);
    rows.push(...(data ?? []) as unknown as ApplicationRow[]);
    if (!data || data.length < 500) break;
  }
  return attachArchiveContacts(rows.map(mapRowToApplication));
}

export async function fetchApplication(id: string): Promise<Application> {
  const { data, error } = await supabase.from('applications').select(APPLICATION_SELECT).eq('id', id).single();
  if (error || !data) throw new Error('Заявка недоступна. Оновіть список і перевірте доступ.');
  return (await attachArchiveContacts([mapRowToApplication(data as unknown as ApplicationRow)]))[0];
}

export interface NewApplicationInput {
  requestId: string;
  customerSiteId: string;
  description: string;
  deadlineAt: string;
  managerComment: string;
  requestedVolume?: number;
}

export interface LinkedAct {
  id: string;
  actNumber: string | null;
  status: string;
  createdAt: string;
  previewFileId: string | null;
  previewFileType: string | null;
  previewFileName: string | null;
}

export interface WorkHistoryEntry {
  id: string;
  title: string;
  description: string | null;
  completedAt: string;
}

export async function fetchLinkedActs(applicationId: string): Promise<LinkedAct[]> {
  const { data, error } = await supabase
    .from('acts')
    .select(`
      id,
      act_number,
      status,
      created_at,
      act_files (
        telegram_file_id,
        file_type,
        file_name,
        created_at
      )
    `)
    .eq('application_id', applicationId)
    .order('created_at', { ascending: false });

  if (error) {
    throw new Error(`Не вдалося завантажити акти: ${error.message}`);
  }

  return (data ?? []).map((row: any) => {
    const files = Array.isArray(row.act_files)
      ? [...row.act_files].sort((a: any, b: any) =>
          String(a?.created_at || '').localeCompare(String(b?.created_at || ''))
        )
      : [];
    const preview = files[0] || null;

    return {
      id: row.id,
      actNumber: row.act_number ?? null,
      status: row.status,
      createdAt: row.created_at,
      previewFileId: preview?.telegram_file_id ?? null,
      previewFileType: preview?.file_type ?? null,
      previewFileName: preview?.file_name ?? null,
    };
  });
}

export async function fetchWorkHistory(applicationId: string): Promise<WorkHistoryEntry[]> {
  const { data, error } = await supabase
    .from('work_history')
    .select('id, title, description, completed_at')
    .eq('application_id', applicationId)
    .order('completed_at', { ascending: false });

  if (error) {
    throw new Error(`Не вдалося завантажити історію: ${error.message}`);
  }

  return (data ?? []).map((row: any) => ({
    id: row.id,
    title: row.title,
    description: row.description ?? null,
    completedAt: row.completed_at,
  }));
}

async function verifyContractor(contractorId: string) {
  const { data: contractor, error: contractorError } = await supabase
    .from('contractors')
    .select('id, telegram_id, status')
    .eq('id', contractorId)
    .maybeSingle();

  if (contractorError) {
    throw new Error(`Не вдалося перевірити підрядника: ${contractorError.message}`);
  }

  if (!contractor) {
    throw new Error('Підрядника не знайдено.');
  }

  if (contractor.status !== 'active') {
    throw new Error('Цей підрядник не активний.');
  }

  if (!contractor.telegram_id) {
    throw new Error('У підрядника немає Telegram ID. Спочатку він повинен відкрити бота.');
  }

  return contractor;
}

export async function insertApplication(
  input: NewApplicationInput,
): Promise<{id: string; application_number: string; notificationSent: boolean | null}> {
  const {data,error} = await supabase.rpc('rpv_office_create_intake', {
    p_request: input.requestId, p_site: input.customerSiteId, p_work: input.description,
    p_date: input.deadlineAt || null, p_comment: input.managerComment, p_volume: input.requestedVolume ?? null,
  });
  if (error || !data?.[0]?.id) throw new Error(error?.message || 'Не вдалося створити заявку');
  return {...data[0], notificationSent: null};
}

export async function assignApplicationContractor(
  applicationId: string,
  contractorId: string,
): Promise<void> {
  if (!applicationId) {
    throw new Error('ID заявки відсутній.');
  }

  if (!contractorId) {
    throw new Error('Оберіть підрядника.');
  }

  await verifyContractor(contractorId);

  const row=await supabase.from('applications').select('updated_at,status').eq('id',applicationId).single();
  if(row.error) throw new Error('Заявку не знайдено. Оновіть список.');
  if(row.data.status==='new') throw new Error('Спочатку прийміть заявку.');
  const {portal}=await import('@/portal/api');
  const result=await portal<{notificationSent:boolean}>('office.assign',{application:applicationId,contractor:contractorId,version:row.data.updated_at});
  if(!result.notificationSent) throw new Error('Підрядника призначено, але повідомлення не доставлено. Зв’яжіться з ним та оновіть заявку.');

}



export type DeleteSelectedApplicationsResult = {
  deletedIds: string[];
  archivedIds: string[];
  failedIds: string[];
  reasons: Map<string, string>;
};

export async function deleteSelectedApplications(
  applicationIds: string[],
): Promise<DeleteSelectedApplicationsResult> {
  const ids = [...new Set(applicationIds.map(id => id.trim()).filter(Boolean))];
  if (!ids.length) return { deletedIds: [], archivedIds: [], failedIds: [], reasons: new Map() };

  const { data, error } = await supabase.functions.invoke('smart-api', {
    body: {
      action: 'delete_applications_bulk_from_web',
      application_ids: ids,
      archive_protected: true,
    },
  });

  if (error) {
    if (error.context instanceof Response) {
      if (error.context.status === 403) throw new Error('Видалення доступне лише активному власнику.');
      if (error.context.status === 401) throw new Error('Потрібно повторно увійти до системи.');
      const body = await error.context.json().catch(() => null);
      if (typeof body?.error === 'string') throw new Error(body.error);
    }
    throw new Error(`Не вдалося підтвердити операцію: ${error.message}`);
  }
  if (data?.ok !== true) throw new Error(data?.error || 'Сервер не підтвердив операцію.');

  const invalid = 'Сервер повернув неповний результат. Перевірте оновлений список.';
  // Require an explicit, disjoint outcome for every requested application.
  const remaining = new Set(ids);
  function readIds(list: unknown, count: unknown): string[] {
    if (!Array.isArray(list) || count !== list.length) throw new Error(invalid);
    return list.map(id => {
      if (typeof id !== 'string' || !remaining.delete(id)) throw new Error(invalid);
      return id;
    });
  }
  const deletedIds = readIds(data.deleted_ids, data.deleted);
  const archivedIds = readIds(data.archived_ids, data.archived);
  const failedIds = readIds(data.failed_ids, data.failed);
  if (remaining.size || ids.length !== data.total) throw new Error(invalid);

  const reasons = new Map<string, string>();
  for (const failure of Array.isArray(data.failures) ? data.failures : []) {
    if (failedIds.includes(failure?.id) && typeof failure.error === 'string') {
      reasons.set(failure.id, failure.error);
    }
  }
  return { deletedIds, archivedIds, failedIds, reasons };
}


// Completion goes through act review; the status API cannot complete an application.
export type SyncedApplicationStatus = 'new' | 'in_progress';

export type UpdateApplicationStatusResult = {
  ok: boolean;
  status: SyncedApplicationStatus;
  telegramUpdated: boolean;
  warning?: string;
};

export async function updateApplicationStatus(
  applicationId: string,
  status: SyncedApplicationStatus,
): Promise<UpdateApplicationStatusResult> {
  if (!applicationId) {
    throw new Error('ID заявки відсутній.');
  }

  // Explicitly attach the CURRENT user JWT. This avoids cases where
  // functions.invoke() reaches smart-api with only the project key and
  // smart-api cannot identify the logged-in admin.
  const { data: sessionData, error: sessionError } =
    await supabase.auth.getSession();

  if (sessionError) {
    throw new Error(`Не вдалося перевірити сесію: ${sessionError.message}`);
  }

  const accessToken = sessionData.session?.access_token;

  if (!accessToken) {
    throw new Error('Сесія завершилась. Вийдіть з RVP Control і увійдіть знову.');
  }

  const { data, error } = await supabase.functions.invoke('smart-api', {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    body: {
      action: 'update_application_status_from_web',
      application_id: applicationId,
      status,
    },
  });

  if (error) {
    let details = error.message;

    try {
      const context = (error as any)?.context;
      if (context && typeof context.json === 'function') {
        const body = await context.json();
        if (body?.error) details = String(body.error);
      }
    } catch {
      // Keep original functions error message.
    }

    throw new Error(`Не вдалося змінити статус: ${details}`);
  }

  if (!data?.ok) {
    throw new Error(data?.error || 'Не вдалося змінити статус заявки.');
  }

  return {
    ok: true,
    status,
    telegramUpdated: data?.telegram_updated === true,
    warning: data?.warning || undefined,
  };
}

export async function saveApplicationSalePrice(id: string, rate: number, volume: number | null) {
  const version = await supabase.from('applications').select('updated_at').eq('id',id).single();
  if (version.error) throw new Error(version.error.message);
  const {error} = await supabase.rpc('rpv_office_sale_price',{p_application:id,p_version:version.data.updated_at,p_rate:rate,p_volume:volume});
  if (error) throw new Error(error.message);
}

export async function acceptApplicationIntake(id: string) {
  const version = await supabase.from('applications').select('updated_at').eq('id',id).single();
  if (version.error) throw new Error(version.error.message);
  const {error} = await supabase.rpc('rpv_office_accept_intake',{p_application:id,p_version:version.data.updated_at});
  if (error) throw new Error(error.message);
}
