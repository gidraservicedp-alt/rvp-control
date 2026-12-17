-- Assign a registered office contractor or a verified/phone-only KeyCRM supplier
-- after office acceptance. Retain the existing Telegram phone-proof binding.
create function rpv_intake_private.assign_supplier(p_application uuid,p_version timestamptz,p_supplier uuid,p_source text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_actor uuid:=auth.uid(); a public.applications%rowtype;
 v_card public.rpv_supplier_archive_cards%rowtype; v_registered uuid;
begin
 if v_actor is null or not exists(select 1 from public.admin_users where user_id=v_actor and is_active and role in ('owner','admin','dispatcher')) then raise insufficient_privilege; end if;
 if p_source is null or p_source not in ('base','archive') or p_supplier is null then raise exception 'Оберіть підрядника.' using errcode='22023'; end if;
 if p_source='archive' then
  select * into v_card from public.rpv_supplier_archive_cards where id=p_supplier and nullif(btrim(phone),'') is not null for share;
  if not found then raise exception 'Контакт KeyCRM не знайдено.' using errcode='22023'; end if;
  -- Same phone lock as the existing registration/proof hook.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_card.phone,0));
  select c.id into v_registered from public.rpv_supplier_self_archive v join public.contractors c on c.id=v.contractor_id
   where v.card_id=v_card.id and c.status='active' and c.telegram_id is not null and nullif(btrim(c.phone),'') is not null
   order by c.id limit 1;
 else v_registered:=p_supplier;
  if not exists(select 1 from public.contractors where id=v_registered and status='active' and telegram_id is not null and nullif(btrim(phone),'') is not null) then
   raise exception 'Оберіть активного підрядника, зареєстрованого в боті.' using errcode='22023';
  end if;
 end if;
 select * into a from public.applications where id=p_application for update;
 if not found or a.updated_at is distinct from p_version or a.status not in ('assigned','in_progress')
 or a.arrived_at is not null or a.awaiting_act or a.payout_status='paid'
 or exists(select 1 from public.acts where application_id=a.id and status in ('pending','approved')) then
  raise exception 'Спочатку прийміть заявку або оновіть її. Перепризначення після початку робіт недоступне.' using errcode='PT409';
 end if;
 if v_registered is null and a.status<>'assigned' then
  raise exception 'Контакт з архіву без реєстрації можна призначити на етапі «Прийнята».' using errcode='PT409';
 end if;
 -- Clear any previous archive reservation atomically, including on assignment
 -- of a registered contractor, so later phone proof cannot restore an old pick.
 delete from public.rpv_offline_assignments where application_id=a.id;
 if v_registered is not null then
  perform public.rpv_service_assign(v_actor,a.id,v_registered,p_version);
 else
  update public.applications set contractor_id=null,status='assigned',contractor_stage='offered',accepted_at=null,
   departed_at=null,arrived_at=null,has_problem=false,problem_comment=null,updated_at=clock_timestamp() where id=a.id;
 end if;
 if p_source='archive' then
  insert into public.rpv_offline_assignments(application_id,card_id) values(a.id,v_card.id);
  insert into public.rpv_portal_events(actor,action,application_id,details)
   values(v_actor::text,'office_archive_assign',a.id,jsonb_build_object('old_contractor',a.contractor_id,'card_id',v_card.id,'contractor_id',v_registered));
 end if;
 return jsonb_build_object('registered',v_registered is not null,'contractor_id',v_registered);
end $$;
revoke all on function rpv_intake_private.assign_supplier(uuid,timestamptz,uuid,text) from public,anon,authenticated;
grant execute on function rpv_intake_private.assign_supplier(uuid,timestamptz,uuid,text) to authenticated;
create function public.rpv_office_assign_supplier(p_application uuid,p_version timestamptz,p_supplier uuid,p_source text)
returns jsonb language sql security invoker set search_path='' as $$
 select rpv_intake_private.assign_supplier(p_application,p_version,p_supplier,p_source);
$$;
revoke all on function public.rpv_office_assign_supplier(uuid,timestamptz,uuid,text) from public,anon,authenticated;
grant execute on function public.rpv_office_assign_supplier(uuid,timestamptz,uuid,text) to authenticated;

-- Read only archive contacts already attached to the requested applications.
-- Do not expose the archive itself or contact history to the Data API.
create function rpv_intake_private.assigned_archive_contacts(p_ids uuid[])
returns table(application_id uuid,card_id uuid,title text,phone text)
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not exists(select 1 from public.admin_users where user_id=auth.uid() and is_active and role in ('owner','admin','dispatcher')) then return; end if;
 if p_ids is null or cardinality(p_ids)>500 then raise exception 'Некоректний перелік заявок.' using errcode='22023'; end if;
 return query select a.id,d.id,coalesce(nullif(l.display_name,''),nullif(d.card_title,''),'Підрядник KeyCRM'),d.phone
 from public.applications a join public.rpv_offline_assignments o on o.application_id=a.id
 join public.rpv_supplier_archive_cards d on d.id=o.card_id
 left join public.rpv_supplier_profile_labels l on l.phone=d.phone
 where a.id=any(p_ids) and a.contractor_id is null and a.status='assigned' and a.contractor_stage='offered';
end $$;
revoke all on function rpv_intake_private.assigned_archive_contacts(uuid[]) from public,anon,authenticated;
grant execute on function rpv_intake_private.assigned_archive_contacts(uuid[]) to authenticated;
create function public.rpv_office_assigned_archives(p_ids uuid[])
returns table(application_id uuid,card_id uuid,title text,phone text)
language sql security invoker set search_path='' as $$
 select * from rpv_intake_private.assigned_archive_contacts(p_ids);
$$;
revoke all on function public.rpv_office_assigned_archives(uuid[]) from public,anon,authenticated;
grant execute on function public.rpv_office_assigned_archives(uuid[]) to authenticated;
