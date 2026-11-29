-- Historic managers appended the contractor's phone to the forwarded request.
-- Derive assignments and order volumes with source evidence; retain raw history.
create or replace function rvp_private.contractor_text_phones(raw text)
returns table(phone text) language sql immutable strict set search_path = '' as $$
  select distinct public.rpv_archive_phone(m[1])
  from regexp_matches(raw,
    '(?:^|[^0-9])((?:\+?[[:blank:]]*38[[:blank:]().-]*)?0(?:[[:blank:]().-]*[0-9]){9})(?![0-9])', 'g') m
  where public.rpv_archive_phone(m[1]) is not null
$$;
revoke all on function rvp_private.contractor_text_phones(text) from public, anon, authenticated;

create or replace view rvp_private.contractor_archive_evidence as
with known_phones as materialized (
  select public.rpv_archive_phone(phone) as phone from public.rpv_supplier_archive_cards
  union select public.rpv_archive_phone(phone) from public.contractors
  union select public.rpv_archive_phone(supplier_phone) from public.rpv_keycrm_history where kind = 'supplier'
), structured as (
  select v.order_no, public.rpv_archive_phone(v.supplier_phone) as phone
  from public.rpv_keycrm_contractor_visits v where v.evidence = 'order_item'
  union
  select h.order_no, public.rpv_archive_phone(h.supplier_phone)
  from public.rpv_keycrm_history h where h.kind = 'item'
  union
  select h.source_key, public.rpv_archive_phone(p.value)
  from public.rpv_keycrm_included_orders h
  cross join lateral jsonb_array_elements_text(case
    when jsonb_typeof(h.source_data->'verified_item_supplier_phones') = 'array'
    then h.source_data->'verified_item_supplier_phones' else '[]'::jsonb end) p(value)
), comment_phones as (
  select v.order_no, public.rpv_archive_phone(v.supplier_phone) as phone
  from public.rpv_keycrm_contractor_visits v where v.evidence is distinct from 'order_item'
  union
  select h.source_key, p.phone from public.rpv_keycrm_included_orders h
  cross join lateral rvp_private.contractor_text_phones(h.source_data->>'Комментарий менеджера') p
  union
  select h.source_key, public.rpv_archive_phone(p.value)
  from public.rpv_keycrm_included_orders h
  cross join lateral jsonb_array_elements_text(case
    when jsonb_typeof(h.source_data->'supplier_directory_phone_matches') = 'array'
    then h.source_data->'supplier_directory_phone_matches' else '[]'::jsonb end) p(value)
), card_phones as (
  select h.order_no, p.phone from public.rpv_keycrm_history h
  cross join lateral rvp_private.contractor_text_phones(h.source_data->>'Текст карточки при просмотре') p
  where h.kind = 'card'
), candidates as (
  select order_no, phone, 'order_item'::text as basis from structured where phone is not null
  union all
  select p.order_no, p.phone, 'manager_comment' from comment_phones p join known_phones k using (phone)
  union all
  select p.order_no, p.phone, 'client_card' from card_phones p join known_phones k using (phone)
), combined as (
  select c.order_no, c.phone, bool_or(c.basis = 'order_item') as has_item,
    bool_or(c.basis = 'manager_comment') as has_comment
  from candidates c join public.rpv_keycrm_included_orders h on h.source_key = c.order_no
  group by c.order_no, c.phone
), priority as (
  select c.*, bool_or(has_item) over (partition by order_no) as order_has_item,
    bool_or(has_comment) over (partition by order_no) as order_has_comment
  from combined c
)
select order_no, phone, (has_item or (not order_has_item and (has_comment or not order_has_comment))) as assigned,
  case when has_item then 'order_item' when order_has_item then 'conflict'
    when has_comment then 'manager_comment' when order_has_comment then 'conflict'
    else 'client_card' end as assignment_basis
from priority;
revoke all on rvp_private.contractor_archive_evidence from public, anon, authenticated;
grant select on rvp_private.contractor_archive_evidence to service_role;
grant execute on function rvp_private.contractor_text_phones(text) to service_role;

-- Keep contractor cards and directory job counts consistent with statistics.
create or replace view public.rpv_supplier_archived_jobs with (security_invoker = true) as
  select order_no, phone, assigned from rvp_private.contractor_archive_evidence;
-- Parse only an explicitly stated order volume. This is not evidence of work performed.
-- The excerpt is normalized, so no contact details, customer text or prices escape.
create or replace function rvp_private.contractor_note_volume(raw text)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  body text;
  line text;
  cleaned text;
  unit_rx constant text := '(?:[мm][[:blank:]]*(?:\^[[:blank:]]*)?3|куб(?:ометр(?:а|и|ы|ів|ов)?|ів|ов|а|и|ы)?)';
  number_rx constant text := '[0-9]+(?:[.,][0-9]+)?';
  other_rx constant text := '(жир|мул|прочист|прочищ|розмив|размыв|розм[[:blank:]]*жир|разм[[:blank:]]*жир|гідродинам|гидродинам|гідропром|гидропром)';
  candidate text[];
  quantities numeric[] := array[]::numeric[];
  value numeric;
  line_quantities numeric[];
  is_rpv boolean;
  explicit_rpv boolean := false;
  mixed_services boolean;
  ignored_other boolean := false;
  needs_review boolean := false;
  dated_lines integer := 0;
  monthly_total boolean;
