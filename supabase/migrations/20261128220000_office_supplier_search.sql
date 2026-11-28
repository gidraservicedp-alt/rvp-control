create table public.rpv_offline_assignments(application_id uuid primary key references public.applications(id) on delete cascade,card_id uuid not null references public.rpv_supplier_archive_cards(id));
alter table public.rpv_offline_assignments enable row level security;
revoke all on public.rpv_offline_assignments from public,anon,authenticated;
grant select,insert on public.rpv_offline_assignments to service_role;
create function public.rpv_link_offline_jobs() returns trigger language plpgsql security definer set search_path='' as $$
declare ph text:=public.rpv_archive_phone(new.phone);
begin
 if ph is null then return new; end if;
 perform pg_advisory_xact_lock(hashtextextended(ph,0));
 update public.applications a set contractor_id=v.contractor_id
 from public.rpv_supplier_self_archive v join public.rpv_offline_assignments j on j.card_id=v.card_id
 where v.phone=ph and a.id=j.application_id and a.contractor_id is null and a.status='assigned' and a.contractor_stage='offered';
 return new;
end $$;
revoke all on function public.rpv_link_offline_jobs() from public,anon,authenticated;
create trigger rpv_link_on_phone_proof after insert or update on public.rpv_supplier_phone_proofs for each row execute function public.rpv_link_offline_jobs();
create trigger rpv_link_on_registration after insert or update of phone,status,telegram_id on public.contractors for each row execute function public.rpv_link_offline_jobs();
CREATE OR REPLACE FUNCTION public.rpv_office_create_application(p_actor uuid, p_site uuid, p_request uuid, p_work text, p_date date, p_contractor uuid, p_comment text, p_payout numeric)
 RETURNS TABLE(id uuid, application_number text, created boolean)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 v_role text;
 v_archive public.rpv_supplier_archive_cards%rowtype;
 v_registered uuid := p_contractor;
 s public.rpv_customer_sites%rowtype;
 a public.applications%rowtype;
 v_work text := btrim(p_work);
 v_comment text := btrim(coalesce(p_comment, ''));
 v_input jsonb;
begin
 select role into v_role from public.admin_users
 where user_id = p_actor and is_active for share;
 if v_role is null or v_role not in ('owner', 'admin', 'dispatcher') then
  raise exception 'Недостатньо прав для створення заявки.' using errcode = '42501';
 end if;
 if p_site is null or p_request is null or p_contractor is null or p_date is null
    or v_work is null or char_length(v_work) not between 1 and 2000
    or char_length(v_comment) > 2000 or p_payout is null
    or p_payout < 0 or p_payout >= 100000000 or p_payout <> round(p_payout, 2) then
  raise exception 'Оберіть паспорт, виконавця, дату та заповніть опис робіт.' using errcode = 'P2001';
 end if;
 if v_role = 'dispatcher' and p_payout <> 0 then
  raise exception 'Суму виплати встановлює адміністратор або бухгалтер.' using errcode = '42501';
 end if;
 v_input := jsonb_build_object('site', p_site, 'contractor', p_contractor,
   'work', v_work, 'date', p_date, 'comment', v_comment, 'payout', p_payout);
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('rpv-create-request:' || p_request::text, 0));
 select * into a from public.applications where applications.id = p_request;
 if found then
  if not exists (select 1 from public.rpv_portal_events e
    where e.application_id = p_request and e.action = 'office_create'
      and e.actor = p_actor::text and e.details = v_input) then
   raise exception 'Цю заявку вже збережено з іншими даними. Оновіть список заявок.' using errcode = 'P2002';
  end if;
  return query select a.id, a.application_number, false;
  return;
 end if;
 select * into s from public.rpv_customer_sites where rpv_customer_sites.id = p_site for share;
 if not found or s.merged_into is not null then
  raise exception 'Паспорт змінено або об’єднано. Оновіть список і виберіть АЗК знову.' using errcode = 'P2002';
 end if;
 if nullif(btrim(s.label), '') is null or nullif(btrim(s.address), '') is null
    or nullif(btrim(s.passport_network), '') is null or nullif(btrim(s.passport_azk_code), '') is null then
  raise exception 'Заповніть назву, мережу, код АЗК та адресу в паспорті об’єкта.' using errcode = 'P2001';
 end if;
 perform c.id from public.contractors c where c.id = p_contractor
   and c.status = 'active' and c.telegram_id is not null for share;
 if not found then
  select * into v_archive from public.rpv_supplier_archive_cards d where d.id=p_contractor and d.phone is not null for share;
  if not found then raise exception 'Постачальника не знайдено.' using errcode='P2002'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_archive.phone, 0));
  select contractor_id into v_registered from public.rpv_supplier_self_archive where card_id=v_archive.id;
  v_comment := concat_ws(E'\n',nullif(v_comment,''),'Постачальник KeyCRM: '||v_archive.card_title);
 end if;
 -- Office may record earlier work; retain that existing capability.
 if p_date < date '2000-01-01' or p_date > date '2100-12-31' then
  raise exception 'Перевірте дату заявки.' using errcode = 'P2001';
 end if;
 insert into public.applications (
   id, application_number, title, description, address, azk_code, customer_site_id,
   status, contractor_stage, contractor_id, scheduled_at, deadline_at,
   order_date_text, manager_comment, payout_amount, payout_status, request_source
 ) values (
   p_request, 'G-' || upper(substr(replace(p_request::text, '-', ''), 1, 12)),
   s.label, v_work, s.address, s.passport_azk_code, s.id,
   'assigned', 'offered', v_registered, p_date::timestamp at time zone 'Europe/Kyiv',
   ((p_date + 1)::timestamp at time zone 'Europe/Kyiv') - interval '1 second',
   to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD'), nullif(v_comment, ''), p_payout, 'pending', 'admin'
 ) returning * into a;
 if v_archive.id is not null then
    insert into public.rpv_offline_assignments(application_id,card_id) values(a.id,v_archive.id);
 end if;
 insert into public.rpv_portal_events(actor, action, application_id, details)
 values (p_actor::text, 'office_create', a.id, v_input);
 return query select a.id, a.application_number, true;
