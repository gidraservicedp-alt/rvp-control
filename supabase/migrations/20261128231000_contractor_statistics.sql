-- One row per confirmed KeyCRM order and normalized supplier. The private
-- archive remains the source of truth for evidence, dates and quantities.
create function public.rpv_contractor_statistics(
  p_from date default null, p_to date default null,
  p_query text default '', p_page integer default 0,
  p_group boolean default false, p_contractor text default null, p_mentions boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  term text := lower(btrim(coalesce(p_query, '')));
  digits text := regexp_replace(term, '[^0-9]', '', 'g');
  result jsonb;
begin
  if not exists (select 1 from public.admin_users
    where user_id = auth.uid() and is_active and role in ('owner','admin','dispatcher')) then
    raise insufficient_privilege;
  end if;
  if length(term) > 80 or length(p_contractor)>150 or p_group is null or p_mentions is null or (p_group and p_mentions) or p_page is null or p_page not between 0 and 99999 or p_from > p_to then
    raise exception 'Некоректний запит' using errcode = '22023';
  end if;
  if not public.rpv_office_archive_allow(auth.uid()) then
    return jsonb_build_object('limited', true);
  end if;

  with dated as (
    select h.source_key as order_no, h.buyer, h.azk_code, h.site_id, h.status, h.source_data,
      coalesce(nullif(h.source_data->>'primary_act_date','')::date,
        nullif(h.source_data->>'report_day','')::date,r.service_day,h.period_date) as day,
      case when nullif(h.source_data->>'primary_act_date','') is not null then 'первинний акт'
        when nullif(h.source_data->>'report_day','') is not null then coalesce(nullif(h.source_data->>'report_date_basis',''),'дата звіту')
        when r.service_day is distinct from h.period_date and r.service_day is not null then 'дата за перевіркою'
        else 'створення заявки' end as date_basis,
      coalesce(nullif(h.confirmed_pumped_m3,0),nullif(r.rpv_qty,0)) as approved_qty,
      h.status in ('ВЫПОЛНЕН','ЗАМОВЛЕННЯ ВИКОНАНЕ','АКТ ПІДПИСАНИЙ_','ОПЛАЧЕН ЗАКАЗЧИКОМ') as completed
    from public.rpv_keycrm_included_orders h
    left join public.rpv_keycrm_owner_review_20261127 r on r.source_key=h.source_key
  ), period_orders as materialized (
    select * from dated where (p_from is null or day >= p_from) and (p_to is null or day <= p_to)
  ), links as materialized (
    select j.order_no,j.phone,j.assigned,
      count(*) filter(where j.assigned) over(partition by j.order_no) as suppliers,
      row_number() over(partition by j.order_no order by j.phone) as slot
    from public.rpv_supplier_archived_jobs j
  ), contacts as (
    select a.phone,l.tags,
      coalesce(nullif(btrim(l.display_name),''),w.name,d.name,'Підрядник') as name,
      coalesce(d.id::text,w.id::text,'link:' || a.order_no || ':' || a.slot) as contractor_key
    from (select distinct on (phone) phone,order_no,slot from links order by phone,order_no) a
    left join public.rpv_supplier_profile_labels l using(phone)
    left join lateral (select c.id,nullif(btrim(concat_ws(' ', c.first_name,c.last_name)),'') as name
      from public.contractors c where public.rpv_archive_phone(c.phone)=a.phone
      order by c.id limit 1) w on true
    left join lateral (select c.id,case when c.card_title ~ '[[:alpha:]]' and c.card_title !~ '[0-9]' then c.card_title end as name
      from public.rpv_supplier_archive_cards c where c.phone=a.phone order by c.id limit 1) d on true
  ), filtered as materialized (
    select o.*,a.phone,a.assigned,a.suppliers,c.contractor_key,concat(c.name,' · ',right(a.phone,4)) as contractor
    from period_orders o join links a using(order_no) join contacts c using(phone)
    where (p_contractor is null or c.contractor_key=p_contractor)
      and (term='' or strpos(lower(c.name),term)>0 or strpos(lower(array_to_string(c.tags,' ')),term)>0
      or (term ~ '^[0-9()+ .-]+$' and length(digits)>=4 and strpos(a.phone,digits)>0))
  ), roster as (
    select contractor_key,contractor,count(*) as orders,count(*) filter(where completed) as completed_orders
    from filtered where assigned and p_group group by contractor_key,contractor
    order by orders desc,contractor,contractor_key limit 15 offset p_page * 15
  ), portion as (
    select * from filtered where not p_group and assigned = (not p_mentions)
    order by day desc nulls last,order_no,contractor_key limit 15 offset p_page * 15
  ), rows as (
    select p.order_no,p.day,p.date_basis,p.contractor,p.contractor_key,p.status,(p.completed and p.assigned) as completed,p.buyer,p.azk_code,
      case when p.assigned then 'assigned' else 'comment' end as evidence,
      coalesce(nullif(s.address,''),nullif(s.label,''),nullif(p.source_data->>'Адрес из карточки','')) as site,
      case when p.assigned and p.suppliers=1 and p.completed and p.approved_qty>0 then p.approved_qty end as rpv_confirmed_m3,
      case when p.assigned and p.suppliers=1 then public.rpv_archive_upg_rpv(p.buyer,p.status,p.approved_qty,p.source_data) end as upg_billable_m3,
      coalesce((select jsonb_agg(jsonb_build_object(
        'service',case when line->>0='Жир · розмивання' then 'Гідродинамічне розмивання' else line->>0 end,
        'unit',case line->>0 when 'Прочищення' then 'пог. м' when 'Жир · розмивання' then 'послуга'
          when 'Жир · відкачування й очищення' then 'м³' else nullif(line->>1,'') end,
        'qty',case when not p.assigned or p.suppliers<>1 then null
          when line->>0='Прочищення' and coalesce(line->>1,'') not in ('м','пог. м','м.п') then null
          when line->>0='Жир · розмивання' and lower(coalesce(line->>1,'')) not in ('послуга','послуги','послуг') then null
          when line->>0='Жир · відкачування й очищення' and coalesce(line->>1,'')<>'м³' then null
          when jsonb_typeof(line->2)='number' then (line->>2)::numeric end,
        'evidence',case when not p.assigned then 'послуга заявки · згадка у коментарі' when p.suppliers<>1 then 'послуга заявки · обсяг між підрядниками не розподілено' else line->>3 end
      ) order by seq)
      from jsonb_array_elements(p.source_data->'report_services') with ordinality as v(line,seq)
      where nullif(line->>0,'') is not null),'[]'::jsonb) as services
    from portion p left join public.rpv_customer_sites s on s.id=p.site_id
  )
  select jsonb_build_object(
    'total_orders',count(distinct order_no) filter(where assigned),'total_assignments',count(*) filter(where assigned),
    'total_contractors',count(distinct phone) filter(where assigned),
    'mention_links',count(*) filter(where not assigned),'mentioned_orders',count(distinct order_no) filter(where not assigned),
    'completed_orders',count(distinct order_no) filter(where assigned and completed),
    'total_included_orders',(select count(*) from period_orders),
    'unassigned_orders',(select count(*) from period_orders o where not exists(select from links a where a.assigned and a.order_no=o.order_no)),
    'page_size',15,'rows',coalesce(case when p_group then
      (select jsonb_agg(to_jsonb(g) order by g.orders desc,g.contractor,g.contractor_key) from roster g)
      else (select jsonb_agg(to_jsonb(r) order by r.day desc nulls last,r.order_no,r.contractor_key) from rows r) end,'[]'::jsonb)
  ) into result from filtered;
  return result;
end $$;
revoke all on function public.rpv_contractor_statistics(date,date,text,integer,boolean,text,boolean) from public,anon;
grant execute on function public.rpv_contractor_statistics(date,date,text,integer,boolean,text,boolean) to authenticated;
