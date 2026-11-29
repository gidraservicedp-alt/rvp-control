-- One historical KeyCRM order, opened from the office contractor history.
-- Preserve source history and keep unrestricted text/financial values private.
create or replace function public.rpv_archived_order(p_order_no text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  actor_role text;
  order_token text := btrim(p_order_no);
  financial_access boolean;
  h record;
  card_text text;
  manager_note jsonb;
  note jsonb;
  note_qty numeric;
  confirmed_qty numeric;
  order_qty numeric;
  completed boolean;
  services jsonb;
  contractors jsonb;
  sources jsonb := '[]'::jsonb;
  files jsonb;
  report_lines jsonb;
  procurement numeric;
begin
  select role into actor_role from public.admin_users
    where user_id = actor and is_active and role in ('owner', 'admin', 'dispatcher');
  if actor_role is null then raise insufficient_privilege; end if;
  financial_access := actor_role in ('owner', 'admin');
  if order_token is null or char_length(order_token) not between 1 and 80
    or order_token !~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$' then
    raise exception 'Некоректний номер архівного замовлення.' using errcode = '22023';
  end if;
  if not public.rpv_office_archive_allow(actor) then
    return jsonb_build_object('limited', true);
  end if;

  select o.*,
    coalesce(nullif(s.passport_network, ''), nullif(o.buyer, '')) as effective_network,
    coalesce(nullif(s.address, ''), nullif(s.label, ''), nullif(o.source_data->>'Адрес из карточки', '')) as effective_site,
    rvp_private.contractor_region(s.passport_city_code) as effective_region,
    coalesce(rvp_private.contractor_source_date(o.source_data->>'primary_act_date'),
      rvp_private.contractor_source_date(o.source_data->>'report_day'), r.service_day, o.period_date) as effective_day,
    case when rvp_private.contractor_source_date(o.source_data->>'primary_act_date') is not null then 'первинний акт'
      when rvp_private.contractor_source_date(o.source_data->>'report_day') is not null
        then coalesce(nullif(o.source_data->>'report_date_basis', ''), 'дата звіту')
      when r.service_day is not null and r.service_day is distinct from o.period_date then 'дата за перевіркою'
      else 'створення заявки' end as effective_date_basis,
    coalesce(case when o.confirmed_pumped_m3 > 0 then o.confirmed_pumped_m3 end,
      case when r.rpv_qty > 0 then r.rpv_qty end) as approved_qty
    into h
    from public.rpv_keycrm_included_orders o
    left join public.rpv_customer_sites s on s.id = o.site_id
    left join public.rpv_keycrm_owner_review_20261127 r on r.source_key = o.source_key
    where o.source_key = order_token;
  if not found then return jsonb_build_object('not_found', true); end if;

  completed := h.status in ('ВЫПОЛНЕН', 'ЗАМОВЛЕННЯ ВИКОНАНЕ', 'АКТ ПІДПИСАНИЙ_', 'ОПЛАЧЕН ЗАКАЗЧИКОМ');
  select string_agg(c.source_data->>'Текст карточки при просмотре', E'\n' order by c.source_key)
    into card_text from public.rpv_keycrm_history c
    where c.kind = 'card' and c.order_no = order_token
      and nullif(btrim(c.source_data->>'Текст карточки при просмотре'), '') is not null;
  manager_note := rvp_private.contractor_note_volume(h.source_data->>'Комментарий менеджера');
  note := case when manager_note->>'qty' is not null
      or coalesce((manager_note->>'review')::boolean, false) then manager_note
    else coalesce(rvp_private.contractor_note_volume(card_text), manager_note) end;
  note_qty := (note->>'qty')::numeric;
  confirmed_qty := case when completed and h.approved_qty > 0 then h.approved_qty end;
  order_qty := case when completed then coalesce(confirmed_qty, note_qty) end;

  -- Report service quantities retain their own units and source. They never
  -- become actual RPV volume. Item lines are a fallback only without a report.
  report_lines := case when jsonb_typeof(h.source_data->'report_services') = 'array'
    then h.source_data->'report_services' else '[]'::jsonb end;
  if jsonb_array_length(report_lines) = 0 then
    select coalesce(jsonb_agg(jsonb_build_array(
      coalesce(nullif(i.item_name, ''), nullif(i.source_data->>'Услуга CRM', '')),
      coalesce(nullif(i.unit, ''), nullif(i.source_data->>'Ед.', '')),
      i.quantity, 'позиція CRM') order by i.source_key), '[]'::jsonb)
      into report_lines from public.rpv_keycrm_history i
      where i.kind = 'item' and i.order_no = order_token
        and coalesce(nullif(i.item_name, ''), nullif(i.source_data->>'Услуга CRM', '')) is not null;
  end if;
  with raw_lines as (
    select v.line, v.seq,
      case when lower(v.line->>0) ~ '(розмив|розмиван|размыв|размыван)' then 'Гідродинамічне розмивання'
        when lower(v.line->>0) ~ '(прочист|прочищ)' then 'Прочищення'
        when lower(v.line->>0) ~ '(жир)' then 'Жир · відкачування й очищення'
        when lower(v.line->>0) ~ '(rpv|рпв|відкач|откач|викач|выкач|асеніз|ассениз)' then 'РПВ'
        else btrim(v.line->>0) end as service,
      case lower(btrim(v.line->>1)) when 'м3' then 'м³' when 'm3' then 'м³' when 'м³' then 'м³'
        when 'м' then 'м' when 'пог. м' then 'пог. м' when 'м.п' then 'м.п'
        when 'послуга' then 'послуга' when 'послуги' then 'послуга' when 'послуг' then 'послуга'
        when 'шт' then 'шт.' when 'шт.' then 'шт.' when 'колодязі' then 'колодязі' end as source_unit,
      case when jsonb_typeof(v.line->2) is distinct from 'number' then null
        when (v.line->>2)::numeric > 0 then (v.line->>2)::numeric end as source_qty
    from jsonb_array_elements(report_lines) with ordinality as v(line, seq)
    where jsonb_typeof(v.line) = 'array' and nullif(btrim(v.line->>0), '') is not null
  ), typed_lines as (
    select seq,
      case when service = 'Жир · розмивання' then 'Гідродинамічне розмивання' else service end as service,
      case when service in ('РПВ', 'Жир · відкачування й очищення') then 'м³'
        when service = 'Прочищення' then 'пог. м'
        when service in ('Жир · розмивання', 'Гідродинамічне розмивання') then 'послуга'
        else source_unit end as unit,
      case when source_unit is null then null
        when service in ('РПВ', 'Жир · відкачування й очищення') and source_unit <> 'м³' then null
        when service = 'Прочищення' and source_unit not in ('м', 'пог. м', 'м.п') then null
        when service in ('Жир · розмивання', 'Гідродинамічне розмивання') and source_unit <> 'послуга' then null
        else source_qty end as qty,
      case when line->>3 in ('первинний акт', 'позиція CRM', 'опис заявки', 'перевірка власника', 'коментар менеджера')
        then line->>3 else 'архів CRM' end as evidence
    from raw_lines
  ) select coalesce(jsonb_agg(jsonb_build_object('service', service, 'qty', qty,
      'unit', unit, 'evidence', evidence) order by seq), '[]'::jsonb)
    into services from typed_lines;

  with links as (
    select e.phone, bool_or(e.assigned) as assigned,
      (array_agg(e.assignment_basis order by case e.assignment_basis
        when 'order_item' then 1 when 'manager_comment' then 2 when 'client_card' then 3 else 4 end))[1] as assignment_basis
    from rvp_private.contractor_archive_evidence e
    where e.order_no = order_token and e.phone is not null group by e.phone
  ), named as (
    select e.*, coalesce(nullif(btrim(l.display_name), ''), w.name, c.name, 'Підрядник') as name
    from links e left join public.rpv_supplier_profile_labels l on l.phone = e.phone
    left join lateral (
      select nullif(btrim(concat_ws(' ', first_name, last_name)), '') as name
      from public.contractors where public.rpv_archive_phone(phone) = e.phone order by id limit 1
    ) w on true
    left join lateral (
      select nullif(btrim(card_title), '') as name from public.rpv_supplier_archive_cards
      where public.rpv_archive_phone(phone) = e.phone and card_title ~ '[[:alpha:]]' order by id limit 1
    ) c on true
  ) select coalesce(jsonb_agg(jsonb_build_object('name', name, 'phone', phone,
      'assigned', assigned, 'assignment_basis', assignment_basis)
      order by assigned desc, lower(name), phone), '[]'::jsonb)
    into contractors from named;

  if financial_access then
    select coalesce(jsonb_agg(jsonb_build_object('label', label, 'text', value) order by seq), '[]'::jsonb)
      into sources from (values
        (1, 'Коментар менеджера', h.source_data->>'Комментарий менеджера'),
        (2, 'Деталізація CRM', h.source_data->>'Детализация'),
        (3, 'Збережена картка CRM', card_text)
      ) raw_sources(seq, label, value) where nullif(btrim(value), '') is not null;
    select sum(case when jsonb_typeof(i.source_data->'Цена закупки CRM, грн') = 'number'
      then case when (i.source_data->>'Цена закупки CRM, грн')::numeric > 0
        then i.quantity * (i.source_data->>'Цена закупки CRM, грн')::numeric end end)
      into procurement from public.rpv_keycrm_history i
      where i.kind = 'item' and i.order_no = order_token and i.quantity > 0;
  end if;

  with names as (
    select h.source_data->>'primary_act_file' as name where jsonb_typeof(h.source_data->'primary_act_file') = 'string'
    union select h.source_data->>'reviewed_primary_act_file' where jsonb_typeof(h.source_data->'reviewed_primary_act_file') = 'string'
    union select f.value #>> '{}' from jsonb_array_elements(case
      when jsonb_typeof(h.source_data->'attachment_names') = 'array'
        then h.source_data->'attachment_names' else '[]'::jsonb end) f(value)
      where jsonb_typeof(f.value) = 'string'
    union select f.value #>> '{}' from jsonb_array_elements(case
      when jsonb_typeof(h.source_data->'reviewed_crm_files') = 'array'
        then h.source_data->'reviewed_crm_files' else '[]'::jsonb end) f(value)
      where jsonb_typeof(f.value) = 'string'
  ) select coalesce(jsonb_agg(name order by name), '[]'::jsonb) into files from names
    where nullif(btrim(name), '') is not null and name !~ '^[[:alpha:]][[:alnum:]+.-]*:';

  return jsonb_build_object(
    'order_no', h.source_key, 'status', h.status, 'completed', coalesce(completed, false),
    'day', h.effective_day, 'date_basis', h.effective_date_basis, 'created_day', h.period_date,
    'network', h.effective_network, 'azk_code', h.azk_code, 'site_id', h.site_id,
    'site', h.effective_site, 'region', h.effective_region,
    'rpv_confirmed_m3', confirmed_qty,
    'rpv_note_m3', case when completed and confirmed_qty is null then note_qty end,
    'rpv_order_m3', order_qty,
    'volume_basis', case when confirmed_qty > 0 then 'confirmed' when order_qty > 0 then 'comment' end,
    'volume_note', note->>'excerpt',
    'volume_review', coalesce((note->>'review')::boolean, false)
      or coalesce(h.approved_qty > 0 and note_qty > 0 and h.approved_qty <> note_qty, false),
    'financial_access', financial_access, 'services', services, 'contractors', contractors,
    'sources', sources, 'files', files,
    'finance', case when financial_access then jsonb_build_object(
      'customer_total_uah', h.amount_uah, 'crm_procurement_uah', procurement,
      'payment_state', 'unknown') end
  );
end;
$$;
revoke all on function public.rpv_archived_order(text) from public, anon;
grant execute on function public.rpv_archived_order(text) to authenticated;