end $function$
;
create function public.rpv_find_office_suppliers(term text) returns table(card_id uuid,title text,phone text,reason text) language plpgsql security definer set search_path='' as $$
declare q text:=lower(trim(term)); digits text:=regexp_replace(q,'[^0-9]','','g'); numeric_query boolean:=q ~ '^[0-9()+ .-]+$';
begin
 if not exists(select from public.admin_users where user_id=auth.uid() and is_active and role in ('owner','admin','dispatcher')) then raise insufficient_privilege; end if;
 if length(q) not between 3 and 64 or (numeric_query and length(digits)<4) then return; end if;
 if not public.rpv_office_archive_allow(auth.uid()) then return query select null::uuid,null::text,null::text,'limit'::text; return; end if;
 return query with matches as (
 select d.id,d.card_title,d.phone,case
 when numeric_query and strpos(d.phone,digits)>0 then 'Номер телефону'
 when not numeric_query and strpos(lower(d.card_title),q)>0 then 'Назва постачальника'
 when not numeric_query and strpos(lower(d.office_note),q)>0 then 'Примітка контакту'
 when not numeric_query and exists(select from public.rpv_supplier_archived_jobs j join public.rpv_keycrm_included_orders h on j.order_no=h.source_key left join public.rpv_customer_sites s on s.id=h.site_id
 where j.phone=d.phone and j.assigned and not exists(select from public.rpv_supplier_archive_cards d2 where d2.phone=d.phone and d2.id<>d.id)
 and (strpos(lower(concat_ws(' ',s.address,s.label,h.source_data->>'Адрес из карточки',h.source_data->>'Покупатель / сеть CRM')),q)>0 or exists(select from regexp_split_to_table(coalesce(h.source_data->>'Комментарий менеджера',''),E'[\n;]') line where strpos(lower(line),q)>0 and length(d.phone)>=10 and strpos(regexp_replace(line,'[^0-9]','','g'),right(d.phone,10))>0))) then 'Історія робіт'
 end why from public.rpv_supplier_archive_cards d where d.phone is not null)
 select m.id,m.card_title,m.phone,m.why from matches m where m.why is not null order by (right(m.phone,length(digits))=digits and numeric_query) desc,m.card_title,m.id limit 5;
end $$;
revoke all on function public.rpv_find_office_suppliers(text) from public,anon;
grant execute on function public.rpv_find_office_suppliers(text) to authenticated;
