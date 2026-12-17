-- Keep office sales inputs separate from contractor settlement.
alter table public.applications
 add column sale_unit_price numeric(12,2) check (sale_unit_price > 0 and sale_unit_price < 1000000),
 add column requested_volume numeric(12,3) check (requested_volume > 0 and requested_volume < 1000000);
-- Private implementation reads the canonical passport; caller identity and role
-- are verified before any read or write. The public wrapper is invoker-only.
create schema rpv_intake_private;
revoke all on schema rpv_intake_private from public,anon,authenticated;
create function rpv_intake_private.office_create_intake(p_site uuid,p_request uuid,p_work text,p_date date,p_comment text,p_volume numeric)
returns table(id uuid,application_number text,created boolean)
language plpgsql security definer set search_path='' as $$
declare
 v_actor uuid := auth.uid(); s public.rpv_customer_sites%rowtype; a public.applications%rowtype;
 v_work text:=btrim(p_work); v_comment text:=btrim(coalesce(p_comment,'')); v_input jsonb;
begin
 if v_actor is null or not exists(select 1 from public.admin_users where user_id=v_actor and is_active and role in ('owner','admin','dispatcher')) then
  raise exception 'Недостатньо прав для створення заявки.' using errcode='42501';
 end if;
 if p_site is null or p_request is null or v_work is null or char_length(v_work) not between 1 and 2000 or char_length(v_comment)>2000
 or (p_date is not null and (p_date<date '2000-01-01' or p_date>date '2100-12-31'))
 or (p_volume is not null and not public.rpv_valid_work_volume(p_volume)) then
  raise exception 'Перевірте паспорт, потребу, дату й обсяг.' using errcode='P2001';
 end if;
 v_input:=jsonb_build_object('site',p_site,'work',v_work,'date',p_date,'comment',v_comment,'volume',p_volume);
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('rpv-create-request:'||p_request::text,0));
 select * into a from public.applications where applications.id=p_request;
 if found then
  if not exists(select 1 from public.rpv_portal_events e where e.application_id=p_request and e.action='office_intake' and e.actor=v_actor::text and e.details=v_input) then
   raise exception 'Заявку вже збережено з іншими даними.' using errcode='P2002';
  end if;
  return query select a.id,a.application_number,false; return;
 end if;
 select * into s from public.rpv_customer_sites where rpv_customer_sites.id=p_site for share;
 if not found or s.merged_into is not null or nullif(btrim(s.label),'') is null or nullif(btrim(s.address),'') is null
 or nullif(btrim(s.passport_network),'') is null or nullif(btrim(s.passport_azk_code),'') is null then
  raise exception 'Оберіть актуальний паспорт об’єкта.' using errcode='P2002';
 end if;
 insert into public.applications(id,application_number,title,description,address,azk_code,customer_site_id,status,contractor_stage,contractor_id,scheduled_at,deadline_at,order_date_text,manager_comment,payout_amount,payout_status,request_source,requested_volume)
 values(p_request,'G-'||upper(substr(replace(p_request::text,'-',''),1,12)),s.label,v_work,s.address,s.passport_azk_code,s.id,'new','unassigned',null,
 p_date::timestamp at time zone 'Europe/Kyiv',((p_date+1)::timestamp at time zone 'Europe/Kyiv')-interval '1 second',to_char(now() at time zone 'Europe/Kyiv','YYYY-MM-DD'),nullif(v_comment,''),0,'pending','admin',p_volume)
 returning * into a;
 insert into public.rpv_portal_events(actor,action,application_id,details) values(v_actor::text,'office_intake',a.id,v_input);
 return query select a.id,a.application_number,true;
end $$;
revoke all on function rpv_intake_private.office_create_intake(uuid,uuid,text,date,text,numeric) from public,anon,authenticated;
grant usage on schema rpv_intake_private to authenticated;
grant execute on function rpv_intake_private.office_create_intake(uuid,uuid,text,date,text,numeric) to authenticated;
create function public.rpv_office_create_intake(p_site uuid,p_request uuid,p_work text,p_date date,p_comment text,p_volume numeric)
returns table(id uuid,application_number text,created boolean)
language sql security invoker set search_path='' as $$
 select * from rpv_intake_private.office_create_intake(p_site,p_request,p_work,p_date,p_comment,p_volume);
$$;
revoke all on function public.rpv_office_create_intake(uuid,uuid,text,date,text,numeric) from public,anon,authenticated;
grant execute on function public.rpv_office_create_intake(uuid,uuid,text,date,text,numeric) to authenticated;
-- Price belongs to the card. Accepting it is independent of the contractor's
-- own Telegram acceptance; existing assigned status represents office acceptance.
create function public.rpv_office_sale_price(p_application uuid,p_version timestamptz,p_rate numeric,p_volume numeric)
returns boolean language plpgsql security invoker set search_path='' as $$
declare a public.applications%rowtype;
begin
 if not exists(select 1 from public.admin_users where user_id=(select auth.uid()) and is_active and role in ('owner','admin','dispatcher')) then raise insufficient_privilege; end if;
 if p_rate is null or p_rate<=0 or p_rate>=1000000 or p_rate<>round(p_rate,2)
 or (p_volume is not null and not public.rpv_valid_work_volume(p_volume)) then
  raise exception 'Вкажіть коректний тариф продажу та обсяг.' using errcode='P2001';
 end if;
 select * into a from public.applications where id=p_application for update;
 if not found or a.updated_at is distinct from p_version or a.status in ('new','cancelled') then raise exception 'Заявка змінилася. Оновіть її.' using errcode='40001'; end if;
 update public.applications set sale_unit_price=p_rate,requested_volume=p_volume,updated_at=clock_timestamp() where id=p_application;
 return true;
end $$;
revoke all on function public.rpv_office_sale_price(uuid,timestamptz,numeric,numeric) from public,anon,authenticated;
grant execute on function public.rpv_office_sale_price(uuid,timestamptz,numeric,numeric) to authenticated;

create function public.rpv_office_accept_intake(p_application uuid,p_version timestamptz)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 if not exists(select 1 from public.admin_users where user_id=(select auth.uid()) and is_active and role in ('owner','admin','dispatcher')) then raise insufficient_privilege; end if;
 update public.applications set status='assigned',contractor_stage='unassigned',updated_at=clock_timestamp()
 where id=p_application and updated_at=p_version and status='new' and contractor_id is null;
 if not found then raise exception 'Заявка змінилася. Оновіть її.' using errcode='40001'; end if;
 return true;
end $$;
revoke all on function public.rpv_office_accept_intake(uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.rpv_office_accept_intake(uuid,timestamptz) to authenticated;
