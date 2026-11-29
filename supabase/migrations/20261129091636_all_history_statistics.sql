-- Keep note provenance consistent in statistics, contractor history and order cards.
-- Guard reservoir-capacity and dated-history contexts; recognize isolated reverse unit rates.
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
  other_rx constant text := '(жир|мул|прочист|прочищ|розмив|размыв|розмит|размыт|розм[[:blank:]]*жир|разм[[:blank:]]*жир|гідродинам|гидродинам|гідропром|гидропром)';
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
  date_matches integer;
  monthly_total boolean;
begin
  if raw is null or btrim(raw) = '' then
    return jsonb_build_object('qty', null, 'excerpt', null, 'review', false);
  end if;

  body := replace(replace(lower(raw), '³', '3'), chr(160), ' ');
  -- A saved CRM screen includes filenames and product rows. Only its explicitly
  -- delimited customer/manager comment section can supply a note quantity.
  -- Plain requests have no UI product heading and keep their existing parser.
  if body ~ '(?:^|[\r\n])[[:blank:]]*товары[[:blank:]]*\([0-9]+\)[[:blank:]]*(?:[\r\n]|$)' then
    select string_agg(m[1], E'\n') into body from regexp_matches(body,
      '(?s)(?:^|[\r\n])[[:blank:]]*комментарий (?:покупателя|менеджера)[[:blank:]]*[\r\n]+(.*?)(?=[\r\n][[:blank:]]*товары[[:blank:]]*\([0-9]+\)[[:blank:]]*(?:[\r\n]|$))', 'g') m;
    if body is null then
      return jsonb_build_object('qty', null, 'excerpt', null, 'review', true);
    end if;
  end if;
  -- Telephone digits must not become a quantity or a numeric range.
  body := regexp_replace(body,
    '(?<![0-9])(?:\+?[[:blank:]]*38[[:blank:]().-]*)?0(?:[[:blank:]().-]*[0-9]){9}(?![0-9])',
    '[телефон]', 'g');
  mixed_services := body ~ other_rx;
  monthly_total := body ~ '(за[[:blank:]]+(січ|лют|берез|квіт|трав|черв|лип|серп|верес|жовт|листоп|груд|январ|феврал|март|апрел|май|июн|июл|август|сент|октябр|ноябр|декабр|місяц|месяц))';

  for line in select regexp_split_to_table(body, E'[\\n\\r;]+') loop
    cleaned := line;
    -- The historical reverse tariff is a whole line: "250 - 1м3".
    -- Its unit denominator is explicit; do not infer tariffs from number size,
    -- and do not remove a similar substring from a request sentence.
    if cleaned ~ ('^[[:blank:]]*' || number_rx || '[[:blank:]]*[-–—=:][[:blank:]]*1[[:blank:]]*' || unit_rx || '[[:blank:].]*$') then
      continue;
    end if;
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
      or cleaned ~ '(ємніст|ємкост|емкост|місткіст|вміщ|вмещ|вместим|цистерн|резервуар|бак[[:blank:]]|септик[[:blank:]]+(на|об))'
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
    select count(*) into date_matches from regexp_matches(cleaned,
      '(?<![0-9])(?:[0-9]{4}[./-](?:0?[1-9]|1[0-2])[./-](?:0?[1-9]|[12][0-9]|3[01])|(?:0?[1-9]|[12][0-9]|3[01])[./-](?:0?[1-9]|1[0-2])(?:[./-][0-9]{2,4})?)(?![0-9])' ||
      '(?=[[:blank:]]*(?:[:–—-][[:blank:]]*)?' || number_rx || '[[:blank:]]*' || unit_rx || ')', 'g');
    if date_matches > 0 then
      dated_lines := dated_lines + date_matches;
    elsif cleaned ~ '(?:[0-9]{4}[./-][0-9]{1,2}[./-][0-9]{1,2}|[0-9]{1,2}[./-][0-9]{1,2}[./-][0-9]{2,4}|[0-9]{2}-[0-9]{2}|[0-9]{1,2}[./][0-9]{2}[[:blank:]]*[:–—-])' then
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