begin
  if raw is null or btrim(raw) = '' then
    return jsonb_build_object('qty', null, 'excerpt', null, 'review', false);
  end if;

  body := replace(replace(lower(raw), '³', '3'), chr(160), ' ');
  -- Telephone digits must not become a quantity or a numeric range.
  body := regexp_replace(body,
    '(?<![0-9])(?:\+?[[:blank:]]*38[[:blank:]().-]*)?0(?:[[:blank:]().-]*[0-9]){9}(?![0-9])',
    '[телефон]', 'g');
  mixed_services := body ~ other_rx;
  monthly_total := body ~ '(за[[:blank:]]+(січ|лют|берез|квіт|трав|черв|лип|серп|верес|жовт|листоп|груд|январ|феврал|март|апрел|май|июн|июл|август|сент|октябр|ноябр|декабр|місяц|месяц))';

  for line in select regexp_split_to_table(body, E'[\\n\\r;]+') loop
    cleaned := line;
    -- A unit-price expression is not one cubic metre of work. Remove the tariff
    -- expression, rather than its entire line, to preserve a nearby order quantity.
    cleaned := regexp_replace(cleaned,
      '(?<![0-9.,])1[[:blank:]]*' || unit_rx ||
      '[[:blank:]]*(?:(?:рпв|rpv|жир(?:а|у)?|розм[[:blank:]]*жир)[[:blank:]]*)?[-–—=:][[:blank:]]*' || number_rx,
      '[тариф]', 'g');
    cleaned := regexp_replace(cleaned,
      '(?<![0-9.,])1[[:blank:]]*' || unit_rx ||
      '[[:blank:]]*[-–—=:][[:blank:]]*(?:рпв|rpv|жир(?:а|у)?|розм[[:blank:]]*жир)[[:blank:]]*[-–—=:][[:blank:]]*' || number_rx,
      '[тариф]', 'g');
    cleaned := regexp_replace(cleaned,
      '(?<![0-9.,])1[[:blank:]]*' || unit_rx ||
      '[[:blank:]]*(?:за[[:blank:]]*)?' || number_rx || '[[:blank:]]*(?:грн|uah|₴)',
      '[тариф]', 'g');
    cleaned := regexp_replace(cleaned,
      number_rx || '[[:blank:]]*(?:грн\.?|uah|₴)[[:blank:]]*(?:/|за)[[:blank:]]*(?:1[[:blank:]]*)?' || unit_rx,
      '[тариф]', 'g');

    line_quantities := array[]::numeric[];
    for candidate in select regexp_matches(cleaned,
      '(?<![0-9.,/])(' || number_rx || ')[[:blank:]]*' || unit_rx || '(?![[:alpha:]0-9])', 'g') loop
      if char_length(candidate[1]) > 30 then needs_review := true; continue; end if;
      value := replace(candidate[1], ',', '.')::numeric;
      line_quantities := array_append(line_quantities, value);
    end loop;
    for candidate in select regexp_matches(cleaned,
      '(?<![[:alnum:]/])' || unit_rx || '[[:blank:]]*[-–—:=]?[[:blank:]]*(' || number_rx || ')(?![0-9.,])', 'g') loop
      if char_length(candidate[1]) > 30 then needs_review := true; continue; end if;
      value := replace(candidate[1], ',', '.')::numeric;
      line_quantities := array_append(line_quantities, value);
    end loop;
    if cardinality(line_quantities) = 0 then continue; end if;

    is_rpv := cleaned ~ '(рпв|rpv)';
    -- For mixed services a separate, explicit RPV quantity is required. Grease
    -- and washing quantities never become RPV merely because they use m3.
    if mixed_services and not is_rpv then
      ignored_other := true;
      continue;
    end if;
    if (is_rpv and cleaned ~ other_rx) or monthly_total then
      needs_review := true;
      continue;
    end if;

    if cleaned ~ (number_rx || '[[:blank:]]*[-–—][[:blank:]]*' || number_rx || '[[:blank:]]*' || unit_rx)
      or cleaned ~ ('(?:^|[^[:alpha:]])(?:до|від|от|по)[[:blank:]]*' || number_rx || '[[:blank:]]*' || unit_rx)
      or cleaned ~ ('[<>≤≥][[:blank:]]*' || number_rx || '[[:blank:]]*' || unit_rx)
      or cleaned ~ '(приблиз|приблизи|орієнтов|ориентиров|близько|около|порядка|щонаймен|не[[:blank:]]*більш|не[[:blank:]]*менш|~|≈)'
      or cleaned ~ '(ємніст|ємкост|емкост|місткіст|вміщ|вмещ|вместим|цистерн|бак[[:blank:]]|септик[[:blank:]]+(на|об))'
      or cleaned ~ 'об.{0,3}[еє]м[[:blank:]]+(септик|ям|камер|резервуар)'
      or cleaned ~ '(?:[2-9]|[1-9][0-9]+)[[:blank:]]*(рейс|ходк|виїзд|выезд|машин|шт)'
      or cleaned ~ '[*×][[:blank:]]*[0-9]'
      or cleaned ~ '[0-9][[:blank:]]*[xх][[:blank:]]*[0-9]'
    then
      needs_review := true;
      continue;
    end if;

    -- Several separately dated entries can be a history or monthly total even
    -- when their individual quantities happen to repeat.
    if cleaned ~ '(?:[0-9]{4}[./-][0-9]{1,2}[./-][0-9]{1,2}|[0-9]{1,2}[./-][0-9]{1,2}[./-][0-9]{2,4}|[0-9]{2}-[0-9]{2}|[0-9]{1,2}[./][0-9]{2}[[:blank:]]*[:–—-])' then
      dated_lines := dated_lines + 1;
    end if;
    explicit_rpv := explicit_rpv or is_rpv;
    foreach value in array line_quantities loop
      if value <= 0 then
        needs_review := true;
      elsif not (value = any(quantities)) then
        quantities := array_append(quantities, value);
      end if;
    end loop;
  end loop;

  needs_review := needs_review or cardinality(quantities) > 1 or dated_lines > 1
    or (cardinality(quantities) = 0 and ignored_other);
  if needs_review or cardinality(quantities) <> 1 then
    return jsonb_build_object('qty', null, 'excerpt', null, 'review', needs_review);
  end if;
  return jsonb_build_object('qty', quantities[1],
    'excerpt', (case when explicit_rpv then 'РПВ ' else 'Обсяг ' end) || quantities[1]::text || ' м³',
    'review', false);
