create table public.rpv_supplier_profile_labels(phone text primary key, display_name text, tags text[] not null default '{}');
alter table public.rpv_supplier_profile_labels enable row level security;
revoke all on public.rpv_supplier_profile_labels from public,anon,authenticated;
grant select on public.rpv_supplier_profile_labels to service_role;
create or replace function public.rpv_office_directory(p_page integer default 0, p_query text default '') returns jsonb
language plpgsql security definer set search_path='' as $$
declare reply jsonb; q text:=lower(trim(coalesce(p_query,''))); digits text:=regexp_replace(q,'[^0-9]','','g');
begin
 if not exists(select from public.admin_users where user_id=auth.uid() and is_active and role in ('owner','admin','dispatcher')) then raise insufficient_privilege; end if;
 if p_page is null or p_page not between 0 and 999 or length(q)>80 then raise exception 'Некоректний запит';end if;
 if not public.rpv_office_archive_allow(auth.uid()) then return jsonb_build_object('limited',true);end if;
 with contacts as (
 select coalesce(d.phone,'crm:'||d.id::text) k,d.phone,d.id card,null::uuid worker,d.card_title title,d.office_note note from public.rpv_supplier_archive_cards d
 union all select coalesce(public.rpv_archive_phone(c.phone),'rpv:'||c.id::text),public.rpv_archive_phone(c.phone),null,c.id,concat_ws(' ',c.first_name,c.last_name),c.region_name from public.contractors c),
 grouped as (select k,max(phone) phone,(array_agg(card order by card) filter(where card is not null))[1] card,
 (array_agg(worker order by worker) filter(where worker is not null))[1] worker,
 string_agg(distinct nullif(title,''),' / ' order by nullif(title,'')) title,
 string_agg(distinct nullif(note,''),' · ' order by nullif(note,'')) note from contacts group by k),
 profiles as (select g.*,l.tags,coalesce(l.display_name,nullif(trim(regexp_replace(g.title,'[+()0-9/ .-]','','g')),'')) as contact_name from grouped g left join public.rpv_supplier_profile_labels l using(phone)),
 found as (select g.*, (select count(distinct j.order_no) from public.rpv_supplier_archived_jobs j where j.phone=g.phone and j.assigned) jobs
 from profiles g where q='' or strpos(lower(concat_ws(' ',g.contact_name,array_to_string(g.tags,' '))),q)>0 or (q in ('глеваха','гливаха') and 'Глеваха'=any(g.tags)) or strpos(lower(concat_ws(' ',g.title,g.note)),q)>0 or (length(digits)>=4 and strpos(g.phone,digits)>0)),
 portion as (select card,worker,phone,coalesce(contact_name,'Підрядник') title,coalesce(tags,'{}') tags,jobs,case when exists(select from public.admin_users where user_id=auth.uid() and role in ('owner','admin')) then (select sum(i.quantity*(i.source_data->>'Цена закупки CRM, грн')::numeric) from public.rpv_keycrm_history i join public.rpv_keycrm_included_orders h on h.source_key=i.order_no where i.kind='item' and public.rpv_archive_phone(i.supplier_phone)=found.phone and i.quantity>0 and jsonb_typeof(i.source_data->'Цена закупки CRM, грн')='number' and (i.source_data->>'Цена закупки CRM, грн')::numeric>0) end cost from found order by lower(contact_name) nulls last,k limit 8 offset p_page*8)
 select jsonb_build_object('total',(select count(*) from found),'rows',coalesce((select jsonb_agg(to_jsonb(p)) from portion p),'[]'::jsonb)) into reply;
 return reply;
end $$;
revoke all on function public.rpv_office_directory(integer,text) from public,anon;
grant execute on function public.rpv_office_directory(integer,text) to authenticated;

CREATE OR REPLACE FUNCTION public.rpv_find_office_suppliers(term text)
 RETURNS TABLE(card_id uuid, title text, phone text, reason text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare q text:=lower(trim(term)); digits text:=regexp_replace(q,'[^0-9]','','g'); numeric_query boolean:=q ~ '^[0-9()+ .-]+$';
begin
 if not exists(select from public.admin_users where user_id=auth.uid() and is_active and role in ('owner','admin','dispatcher')) then raise insufficient_privilege; end if;
 if length(q) not between 3 and 64 or (numeric_query and length(digits)<4) then return; end if;
 if not public.rpv_office_archive_allow(auth.uid()) then return query select null::uuid,null::text,null::text,'limit'::text; return; end if;
 return query with matches as (
 select d.id,coalesce(l.display_name,case when d.card_title ~ '[[:alpha:]]' then d.card_title end,'Підрядник') card_title,d.phone,case
 when not numeric_query and (strpos(lower(concat_ws(' ',l.display_name,array_to_string(l.tags,' '))),q)>0 or (q='гливаха' and 'Глеваха'=any(l.tags))) then 'Ім’я або тег контакту'
 when numeric_query and strpos(d.phone,digits)>0 then 'Номер телефону'
 when not numeric_query and strpos(lower(d.card_title),q)>0 then 'Назва постачальника'
 when not numeric_query and strpos(lower(d.office_note),q)>0 then 'Примітка контакту'
 when not numeric_query and exists(select from public.rpv_supplier_archived_jobs j join public.rpv_keycrm_included_orders h on j.order_no=h.source_key left join public.rpv_customer_sites s on s.id=h.site_id
 where j.phone=d.phone and j.assigned and not exists(select from public.rpv_supplier_archive_cards d2 where d2.phone=d.phone and d2.id<>d.id)
 and (strpos(lower(concat_ws(' ',s.address,s.label,h.source_data->>'Адрес из карточки',h.source_data->>'Покупатель / сеть CRM')),q)>0 or exists(select from regexp_split_to_table(coalesce(h.source_data->>'Комментарий менеджера',''),E'[\n;]') line where strpos(lower(line),q)>0 and length(d.phone)>=10 and strpos(regexp_replace(line,'[^0-9]','','g'),right(d.phone,10))>0))) then 'Історія робіт'
 end why from public.rpv_supplier_archive_cards d left join public.rpv_supplier_profile_labels l on l.phone=d.phone where d.phone is not null)
 select m.id,m.card_title,m.phone,m.why from matches m where m.why is not null order by (right(m.phone,length(digits))=digits and numeric_query) desc,m.card_title,m.id limit 5;
end $function$
;