-- Aggregate every included historical deal, including unassigned orders.
-- Each source contributes one row per order; service, item and assignment joins
-- are reduced before they reach totals. No cross-source match is inferred.
create or replace function public.rpv_statistics(
  p_from date default null,
  p_to date default null,
  p_source text default 'all',
  p_network text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  actor_role text;
  financial_access boolean;
  source_filter text := lower(btrim(coalesce(p_source, 'all')));
  network_filter text := nullif(btrim(p_network), '');
  result jsonb;
begin
  select role into actor_role from public.admin_users
    where user_id = actor and is_active and role in ('owner', 'admin', 'dispatcher');
  if actor_role is null then raise insufficient_privilege; end if;
  financial_access := actor_role in ('owner', 'admin');
  if source_filter not in ('all', 'keycrm', 'rpv') or char_length(network_filter) > 120
    or p_from > p_to
    or p_from < date '2000-01-01' or p_from > date '2100-12-31'
    or p_to < date '2000-01-01' or p_to > date '2100-12-31' then
    raise exception 'Перевірте період, джерело та мережу.' using errcode = '22023';
  end if;
  if not public.rpv_office_archive_allow(actor) then
    return jsonb_build_object('limited', true);
  end if;

  with card_notes as materialized (
    select h.order_no, string_agg(h.source_data->>'Текст карточки при просмотре', E'\n' order by h.source_key) as body
    from public.rpv_keycrm_history h where h.kind = 'card' group by h.order_no
  ), item_rows as materialized (
    select h.order_no, h.source_key, h.item_name, h.unit, h.quantity,
      case when jsonb_typeof(h.source_data->'Цена закупки CRM, грн') = 'number'
        then (h.source_data->>'Цена закупки CRM, грн')::numeric end as unit_cost
    from public.rpv_keycrm_history h where h.kind = 'item'
  ), item_totals as materialized (
    select order_no,
      jsonb_agg(jsonb_build_array(item_name, unit, quantity, 'позиція CRM') order by source_key)
        filter (where nullif(btrim(item_name), '') is not null) as services,
      sum(quantity * unit_cost) filter (where quantity > 0 and unit_cost > 0) as procurement
    from item_rows group by order_no
  ), assigned_orders as materialized (
    select distinct order_no from rvp_private.contractor_archive_evidence where assigned
  ), crm_base as materialized (
    select 'keycrm:' || h.source_key as order_key, 'keycrm'::text as source,
      h.status,
      not exists (select 1 from public.rpv_keycrm_included_orders included where included.source_key = h.source_key) as cancelled,
      replace(upper(btrim(coalesce(h.status, ''))), 'Ё', 'Е') in
        ('ВЫПОЛНЕН', 'ЗАМОВЛЕННЯ ВИКОНАНЕ', 'ВИКОНАНА', 'ВИКОНАНО', 'COMPLETED',
         'АКТ ПІДПИСАНИЙ_', 'АКТ ПІДПИСАНИЙ', 'ОПЛАЧЕН ЗАКАЗЧИКОМ') as completed,
      coalesce(rvp_private.contractor_source_date(h.source_data->>'primary_act_date'),
        rvp_private.contractor_source_date(h.source_data->>'report_day'), r.service_day, h.period_date) as work_day,
      coalesce(nullif(s.passport_network, ''), nullif(h.buyer, '')) as network,
      rvp_private.contractor_region(s.passport_city_code) as region,
      a.order_no is not null as assigned,
      coalesce(case when h.confirmed_pumped_m3 > 0 then h.confirmed_pumped_m3 end,
        case when r.rpv_qty > 0 then r.rpv_qty end) as approved_qty,
      (note.data->>'qty')::numeric as note_qty,
      coalesce((note.data->>'review')::boolean, false) as note_review,
      case when jsonb_typeof(h.source_data->'report_services') = 'array' then
        case when jsonb_array_length(h.source_data->'report_services') > 0
          then h.source_data->'report_services' else coalesce(i.services, '[]'::jsonb) end
        else coalesce(i.services, '[]'::jsonb) end as services,
      case when h.amount_uah >= 0 then h.amount_uah end as crm_amount,
      i.procurement as crm_procurement
    from public.rpv_keycrm_history h
    left join public.rpv_keycrm_owner_review_20261127 r on r.source_key = h.source_key
    left join public.rpv_customer_sites s on s.id = h.site_id
    left join card_notes c on c.order_no = h.source_key
    left join item_totals i on i.order_no = h.source_key
    left join assigned_orders a on a.order_no = h.source_key
    cross join lateral (select rvp_private.contractor_note_volume(h.source_data->>'Комментарий менеджера') as data) manager_note
    cross join lateral (select case when manager_note.data->>'qty' is not null
        or coalesce((manager_note.data->>'review')::boolean, false) then manager_note.data
      else rvp_private.contractor_note_volume(c.body) end as data) note
    where h.kind = 'order' and source_filter in ('all', 'keycrm')
  ), crm_service_lines as materialized (
    select h.order_key,
      lower(btrim(v.line->>0)) not in ('потребує уточнення', 'інші роботи', 'інша послуга') as classified,
      case when lower(v.line->>0) ~ '(розмив|розмиван|размыв|размыван)' then 'washing'
        when lower(v.line->>0) ~ '(прочист|прочищ)' then 'cleaning'
        when lower(v.line->>0) ~ 'жир' then 'grease'
        when lower(v.line->>0) ~ '(rpv|рпв|відкач|откач|викач|выкач|асеніз|ассениз)' then 'rpv'
        else 'other' end as category,
      lower(btrim(v.line->>1)) as unit,
      case when jsonb_typeof(v.line->2) is distinct from 'number' then null
        when (v.line->>2)::numeric > 0 then (v.line->>2)::numeric end as qty
    from crm_base h cross join lateral jsonb_array_elements(h.services) v(line)
    where jsonb_typeof(v.line) = 'array' and nullif(btrim(v.line->>0), '') is not null
  ), crm_service_totals as materialized (
    select order_key,
      bool_or(category = 'rpv') as has_rpv,
      bool_or(classified) as has_classified_service,
      sum(qty) filter (where category = 'grease' and unit in ('м³', 'м3', 'm3')) as grease_m3,
      sum(qty) filter (where category = 'cleaning' and unit in ('м', 'пог. м', 'м.п')) as cleaning_m,
      sum(qty) filter (where category = 'washing' and unit in ('послуга', 'послуги', 'послуг')) as washing_services
    from crm_service_lines group by order_key
  ), crm_rows as (
    select h.order_key, h.source, h.status, h.cancelled, h.completed, h.work_day, h.network, h.region, h.assigned,
      (coalesce(s.has_rpv, false) or h.approved_qty > 0 or h.note_qty > 0) is true as is_rpv,
      case when h.completed then h.approved_qty end as rpv_confirmed_m3,
      case when h.completed and h.approved_qty is null then h.note_qty end as rpv_note_m3,
      case when h.completed then coalesce(h.approved_qty, h.note_qty) end as rpv_order_m3,
      case when h.completed then s.grease_m3 end as grease_m3,
      case when h.completed then s.cleaning_m end as cleaning_m,
      case when h.completed then s.washing_services end as washing_services,
      h.note_review or coalesce(h.approved_qty > 0 and h.note_qty > 0 and h.approved_qty <> h.note_qty, false) as volume_review,
      -- Known non-RPV service orders do not count as missing RPV. Unclassified
      -- work remains visible as an unknown quantity rather than a false zero.
      h.completed and coalesce(h.approved_qty, h.note_qty) is null
        and (coalesce(s.has_rpv, false) or not coalesce(s.has_classified_service, false)) as missing_volume,
      h.crm_amount, h.crm_procurement,
      null::numeric as accrued, null::numeric as paid, null::numeric as debt, false as missing_amount
    from crm_base h left join crm_service_totals s on s.order_key = h.order_key
  ), native_reports as materialized (
    select application_id, max(work_date) as work_date from public.rpv_service_reports
    where state = 'approved' group by application_id
  ), native_base as materialized (
    select a.id, a.status, a.actual_volume,
      a.status = 'cancelled' as cancelled, coalesce(a.status = 'completed', false) as completed,
      coalesce(r.work_date, (a.payout_accrued_at at time zone 'Europe/Kyiv')::date,
        (a.scheduled_at at time zone 'Europe/Kyiv')::date, (a.created_at at time zone 'Europe/Kyiv')::date) as work_day,
      nullif(s.passport_network, '') as network,
      coalesce(rvp_private.contractor_region(s.passport_city_code),
        rvp_private.contractor_region(c.region_code, c.region_name)) as region,
      a.contractor_id is not null or exists (select 1 from public.rpv_offline_assignments o where o.application_id = a.id) as assigned,
      case when lower(concat_ws(' ', a.title, a.description)) ~ '(розмив|розмиван|размыв|размыван)' then 'washing'
        when lower(concat_ws(' ', a.title, a.description)) ~ '(прочист|прочищ)' then 'cleaning'
        when lower(concat_ws(' ', a.title, a.description)) ~ 'жир' then 'grease'
        when lower(concat_ws(' ', a.title, a.description)) ~ '(rpv|рпв|відкач|откач|викач|выкач|асеніз|ассениз)' then 'rpv'
        else 'other' end as category,
      f.amount, f.payout_status, f.debt
    from public.applications a
    left join public.rpv_customer_sites s on s.id = a.customer_site_id
    left join public.contractors c on c.id = a.contractor_id
    left join native_reports r on r.application_id = a.id
    left join public.rpv_finance_entries f on f.id = a.id
    where source_filter in ('all', 'rpv')
  ), native_rows as (
    select 'rpv:' || a.id::text as order_key, 'rpv'::text as source, a.status,
      coalesce(a.cancelled, false) as cancelled, a.completed, a.work_day, a.network, a.region, a.assigned,
      a.category = 'rpv' as is_rpv,
      case when a.completed and a.category = 'rpv' and a.actual_volume > 0 then a.actual_volume end as rpv_confirmed_m3,
      null::numeric as rpv_note_m3,
      case when a.completed and a.category = 'rpv' and a.actual_volume > 0 then a.actual_volume end as rpv_order_m3,
      case when a.completed and a.category = 'grease' and a.actual_volume > 0 then a.actual_volume end as grease_m3,
      null::numeric as cleaning_m, null::numeric as washing_services, false as volume_review,
      a.completed and (a.category = 'other' or (a.category = 'rpv' and coalesce(a.actual_volume, 0) <= 0)) as missing_volume,
      null::numeric as crm_amount, null::numeric as crm_procurement,
      case when a.completed then a.amount end as accrued,
      case when a.completed and a.amount is not null then case when a.payout_status = 'paid' then a.amount else 0 end end as paid,
      case when a.completed and a.amount is not null then a.debt end as debt,
      a.completed and a.amount is null as missing_amount
    from native_base a
  ), all_rows as materialized (
    select * from crm_rows union all select * from native_rows
  ), source_scope as materialized (
    select * from all_rows where source_filter = 'all' or source = source_filter
  ), work_scope as materialized (
    select * from source_scope where network_filter is null or lower(network) = lower(network_filter)
  ), included_scope as materialized (
    select * from work_scope where not cancelled
  ), selected as materialized (
    select * from included_scope where (p_from is null or work_day >= p_from) and (p_to is null or work_day <= p_to)
  ), date_bounds as (
    select min(work_day) as from_day, max(work_day) as to_day from included_scope
  ), calendar_bounds as (
    select date_trunc('month', coalesce(p_from, from_day, p_to))::date as start_month,
      date_trunc('month', coalesce(p_to, to_day, p_from))::date as end_month from date_bounds
  ), calendar as materialized (
    select month::date as month from calendar_bounds b cross join lateral generate_series(
      b.start_month,
      case when b.end_month < b.start_month + interval '1200 months' then b.end_month end,
      interval '1 month') month
  ), monthly_totals as (
    select date_trunc('month', work_day)::date as month, count(*) as orders,
      count(*) filter (where completed) as completed_orders,
      count(*) filter (where source = 'keycrm') as keycrm_orders,
      count(*) filter (where source = 'rpv') as native_orders,
      sum(rpv_confirmed_m3) as rpv_confirmed_m3, sum(rpv_note_m3) as rpv_note_m3,
      sum(rpv_order_m3) as rpv_order_m3, count(*) filter (where missing_volume) as missing_volume_orders
    from selected where work_day is not null group by date_trunc('month', work_day)::date
  ), monthly as (
    select to_char(c.month, 'YYYY-MM') as month, coalesce(m.orders, 0) as orders,
      coalesce(m.completed_orders, 0) as completed_orders, coalesce(m.keycrm_orders, 0) as keycrm_orders,
      coalesce(m.native_orders, 0) as native_orders,
      case when m.orders is null then 0 else m.rpv_confirmed_m3 end as rpv_confirmed_m3,
      case when m.orders is null then 0 else m.rpv_note_m3 end as rpv_note_m3,
      case when m.orders is null then 0 else m.rpv_order_m3 end as rpv_order_m3,
      coalesce(m.missing_volume_orders, 0) as missing_volume_orders
    from calendar c left join monthly_totals m using (month)
  ), status_rows as (
    select case replace(upper(btrim(coalesce(status, ''))), 'Ё', 'Е')
      when 'COMPLETED' then 'Виконано' when 'ВЫПОЛНЕН' then 'Виконано' when 'ЗАМОВЛЕННЯ ВИКОНАНЕ' then 'Виконано'
      when 'ВИКОНАНА' then 'Виконано' when 'ВИКОНАНО' then 'Виконано'
      when 'АКТ ПІДПИСАНИЙ_' then 'Акт підписано' when 'АКТ ПІДПИСАНИЙ' then 'Акт підписано'
      when 'ОПЛАЧЕН ЗАКАЗЧИКОМ' then 'Оплачено замовником'
      when 'NEW' then 'Нове' when 'НОВИЙ' then 'Нове' when 'НОВЫЙ' then 'Нове'
      when 'ASSIGNED' then 'Призначено' when 'IN_PROGRESS' then 'У роботі'
      when 'В РАБОТЕ' then 'У роботі' when 'В РОБОТІ' then 'У роботі'
      when 'К ОПЛАТЕ' then 'До оплати' when 'ФОРМУВАННЯ РАХУНКУ' then 'Формування рахунку'
      else coalesce(nullif(btrim(status), ''), 'Статус не вказано') end as status from selected
  ), statuses as (
    select status, count(*) as count from status_rows group by status
  ), networks as (
    select coalesce(network, 'Без мережі') as name, count(*) as orders,
      count(*) filter (where completed) as completed_orders, sum(rpv_order_m3) as rpv_order_m3
    from selected group by network
  ), regions as (
    select coalesce(region, 'Регіон не вказано') as name, count(*) as orders,
      count(*) filter (where completed) as completed_orders, sum(rpv_order_m3) as rpv_order_m3
    from selected group by region
  ), native_finance_months as (
    select date_trunc('month', work_day)::date as month,
      case when count(*) filter (where completed) = 0 then 0 else sum(accrued) end as accrued_uah,
      case when count(*) filter (where completed) = 0 then 0 else sum(paid) end as paid_uah,
      case when count(*) filter (where completed) = 0 then 0 else sum(debt) end as debt_uah
    from selected where source = 'rpv' and work_day is not null group by date_trunc('month', work_day)::date
  ), finance_monthly as (
    select to_char(c.month, 'YYYY-MM') as month,
      case when f.month is null then 0 else f.accrued_uah end as accrued_uah,
      case when f.month is null then 0 else f.paid_uah end as paid_uah,
      case when f.month is null then 0 else f.debt_uah end as debt_uah
    from calendar c left join native_finance_months f using (month)
  )
  select jsonb_build_object(
    'financial_access', financial_access,
    'summary', (select jsonb_build_object(
      'orders', count(*), 'completed_orders', count(*) filter (where completed),
      'keycrm_orders', count(*) filter (where source = 'keycrm'), 'native_orders', count(*) filter (where source = 'rpv'),
      'unassigned_orders', count(*) filter (where not assigned),
      'rpv_orders', count(*) filter (where is_rpv), 'completed_rpv_orders', count(*) filter (where completed and is_rpv),
      'volume_review_orders', count(*) filter (where volume_review), 'missing_volume_orders', count(*) filter (where missing_volume),
      'rpv_confirmed_m3', case when count(*) = 0 then 0 else sum(rpv_confirmed_m3) end,
      'rpv_note_m3', case when count(*) = 0 then 0 else sum(rpv_note_m3) end,
      'rpv_order_m3', case when count(*) = 0 then 0 else sum(rpv_order_m3) end,
      'grease_m3', case when count(*) = 0 then 0 else sum(grease_m3) end,
      'cleaning_m', case when count(*) = 0 then 0 else sum(cleaning_m) end,
      'washing_services', case when count(*) = 0 then 0 else sum(washing_services) end,
      'undated_orders', (select count(*) from included_scope where work_day is null),
      'excluded_cancelled_orders', (select count(*) from work_scope where cancelled
        and (p_from is null or work_day >= p_from) and (p_to is null or work_day <= p_to))
    ) from selected),
    'monthly', coalesce((select jsonb_agg(to_jsonb(m) order by month) from monthly m), '[]'::jsonb),
    'statuses', coalesce((select jsonb_agg(to_jsonb(s) order by count desc, status) from statuses s), '[]'::jsonb),
    'networks', coalesce((select jsonb_agg(to_jsonb(n) order by orders desc, name) from networks n), '[]'::jsonb),
    'regions', coalesce((select jsonb_agg(to_jsonb(r) order by orders desc, name) from regions r), '[]'::jsonb),
    'bounds', (select jsonb_build_object('from', from_day, 'to', to_day) from date_bounds),
    'source_counts', (select jsonb_build_object('keycrm', count(*) filter (where source = 'keycrm'),
      'rpv', count(*) filter (where source = 'rpv')) from included_scope),
    'options', jsonb_build_object('networks', coalesce((select jsonb_agg(network order by network)
      from (select distinct network from source_scope where not cancelled and network is not null) n), '[]'::jsonb)),
    'finance', case when financial_access then (select jsonb_build_object(
      'accrued_uah', case when count(*) filter (where source = 'rpv' and completed) = 0 then 0 else sum(accrued) end,
      'paid_uah', case when count(*) filter (where source = 'rpv' and completed) = 0 then 0 else sum(paid) end,
      'debt_uah', case when count(*) filter (where source = 'rpv' and completed) = 0 then 0 else sum(debt) end,
      'missing_amount_orders', count(*) filter (where missing_amount),
      'crm_amount_uah', case when count(*) filter (where source = 'keycrm') = 0 then 0 else sum(crm_amount) end,
      'crm_amount_orders', count(crm_amount),
      'crm_procurement_uah', case when count(*) filter (where source = 'keycrm') = 0 then 0 else sum(crm_procurement) end,
      'crm_procurement_orders', count(crm_procurement),
      'monthly', coalesce((select jsonb_agg(to_jsonb(f) order by month) from finance_monthly f), '[]'::jsonb)
    ) from selected) end,
    '_calendar_too_wide', (select end_month >= start_month + interval '1200 months' from calendar_bounds)
  ) into result;
  if coalesce((result->>'_calendar_too_wide')::boolean, false) then
    raise exception 'Оберіть період не довший за 100 років.' using errcode = '22023';
  end if;
  return result - '_calendar_too_wide';
end;
$$;
revoke all on function public.rpv_statistics(date, date, text, text) from public, anon;
grant execute on function public.rpv_statistics(date, date, text, text) to authenticated;
