import {supabase} from '@/lib/supabase';

export type BaseSupplier = {id:string;first_name:string|null;last_name:string|null;phone:string;username:string|null;region_name:string|null};
export type ArchiveSupplier = {card_id:string;title:string;phone:string;reason:string};
export type AssignedArchive = {application_id:string;card_id:string;title:string;phone:string};
export async function fetchAssignableSuppliers(): Promise<BaseSupplier[]> {
 const rows:BaseSupplier[]=[];
 for(let start=0;;start+=500) {
  const {data,error}=await supabase.from('contractors').select('id,first_name,last_name,phone,username,region_name')
   .eq('status','active').not('telegram_id','is',null).not('phone','is',null).neq('phone','').order('id').range(start,start+499);
  if(error)throw new Error(error.message);
  rows.push(...(data??[]));
  if(!data||data.length<500)return rows;
 }
}
export async function searchArchiveSuppliers(term:string):Promise<{rows:ArchiveSupplier[];limited:boolean}> {
 const {data,error}=await supabase.rpc('rpv_find_office_suppliers',{term});
 if(error)throw new Error(error.message);
 return {rows:(data??[]).filter((r:ArchiveSupplier)=>!!r.card_id),limited:(data??[]).some((r:ArchiveSupplier)=>r.reason==='limit')};
}
export async function fetchAssignedArchives(ids:string[]):Promise<AssignedArchive[]> {
 if(!ids.length)return [];
 const {data,error}=await supabase.rpc('rpv_office_assigned_archives',{p_ids:ids});
 if(error)throw new Error(error.message);
 return data??[];
}
export async function assignSupplier(applicationId:string,supplierId:string,source:'base'|'archive') {
 const row=await supabase.from('applications').select('updated_at,status').eq('id',applicationId).single();
 if(row.error)throw new Error('Заявку не знайдено. Оновіть список.');
 if(row.data.status==='new')throw new Error('Спочатку прийміть заявку.');
 const {data,error}=await supabase.rpc('rpv_office_assign_supplier',{p_application:applicationId,p_version:row.data.updated_at,p_supplier:supplierId,p_source:source});
 if(error)throw new Error(error.message);
 if(!data?.registered)return {registered:false,notificationSent:null};
 // The assignment is already committed. A Telegram outage is not a failed assignment.
 try {
  const {data:session}=await supabase.auth.getSession();
  if(!session.session?.access_token)return {registered:true,notificationSent:false};
  const notice=await supabase.functions.invoke('smart-api',{headers:{Authorization:'Bearer '+session.session.access_token},
   body:{action:'notify_application',application_id:applicationId}});
  return {registered:true,notificationSent:!notice.error&&!!notice.data?.ok};
 }catch{return {registered:true,notificationSent:false};}
}
