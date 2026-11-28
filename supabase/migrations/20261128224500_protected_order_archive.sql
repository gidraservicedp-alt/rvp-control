-- Records removal from the operational order list without altering the order
-- or its accounting history when a payout or revision requires retention.
create table public.rpv_order_archives (
  application_id uuid primary key references public.applications(id) on delete cascade,
  archived_by uuid not null,
  archived_at timestamptz not null default now()
);

alter table public.rpv_order_archives enable row level security;
revoke all on public.rpv_order_archives from public, anon, authenticated, service_role;
grant select on public.rpv_order_archives to authenticated;
grant select, insert on public.rpv_order_archives to service_role;

create policy active_office_reads_archives on public.rpv_order_archives
  for select to authenticated using (
    exists (select 1 from public.admin_users au
      where au.user_id = (select auth.uid()) and au.is_active)
  );

create function public.rpv_remove_order_atomic(p_application uuid, p_owner uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  order_number text;
begin
  perform 1 from public.admin_users
    where user_id = p_owner and role = 'owner' and is_active for share;
  if not found then
    raise exception 'Active owner required' using errcode = '42501';
  end if;

  -- Serialize removals with one another and with new references to this order.
  select application_number into order_number from public.applications
    where id = p_application for update;
  if not found then
    return jsonb_build_object('already_deleted', true, 'messages', '[]'::jsonb);
  end if;

  if exists (select 1 from public.rpv_order_archives where application_id = p_application)
     or exists (select 1 from public.rpv_payout_events where application_id = p_application)
     or exists (select 1 from public.rpv_order_revisions where application_id = p_application) then
    insert into public.rpv_order_archives(application_id, archived_by)
      values (p_application, p_owner) on conflict (application_id) do nothing;
    return jsonb_build_object('archived', true, 'application_number', order_number, 'messages', '[]'::jsonb);
  end if;

  return public.rpv_delete_order_atomic(p_application, p_owner);
end;
$$;

revoke all on function public.rpv_remove_order_atomic(uuid, uuid) from public, anon, authenticated;
grant execute on function public.rpv_remove_order_atomic(uuid, uuid) to service_role;
