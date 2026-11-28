-- Called by smart-api after authenticating the office session.
create function public.rpv_delete_order_atomic(p_application uuid, p_owner uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  app public.applications%rowtype;
  messages jsonb;
begin
  perform 1 from public.admin_users where user_id = p_owner and role = 'owner' and is_active for share;
  if not found then
    raise exception 'Active owner required' using errcode = '42501';
  end if;
  select * into app from public.applications where id = p_application for update;
  if not found then
    return jsonb_build_object('already_deleted',true,'messages','[]'::jsonb);
  end if;

  perform 1 from public.acts where application_id = p_application for update;
  select coalesce(jsonb_agg(jsonb_build_object('chat_id',chat_id,'message_id',message_id)), '[]'::jsonb)
    into messages from (
      select group_chat_id::text as chat_id, group_message_id as message_id
        from public.acts where application_id = p_application
      union
      select app.telegram_chat_id::text, app.telegram_message_id
    ) msg where chat_id is not null and message_id is not null;

  -- Other attached rows follow the existing foreign keys. A protected
  -- revision or payout prevents this entire transaction from committing.
  delete from public.notifications where application_id = p_application::text;
  delete from public.work_history where application_id = p_application;
  delete from public.bot_sessions where state like '%' || p_application::text || '%';
  delete from public.acts where application_id = p_application;
  delete from public.applications where id = p_application;
  return jsonb_build_object('application_number',app.application_number,'messages',messages);
end;
$$;
revoke all on function public.rpv_delete_order_atomic(uuid,uuid) from public, anon, authenticated;
grant execute on function public.rpv_delete_order_atomic(uuid,uuid) to service_role;