end;
$$;
revoke all on function rvp_private.contractor_note_volume(text) from public, anon, authenticated;

-- BEGIN OVERVIEW REPLACEMENT
create or replace function public.rpv_contractor_overview(
  p_from date default null,
  p_to date default null,
  p_query text default '',
  p_page integer default 0,
  p_view text default 'groups',
  p_contractor text default null,
  p_network text default null,
  p_region text default null,
  p_service text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  actor_role text;
  financial_access boolean;
  term text := lower(btrim(coalesce(p_query, '')));
  digits text := regexp_replace(term, '[^0-9]', '', 'g');
  numeric_query boolean := term ~ '^[0-9()+ .-]+$';
  network_filter text := nullif(btrim(p_network), '');
  region_filter text := coalesce(rvp_private.contractor_region(p_region), nullif(btrim(p_region), ''));
  service_filter text := nullif(btrim(p_service), '');
  contractor_filter text := nullif(btrim(p_contractor), '');
  work_filter boolean;
  result jsonb;
  empty_metrics jsonb := jsonb_build_object(
    'rpv_m3', null, 'rpv_order_m3', null, 'rpv_note_m3', null,
    'comment_assigned_orders', 0, 'volume_review_orders', 0, 'grease_m3', null, 'cleaning_m', null, 'washing_services', null,
    'upg_billable_m3', null, 'crm_procurement_uah', null,
    'native_accrued_uah', null, 'native_paid_uah', null, 'native_debt_uah', null,
    'missing_quantity_orders', 0, 'unallocated_orders', 0,
    'unknown_payment_orders', 0, 'missing_amount_orders', 0
  );
begin
  select role into actor_role from public.admin_users
    where user_id = actor and is_active and role in ('owner', 'admin', 'dispatcher');
  if actor_role is null then raise insufficient_privilege; end if;
  financial_access := actor_role in ('owner', 'admin');
  if length(term) > 80 or length(contractor_filter) > 150
    or length(network_filter) > 120 or length(region_filter) > 120
    or p_view is null or p_view not in ('groups', 'orders', 'mentions')
    or p_page is null or p_page not between 0 and 99999 or p_from > p_to
    or (service_filter is not null and service_filter not in ('rpv', 'grease', 'cleaning', 'washing', 'other')) then
    raise exception 'Некоректний запит статистики підрядників.' using errcode = '22023';
  end if;
  if not public.rpv_office_archive_allow(actor) then
    return jsonb_build_object('limited', true);
  end if;
  work_filter := p_from is not null or p_to is not null or network_filter is not null
    or region_filter is not null or service_filter is not null;

  with workers as materialized (
    select c.*, public.rpv_archive_phone(c.phone) as normalized_phone,
      coalesce(public.rpv_archive_phone(c.phone), 'rpv:' || c.id::text) as identity_key
    from public.contractors c
  ), archive_cards as materialized (
    select d.*, public.rpv_archive_phone(d.phone) as normalized_phone,
      coalesce(public.rpv_archive_phone(d.phone), 'crm:' || d.id::text) as identity_key
    from public.rpv_supplier_archive_cards d
  ), archive_links as materialized (
    select j.order_no, j.phone, j.assigned, j.assignment_basis,
      count(*) filter (where j.assigned) over (partition by j.order_no) as supplier_count
    from rvp_private.contractor_archive_evidence j
  ), raw_contacts as (
    select d.identity_key, d.normalized_phone as phone, d.id as card_id, null::uuid as worker_id,
      null::text as worker_name,
      case when d.card_title ~ '[[:alpha:]]' then nullif(btrim(d.card_title), '') end as archive_name,
      d.office_note as note, null::text as region, 'keycrm'::text as source
    from archive_cards d
    union all
    select c.identity_key, c.normalized_phone, null, c.id,
      nullif(btrim(concat_ws(' ', c.first_name, c.last_name)), ''), null,
      null, rvp_private.contractor_region(c.region_code, c.region_name), 'rpv'
    from workers c
    union all
    select distinct j.phone, j.phone, null::uuid, null::uuid, null::text, null::text, null::text, null::text, 'keycrm'::text
    from archive_links j where j.phone is not null
  ), grouped_contacts as (
    select identity_key, max(phone) as phone,
      (array_agg(card_id order by card_id) filter (where card_id is not null))[1] as card_id,
      (array_agg(worker_id order by worker_id) filter (where worker_id is not null))[1] as worker_id,
      (array_agg(worker_name order by worker_id) filter (where worker_name is not null))[1] as worker_name,
      (array_agg(archive_name order by card_id) filter (where archive_name is not null))[1] as archive_name,
      string_agg(distinct note, ' ') as note,
      array_agg(distinct region order by region) filter (where region is not null) as regions,
      array_agg(distinct source order by source) as sources
    from raw_contacts group by identity_key
  ), contacts as materialized (
    select g.*,
      coalesce(g.card_id::text, g.worker_id::text, 'contact:' || md5(g.identity_key)) as contractor_key,
      coalesce(nullif(btrim(l.display_name), ''), g.worker_name, g.archive_name, 'Підрядник') as contractor,
      coalesce(l.tags, '{}'::text[]) as tags
    from grouped_contacts g left join public.rpv_supplier_profile_labels l on l.phone = g.phone
  ), card_note_sources as materialized (
    select h.order_no, string_agg(h.source_data->>'Текст карточки при просмотре', E'\n' order by h.source_key) as note_text
    from public.rpv_keycrm_history h
    where h.kind = 'card' and nullif(btrim(h.source_data->>'Текст карточки при просмотре'), '') is not null
    group by h.order_no
  ), crm_base as materialized (
    select 'keycrm:' || h.source_key as order_key, h.source_key as order_no,
      h.site_id, h.source_data, h.status, h.azk_code,
      coalesce(nullif(s.passport_network, ''), nullif(h.buyer, '')) as network,
      rvp_private.contractor_region(s.passport_city_code) as region,
      coalesce(nullif(s.address, ''), nullif(s.label, ''), nullif(h.source_data->>'Адрес из карточки', '')) as site,
      coalesce(rvp_private.contractor_source_date(h.source_data->>'primary_act_date'),
        rvp_private.contractor_source_date(h.source_data->>'report_day'), r.service_day, h.period_date) as day,
      case when rvp_private.contractor_source_date(h.source_data->>'primary_act_date') is not null then 'первинний акт'
        when rvp_private.contractor_source_date(h.source_data->>'report_day') is not null
          then coalesce(nullif(h.source_data->>'report_date_basis', ''), 'дата звіту')
        when r.service_day is not null and r.service_day is distinct from h.period_date then 'дата за перевіркою'
        else 'створення заявки' end as date_basis,
      coalesce(case when h.confirmed_pumped_m3 > 0 then h.confirmed_pumped_m3 end,
        case when r.rpv_qty > 0 then r.rpv_qty end) as approved_qty,
      h.status in ('ВЫПОЛНЕН', 'ЗАМОВЛЕННЯ ВИКОНАНЕ', 'АКТ ПІДПИСАНИЙ_', 'ОПЛАЧЕН ЗАКАЗЧИКОМ') as completed,
      h.buyer, (n.note->>'qty')::numeric as note_qty, n.note->>'excerpt' as note_excerpt,
      coalesce((n.note->>'review')::boolean, false) as note_review
    from public.rpv_keycrm_included_orders h
    left join public.rpv_keycrm_owner_review_20261127 r on r.source_key = h.source_key
    left join public.rpv_customer_sites s on s.id = h.site_id
    left join card_note_sources cn on cn.order_no = h.source_key
    cross join lateral (select rvp_private.contractor_note_volume(
      h.source_data->>'Комментарий менеджера') as note) mn
    cross join lateral (select case when (mn.note->>'qty') is not null
      or coalesce((mn.note->>'review')::boolean, false) then mn.note
      else coalesce(rvp_private.contractor_note_volume(cn.note_text), mn.note) end as note) n
  ), crm_lines as materialized (
    select h.order_key, v.seq,
      case when v.line->>0 = 'Жир · розмивання' then 'Гідродинамічне розмивання' else v.line->>0 end as service,
      case v.line->>0 when 'РПВ' then 'rpv'
        when 'Жир · відкачування й очищення' then 'grease'
        when 'Прочищення' then 'cleaning'
        when 'Жир · розмивання' then 'washing'
        when 'Гідродинамічне розмивання' then 'washing'
        else 'other' end as category,
      case v.line->>0 when 'Прочищення' then 'пог. м'
        when 'Жир · розмивання' then 'послуга' when 'Гідродинамічне розмивання' then 'послуга'
        when 'Жир · відкачування й очищення' then 'м³'
        else nullif(v.line->>1, '') end as unit,
      case when jsonb_typeof(v.line->2) <> 'number' then null
        when (v.line->>2)::numeric <= 0 then null
        when v.line->>0 in ('РПВ', 'Жир · відкачування й очищення') and coalesce(v.line->>1, '') <> 'м³' then null
        when v.line->>0 = 'Прочищення' and coalesce(v.line->>1, '') not in ('м', 'пог. м', 'м.п') then null
        when v.line->>0 in ('Жир · розмивання', 'Гідродинамічне розмивання')
          and lower(coalesce(v.line->>1, '')) not in ('послуга', 'послуги', 'послуг') then null
        else (v.line->>2)::numeric end as qty,
      nullif(v.line->>3, '') as evidence
    from crm_base h cross join lateral jsonb_array_elements(
      case when jsonb_typeof(h.source_data->'report_services') = 'array'
        then h.source_data->'report_services' else '[]'::jsonb end
    ) with ordinality as v(line, seq)
    where nullif(v.line->>0, '') is not null
  ), crm_service_totals as materialized (
    select l.order_key, array_agg(distinct l.category order by l.category) as categories,
      jsonb_agg(jsonb_build_object('service', l.service, 'unit', l.unit, 'qty', l.qty, 'evidence', l.evidence) order by l.seq) as services,
      jsonb_agg(jsonb_build_array(l.service, l.unit, l.qty, l.evidence) order by l.seq)
        filter (where l.qty is not null) as billable_source,
      sum(l.qty) filter (where l.category = 'grease') as grease_m3,
      sum(l.qty) filter (where l.category = 'cleaning') as cleaning_m,
      sum(l.qty) filter (where l.category = 'washing') as washing_services,
      bool_or(l.category <> 'rpv' and l.qty is null) as missing_non_rpv_quantity
    from crm_lines l group by l.order_key
  ), crm_services as materialized (
    select h.*,
      case when h.approved_qty > 0 or h.note_qty > 0
        then coalesce(l.categories, '{}'::text[]) || array['rpv']
        else coalesce(l.categories, array['other']) end as categories,
      coalesce(l.services, '[]'::jsonb) as services,
      coalesce(l.billable_source, '[]'::jsonb) as billable_source,
      l.grease_m3, l.cleaning_m, l.washing_services,
      coalesce(l.missing_non_rpv_quantity, coalesce(h.approved_qty, h.note_qty, 0) <= 0)
        or (coalesce('rpv' = any(l.categories), false) and coalesce(h.approved_qty, h.note_qty, 0) <= 0) as missing_quantity
    from crm_base h left join crm_service_totals l using (order_key)
  ), native_base as materialized (
    select 'rpv:' || a.id::text as order_key, a.id as application_id,
      coalesce(nullif(a.application_number, ''), a.id::text) as order_no,
      coalesce(w.identity_key, d.identity_key) as identity_key,
      a.customer_site_id as site_id, a.status, a.actual_volume, a.azk_code,
      nullif(s.passport_network, '') as network,
      coalesce(rvp_private.contractor_region(s.passport_city_code), rvp_private.contractor_region(w.region_code, w.region_name)) as region,
      coalesce(nullif(s.address, ''), nullif(a.address, ''), nullif(s.label, ''), nullif(a.title, '')) as site,
      coalesce(sr.work_date, (a.payout_accrued_at at time zone 'Europe/Kyiv')::date,
        (a.scheduled_at at time zone 'Europe/Kyiv')::date, (a.created_at at time zone 'Europe/Kyiv')::date) as day,
      case when sr.work_date is not null then 'підтверджений звіт'
        when a.payout_accrued_at is not null then 'прийняття роботи'
        when a.scheduled_at is not null then 'запланована дата' else 'створення заявки' end as date_basis,
      a.status = 'completed' as completed,
      case when lower(concat_ws(' ', a.title, a.description)) ~ '(розмив|розмиван|размыв|размыван)' then 'washing'
        when lower(concat_ws(' ', a.title, a.description)) ~ '(прочист|прочищ)' then 'cleaning'
        when lower(concat_ws(' ', a.title, a.description)) ~ '(жир)' then 'grease'
        when lower(concat_ws(' ', a.title, a.description)) ~ '(rpv|рпв|відкач|откач|викач|выкач|асеніз|ассениз)' then 'rpv'
        else 'other' end as category,
      f.amount as finance_amount, f.debt as finance_debt, f.payout_status as finance_status,
      coalesce(f.needs_amount, a.status = 'completed' and f.amount is null) as needs_amount
    from public.applications a
    left join workers w on w.id = a.contractor_id
    left join public.rpv_offline_assignments off on off.application_id = a.id and a.contractor_id is null
    left join archive_cards d on d.id = off.card_id
    left join public.rpv_customer_sites s on s.id = a.customer_site_id
    left join public.rpv_service_reports sr on sr.application_id = a.id and sr.state = 'approved'
    left join public.rpv_finance_entries f on f.id = a.id
    where a.status is distinct from 'cancelled'
  ), order_scope as materialized (
    select order_key, day, network, region, categories from crm_services
    union all
    select order_key, day, network, region, array[category] from native_base
  ), eligible_orders as materialized (
    select * from order_scope where (p_from is null or day >= p_from) and (p_to is null or day <= p_to)
      and (network_filter is null or lower(network) = lower(network_filter))
      and (region_filter is null or lower(region) = lower(region_filter))
      and (service_filter is null or service_filter = any(categories))
  ), item_costs as materialized (
    select i.order_no, public.rpv_archive_phone(i.supplier_phone) as phone, i.quantity,
      case when jsonb_typeof(i.source_data->'Цена закупки CRM, грн') = 'number'
        then (i.source_data->>'Цена закупки CRM, грн')::numeric end as unit_cost
    from public.rpv_keycrm_history i
    join eligible_orders e on e.order_key = 'keycrm:' || i.order_no
    where i.kind = 'item' and public.rpv_archive_phone(i.supplier_phone) is not null
  ), item_procurement as materialized (
    select order_no, phone,
      round(sum(case when quantity > 0 and unit_cost > 0 then quantity * unit_cost end), 2) as amount,
      bool_or(coalesce(quantity, 0) <= 0 or coalesce(unit_cost, 0) <= 0) as incomplete
    from item_costs group by order_no, phone
  ), crm_rows as (
    select h.order_key, 'keycrm'::text as source, h.order_no,
      null::uuid as application_id, h.site_id, c.contractor_key, c.contractor,
      case when j.assigned then 'assigned' else 'comment' end as evidence, j.assignment_basis,
      h.day, h.date_basis, h.status, (h.completed and j.assigned) as completed,
      h.network, h.region, h.site, h.azk_code,
      case when not j.assigned then '[]'::jsonb
        when j.supplier_count = 1 then h.services
        else coalesce((select jsonb_agg(line || jsonb_build_object('qty', null,
          'evidence', 'Послуга заявки · обсяг між підрядниками не розподілено'))
          from jsonb_array_elements(h.services) line), '[]'::jsonb) end as services,
      case when j.assigned and j.supplier_count = 1 and h.completed and h.approved_qty > 0 then h.approved_qty end as rpv_confirmed_m3,
      case when j.assigned and j.supplier_count = 1 and h.completed
        then coalesce(case when h.approved_qty > 0 then h.approved_qty end, h.note_qty) end as rpv_order_m3,
      case when j.assigned and j.supplier_count = 1 and h.completed and coalesce(h.approved_qty, 0) <= 0
        then h.note_qty end as rpv_note_m3,
      case when j.assigned and j.supplier_count = 1 and h.completed
        then case when h.approved_qty > 0 then 'confirmed' when h.note_qty > 0 then 'comment' end end as volume_basis,
      h.note_excerpt as volume_note,
      (h.note_review or coalesce(h.approved_qty > 0 and h.note_qty > 0 and h.approved_qty <> h.note_qty, false)) as volume_review,
      case when j.assigned and j.supplier_count = 1 and h.completed
        then public.rpv_archive_upg_rpv(h.buyer, h.status,
          case when h.approved_qty > 0 then h.approved_qty end,
          jsonb_build_object('report_services', h.billable_source)) end as upg_billable_m3,
      case when j.assigned then p.amount end as crm_procurement_uah,
      null::numeric as native_accrued_uah, null::numeric as native_paid_uah, null::numeric as native_debt_uah,
      case when not h.completed then 'not_completed' else 'unknown' end as payment_state,
      (j.assigned and j.supplier_count > 1) as quantity_unallocated,
      case when j.assigned and j.supplier_count = 1 and h.completed then h.grease_m3 end as grease_m3,
      case when j.assigned and j.supplier_count = 1 and h.completed then h.cleaning_m end as cleaning_m,
      case when j.assigned and j.supplier_count = 1 and h.completed then h.washing_services end as washing_services,
      (h.completed and j.assigned and (h.missing_quantity or j.supplier_count > 1)) as missing_quantity,
      (h.completed and j.assigned and coalesce(p.incomplete, true)) as missing_amount
    from crm_services h join eligible_orders e using (order_key)
    join archive_links j on j.order_no = h.order_no
    join contacts c on c.identity_key = j.phone
    left join item_procurement p on p.order_no = h.order_no and p.phone = j.phone
  ), native_rows as (
    select a.order_key, 'rpv'::text as source, a.order_no, a.application_id, a.site_id,
      c.contractor_key, c.contractor, 'assigned'::text as evidence, 'native'::text as assignment_basis,
      a.day, a.date_basis, a.status, a.completed, a.network, a.region, a.site, a.azk_code,
      jsonb_build_array(jsonb_build_object(
        'service', case a.category when 'rpv' then 'РПВ' when 'grease' then 'Відкачування жироуловлювачів'
          when 'cleaning' then 'Прочищення' when 'washing' then 'Гідродинамічне розмивання' else 'Інші роботи' end,
        'unit', case when a.category in ('rpv', 'grease') then 'м³' when a.category = 'cleaning' then 'пог. м'
          when a.category = 'washing' then 'послуга' end,
        'qty', case when a.completed and a.category in ('rpv', 'grease') and a.actual_volume > 0 then a.actual_volume end,
        'evidence', case when a.category in ('rpv', 'grease') then 'Фактичний обсяг у РПВ Контроль'
          else 'Кількість у відповідній одиниці не вказано' end
      )) as services,
      case when a.completed and a.category = 'rpv' and a.actual_volume > 0 then a.actual_volume end as rpv_confirmed_m3,
      case when a.completed and a.category = 'rpv' and a.actual_volume > 0 then a.actual_volume end as rpv_order_m3,
      null::numeric as rpv_note_m3,
      case when a.completed and a.category = 'rpv' and a.actual_volume > 0 then 'confirmed' end as volume_basis,
      null::text as volume_note, false as volume_review,
      case when a.completed and a.category = 'rpv' and a.network = 'UPG' and a.actual_volume > 0
        then greatest(10::numeric, a.actual_volume) end as upg_billable_m3,
      null::numeric as crm_procurement_uah,
      case when a.completed then a.finance_amount end as native_accrued_uah,
      case when a.completed and a.finance_amount is not null
        then case when a.finance_status = 'paid' then a.finance_amount else 0 end end as native_paid_uah,
      case when a.completed and a.finance_amount is not null then a.finance_debt end as native_debt_uah,
      case when not a.completed then 'not_completed' when a.finance_status = 'paid' then 'paid' else 'pending' end as payment_state,
      false as quantity_unallocated,
      case when a.completed and a.category = 'grease' and a.actual_volume > 0 then a.actual_volume end as grease_m3,
      null::numeric as cleaning_m, null::numeric as washing_services,
      (a.completed and (a.category not in ('rpv', 'grease') or coalesce(a.actual_volume, 0) <= 0)) as missing_quantity,
      (a.completed and a.needs_amount) as missing_amount
    from native_base a join eligible_orders e using (order_key)
    join contacts c on c.identity_key = a.identity_key
  ), work_rows as materialized (
    select * from crm_rows union all select * from native_rows
  ), matching_contacts as materialized (
    select c.* from contacts c
    where (contractor_filter is null or c.contractor_key = contractor_filter)
      and (term = ''
        or (numeric_query and length(digits) >= 4 and strpos(c.phone, digits) > 0)
        or (not numeric_query and (
          strpos(lower(concat_ws(' ', c.contractor, c.note, array_to_string(c.tags, ' '), array_to_string(c.regions, ' '))), term) > 0
          or exists (select 1 from work_rows w where w.contractor_key = c.contractor_key and w.evidence = 'assigned'
            and strpos(lower(concat_ws(' ', w.region, w.site)), term) > 0)
        )))
  ), filtered_work as materialized (
    select w.* from work_rows w join matching_contacts c using (contractor_key)
  ), aggregates as (
    select contractor_key, grouping(contractor_key) = 1 as is_summary,
      count(distinct order_key) as orders,
      count(*) as assignments,
      count(distinct order_key) filter (where completed) as completed_orders,
      count(distinct order_key) filter (where source = 'rpv') as native_orders,
      count(distinct order_key) filter (where source = 'keycrm') as keycrm_orders,
      max(day) filter (where completed) as last_work_day,
      coalesce(array_agg(distinct network order by network) filter (where network is not null), '{}'::text[]) as networks,
      coalesce(array_agg(distinct region order by region) filter (where region is not null), '{}'::text[]) as regions,
      jsonb_build_object(
        'rpv_m3', sum(rpv_confirmed_m3), 'rpv_order_m3', sum(rpv_order_m3), 'rpv_note_m3', sum(rpv_note_m3),
        'comment_assigned_orders', count(distinct order_key) filter (where assignment_basis in ('manager_comment', 'client_card')),
        'volume_review_orders', count(distinct order_key) filter (where volume_review and completed),
        'grease_m3', sum(grease_m3),
        'cleaning_m', sum(cleaning_m), 'washing_services', sum(washing_services),
        'upg_billable_m3', sum(upg_billable_m3),
        'crm_procurement_uah', case when financial_access then sum(crm_procurement_uah) end,
        'native_accrued_uah', case when financial_access then sum(native_accrued_uah) end,
        'native_paid_uah', case when financial_access then sum(native_paid_uah) end,
        'native_debt_uah', case when financial_access then sum(native_debt_uah) end,
        'missing_quantity_orders', count(distinct order_key) filter (where missing_quantity),
        'unallocated_orders', count(distinct order_key) filter (where quantity_unallocated and completed),
        'unknown_payment_orders', case when financial_access then count(distinct order_key) filter (where source = 'keycrm' and completed) else 0 end,
        'missing_amount_orders', case when financial_access then count(distinct order_key) filter (where missing_amount) else 0 end
      ) as metrics
    from filtered_work where evidence = 'assigned'
    group by grouping sets ((contractor_key), ())
  ), groups as materialized (
    select c.contractor_key, c.contractor, c.card_id, c.worker_id, c.phone, c.tags,
      coalesce(a.networks, '{}'::text[]) as networks,
      case when cardinality(a.regions) > 0 then a.regions else coalesce(c.regions, '{}'::text[]) end as regions,
      c.sources, coalesce(a.orders, 0) as orders, coalesce(a.completed_orders, 0) as completed_orders,
      coalesce(a.native_orders, 0) as native_orders, coalesce(a.keycrm_orders, 0) as keycrm_orders,
      a.last_work_day, coalesce(a.metrics, empty_metrics) as metrics
    from matching_contacts c left join aggregates a on a.contractor_key = c.contractor_key and not a.is_summary
  ), visible_groups as materialized (
    select * from groups where not work_filter or orders > 0
  ), group_page as (
    select * from visible_groups
    order by completed_orders desc, orders desc, lower(contractor), contractor_key
    limit 15 offset p_page * 15
  ), order_page as (
    select order_key, source, order_no, application_id, site_id, contractor_key, contractor,
      evidence, assignment_basis, day, date_basis, status, completed, network, region, site, azk_code, services,
      rpv_confirmed_m3, rpv_order_m3, rpv_note_m3, volume_basis, volume_note, volume_review, upg_billable_m3,
      case when financial_access then crm_procurement_uah end as crm_procurement_uah,
      case when financial_access then native_accrued_uah end as native_accrued_uah,
      case when financial_access then native_paid_uah end as native_paid_uah,
      case when financial_access then native_debt_uah end as native_debt_uah,
      case when financial_access then payment_state else 'restricted' end as payment_state,
      quantity_unallocated
    from filtered_work where evidence = case when p_view = 'mentions' then 'comment' else 'assigned' end
    order by day desc nulls last, order_key, contractor_key
    limit 15 offset p_page * 15
  )
  select jsonb_build_object(
    'total_contractors', (select count(*) from visible_groups),
    'total_orders', a.orders,
    'total_assignments', a.assignments,
    'completed_orders', a.completed_orders,
    'mention_links', (select count(*) from filtered_work where evidence = 'comment'),
    'mentioned_orders', (select count(distinct order_key) from filtered_work where evidence = 'comment'),
    'total_included_orders', (select count(*) from eligible_orders),
    'unassigned_orders', (select count(*) from eligible_orders e where not exists (
      select 1 from work_rows w where w.order_key = e.order_key and w.evidence = 'assigned')),
    'total_rows', case when p_view = 'groups' then (select count(*) from visible_groups)
      when p_view = 'mentions' then (select count(*) from filtered_work where evidence = 'comment') else a.assignments end,
    'page_size', 15,
    'financial_access', financial_access,
    'options', jsonb_build_object(
      'networks', coalesce((select jsonb_agg(network order by network) from (select distinct network from order_scope where network is not null) n), '[]'::jsonb),
      'regions', coalesce((select jsonb_agg(region order by region) from (select distinct region from order_scope where region is not null) r), '[]'::jsonb),
      'services', jsonb_build_array('rpv', 'grease', 'cleaning', 'washing', 'other')
    ),
    'summary', a.metrics,
    'profile', (select to_jsonb(g) from groups g where g.contractor_key = contractor_filter),
    'rows', coalesce(case when p_view = 'groups'
      then (select jsonb_agg(to_jsonb(g) order by g.completed_orders desc, g.orders desc, lower(g.contractor), g.contractor_key) from group_page g)
      else (select jsonb_agg(to_jsonb(o) order by o.day desc nulls last, o.order_key, o.contractor_key) from order_page o) end, '[]'::jsonb)
  ) into result from aggregates a where a.is_summary;
  return result;
end $$;
revoke all on function public.rpv_contractor_overview(date,date,text,integer,text,text,text,text,text) from public, anon;
grant execute on function public.rpv_contractor_overview(date,date,text,integer,text,text,text,text,text) to authenticated;
