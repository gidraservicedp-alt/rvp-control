import fs from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// All records are synthetic. Source views reproduce the existing database
// interfaces; the function under test is loaded from the actual migration.
export const id = n => `91000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
export const phone = n => `+38099${String(n).padStart(7, '0')}`;
export const actors = { owner: id(900), admin: id(901), dispatcher: id(902), revoked: id(903), viewer: id(904), outsider: id(905) };

export async function snapshotContractorData(db) {
  return (await db.query(`select jsonb_build_object(
    'applications',(select jsonb_agg(to_jsonb(a) order by id) from applications a),
    'history',(select jsonb_agg(to_jsonb(h) order by kind,source_key) from rpv_keycrm_history h),
    'contractors',(select jsonb_agg(to_jsonb(c) order by id) from contractors c),
    'cards',(select jsonb_agg(to_jsonb(c) order by id) from rpv_supplier_archive_cards c),
    'labels',(select jsonb_agg(to_jsonb(l) order by phone) from rpv_supplier_profile_labels l),
    'reviews',(select jsonb_agg(to_jsonb(r) order by source_key) from rpv_keycrm_owner_review_20261127 r)) data`)).rows[0].data;
}

export async function createContractorDb({evidence=true,statistics=true}={}) {
  const db = new PGlite();
  try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema rvp_private;
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
    grant usage on schema public, auth to anon, authenticated, service_role;
    create table admin_users(user_id uuid primary key, role text, is_active boolean, full_name text);
    create table contractors(id uuid primary key, phone text, first_name text, last_name text,
      region_name text, region_code text, status text default 'active', username text, telegram_id bigint);
    create table rpv_supplier_archive_cards(id uuid primary key, source_key text, phone text, card_title text, office_note text);
    create table rpv_supplier_profile_labels(phone text primary key, display_name text, tags text[] not null default '{}');
    create table rpv_customer_sites(id uuid primary key, passport_network text, region_key text,
      passport_city_code text, passport_azk_code text, label text, address text, network_key text);
    create table rpv_keycrm_history(kind text, source_key text, order_no text, period_date date,
      buyer text, azk_code text, site_id uuid, link_basis text, status text, amount_uah numeric,
      profit_crm_uah numeric, item_name text, quantity numeric, unit text, supplier_phone text,
      recorded_rpv_m3 numeric, confirmed_pumped_m3 numeric, source_data jsonb not null default '{}',
      primary key(kind, source_key));
    create table rpv_keycrm_owner_review_20261127(source_key text primary key, service_day date, rpv_qty numeric);
    create table rpv_keycrm_contractor_visits(order_no text, supplier_phone text, evidence text);
    create function public.rpv_archive_phone(raw text) returns text language sql immutable strict set search_path='' as $$
      select case when d ~ '^380[0-9]{9}$' then '+'||d when d ~ '^0[0-9]{9}$' then '+38'||d end
      from (select regexp_replace(raw,'[^0-9]','','g') d)t $$;
    create view rpv_supplier_archived_jobs with (security_invoker=true) as select order_no, rpv_archive_phone(supplier_phone) phone,
      bool_or(evidence='order_item') assigned from rpv_keycrm_contractor_visits
      where rpv_archive_phone(supplier_phone) is not null group by order_no, rpv_archive_phone(supplier_phone);
    grant select on public.rpv_supplier_archived_jobs to service_role;
    create view rpv_keycrm_included_orders as select * from rpv_keycrm_history
      where kind='order' and replace(upper(trim(coalesce(status,''))),'Ё','Е')
        not in ('ОТМЕНЕН','ОТМЕНЕНО','СКАСОВАНО','CANCELLED','CANCELED');
    create function rpv_archive_upg_rpv(p_buyer text,p_status text,p_fact numeric,p_data jsonb)
      returns numeric language sql immutable set search_path='' as $$
      select case when p_buyer='UPG' and p_status in ('ВЫПОЛНЕН','ЗАМОВЛЕННЯ ВИКОНАНЕ','АКТ ПІДПИСАНИЙ_',
        'К ОПЛАТЕ','ФОРМУВАННЯ РАХУНКУ','ОПЛАЧЕН ЗАКАЗЧИКОМ') and vol>0 then greatest(10::numeric,vol) end
      from (select coalesce(p_fact,(select sum((j->>2)::numeric) from jsonb_array_elements(p_data->'report_services') j
        where j->>0='РПВ' and j->>1='м³' and j->>3='позиція CRM')) vol)t $$;
    create table rpv_office_archive_reads(actor uuid, read_day date, hits integer, primary key(actor,read_day));
    create function rpv_office_archive_allow(p_actor uuid) returns boolean language sql set search_path='' as $$
      with hit as (insert into public.rpv_office_archive_reads select p_actor,(now() at time zone 'Europe/Kyiv')::date,1
        from public.admin_users where user_id=p_actor and is_active and role in ('owner','admin','dispatcher')
        on conflict(actor,read_day) do update set hits=public.rpv_office_archive_reads.hits+1
        where public.rpv_office_archive_reads.hits<40 returning 1) select exists(select from hit) $$;
    create table applications(id uuid primary key, application_number text, contractor_id uuid, status text,
      title text, description text, address text, customer_site_id uuid, azk_code text, actual_volume numeric,
      scheduled_at timestamptz, created_at timestamptz, payout_accrued_at timestamptz,
      payout_version bigint default 0, unit_price numeric, payout_amount numeric, payout_status text,
      paid_at timestamptz, payout_receipt_file_id text, payout_receipt_type text, payout_receipt_name text);
    create table rpv_service_reports(application_id uuid, work_date date, state text);
    create table rpv_offline_assignments(application_id uuid primary key, card_id uuid);
    create table rpv_order_archives(application_id uuid primary key, archived_by uuid, archived_at timestamptz default now());
  `);
  const finance = await fs.readFile(new URL('../../supabase/migrations/20261114201146_contractor_debt_history.sql', import.meta.url), 'utf8');
  await db.exec(finance.slice(finance.indexOf('create or replace view public.rpv_finance_entries'), finance.indexOf('create table public.rpv_payout_events')));
  await db.query(`insert into admin_users values
    ($1,'owner',true,'Owner'),($2,'admin',true,'Admin'),($3,'dispatcher',true,'Dispatcher'),
    ($4,'owner',false,'Revoked'),($5,'viewer',true,'Viewer')`,
  [actors.owner, actors.admin, actors.dispatcher, actors.revoked, actors.viewer]);
  await db.query(`insert into contractors(id,phone,first_name,region_name,region_code) values
    ($1,'099 000 00 01','Тест Альфа','Київ','UA80'),($2,null,'Тест без телефону','Полтава','UA53')`, [id(101),id(102)]);
  await db.query(`insert into rpv_supplier_archive_cards(id,phone,card_title,office_note) values
    ($1,$5,'Альфа','РПВ, Глеваха'),($2,$5,'Альфа дубль','Другий запис тієї ж людини'),
    ($3,$6,'Бета','Полтава'),($4,$7,'Резерв','Резервний підрядник')`,
  [id(1),id(2),id(3),id(4),phone(1),phone(2),phone(3)]);
  await db.query(`insert into rpv_supplier_profile_labels values
    ($1,'Тест Альфа',array['Глеваха','Київ']),($2,'Тест Бета',array['Полтава']),($3,'Тест Резерв',array['Київ'])`,
  [phone(1),phone(2),phone(3)]);
  await db.query(`insert into rpv_customer_sites values
    ($1,'UPG','self','UA80000000000093317','001','Тест АЗК Київ','Тестова адреса Київ'),
    ($2,'WOG','self','UA53080370010041550','002','Тест АЗК Полтава','Тестова адреса Полтава')`, [id(501),id(502)]);

  async function order(no,{day='2026-01-02',status='ВЫПОЛНЕН',network='UPG',site=id(501),actual=null,services=[],extra={}}={}) {
    await db.query(`insert into rpv_keycrm_history(kind,source_key,order_no,period_date,buyer,site_id,status,confirmed_pumped_m3,source_data)
      values('order',$1,$1,$2,$3,$4,$5,$6,$7)`, [String(no),day,network,site,status,actual,JSON.stringify({report_services:services,...extra})]);
  }
  async function visit(no,who,evidence='order_item') {
    await db.query('insert into rpv_keycrm_contractor_visits values($1,$2,$3)',[String(no),typeof who==='number'?phone(who):who,evidence]);
  }
  let itemNo=0;
  async function item(no,who,quantity,price,{name='РПВ',unit='м³'}={}) {
    await db.query(`insert into rpv_keycrm_history(kind,source_key,order_no,supplier_phone,quantity,item_name,unit,source_data)
      values('item',$1,$2,$3,$4,$5,$6,$7)`, [`item-${++itemNo}`,String(no),phone(who),quantity,name,unit,JSON.stringify({'Цена закупки CRM, грн':price})]);
  }
  async function app(n,{who=id(101),day='2026-01-10',status='completed',volume=null,amount=0,rate=0,paid='pending',site=id(501),description='Відкачування РПВ',offline=null,archived=false}={}) {
    await db.query(`insert into applications(id,application_number,contractor_id,status,title,description,address,customer_site_id,azk_code,
      actual_volume,scheduled_at,created_at,payout_accrued_at,unit_price,payout_amount,payout_status,paid_at)
      values($1,$2,$3,$4,'Тестова робота',$5,'Тестова адреса',$6,'001',$7,$8,$8,$8,$9,$10,$11,$12)`,
    [id(n),`TEST-${n}`,who,status,description,site,volume,`${day}T12:00:00+02:00`,rate,amount,paid,paid==='paid'?`${day}T13:00:00+02:00`:null]);
    if(status==='completed') await db.query("insert into rpv_service_reports values($1,$2,'approved')",[id(n),day]);
    if(offline) await db.query('insert into rpv_offline_assignments values($1,$2)',[id(n),offline]);
    if(archived) await db.query('insert into rpv_order_archives(application_id,archived_by) values($1,$2)',[id(n),actors.owner]);
  }
  await order(101,{actual:7,services:[['РПВ','м³',7,'первинний акт']]});
  await visit(101,1); await visit(101,'099 000 00 01','comment'); await item(101,1,7,100);
  await order(102,{day:'2026-01-03',network:'WOG',site:id(502),services:[
    ['Жир · відкачування й очищення','м³',5,'первинний акт'],['Прочищення','пог. м',12.5,'первинний акт'],['Жир · розмивання','послуга',2,'первинний акт']]});
  await visit(102,1); await item(102,1,5,100,{name:'Жир',unit:'м³'}); await item(102,1,12.5,20,{name:'Прочищення',unit:'пог. м'}); await item(102,1,2,50,{name:'Розмивання',unit:'послуга'});
  await order(103,{day:'2026-01-04',actual:99,services:[['РПВ','м³',99,'первинний акт']],
    extra:{'Комментарий менеджера':'Виконавець Бета: +380 (99) 000-00-02. РПВ 99 м³.'}}); await visit(103,2,'comment');
  await order(104,{day:'2026-01-05',status:' отменён ',actual:80,services:[['РПВ','м³',80,'первинний акт']]}); await visit(104,3); await item(104,3,80,100);
  await order(105,{day:'2026-01-06',actual:20,services:[['РПВ','м³',20,'первинний акт']]}); await visit(105,1); await visit(105,2); await item(105,1,1,100); await item(105,2,1,200);
  await order(106,{day:'2026-01-07',network:'WOG',site:id(502),services:[
    ['Прочищення','м³',8,'позиція CRM'],['Жир · відкачування й очищення','шт.',2,'позиція CRM'],['Жир · розмивання','м³',3,'позиція CRM']]}); await visit(106,1);
  await order(107,{day:'2026-02-01',status:'ОПЛАЧЕН ЗАКАЗЧИКОМ',actual:3,services:[['РПВ','м³',3,'первинний акт']],
    extra:{'Оплаченные расходы по журналу, грн':99999,'Оплаченные поступления по журналу, грн':100000}}); await visit(107,1); await item(107,1,3,10);
  await order(108,{day:'2026-01-08',actual:4,services:[['РПВ','м³',4,'первинний акт']]});
  await order(109,{day:'2026-01-09',status:'НОВИЙ',services:[['РПВ','м³',2,'позиція CRM']]}); await visit(109,4);
  await order(110,{day:'2026-03-01',status:'К ОПЛАТЕ',actual:10,services:[['РПВ','м³',10,'позиція CRM']]}); await visit(110,1);
  await order(111,{day:'2026-01-20',actual:6,services:[['РПВ','м³',6,'первинний акт']],
    extra:{primary_act_date:'2025-12-20',report_day:'2026-02-20'}}); await visit(111,1);
  await db.query('insert into rpv_keycrm_owner_review_20261127 values($1,$2,$3)',['111','2026-03-20',6]);
  await app(201,{volume:2.5,rate:200});
  await app(202,{day:'2026-01-11'});
  await app(203,{who:id(102),day:'2026-01-12',volume:3,amount:600,paid:'paid',site:id(502)});
  await app(204,{day:'2026-01-13',status:'cancelled',volume:99,amount:9900});
  await app(205,{day:'2026-01-14',status:'assigned',volume:30,amount:3000});
  await app(206,{who:null,day:'2026-01-15',volume:1,amount:80,offline:id(3)});
  await app(207,{day:'2026-01-16',volume:7,amount:1000,archived:true});
  const migration = await fs.readFile(new URL('../../supabase/migrations/20261129070808_contractor_overview.sql', import.meta.url),'utf8');
  if(!migration.trim()) throw new Error('Contractor overview migration has not been written yet');
  await db.exec(migration);
  const beforeEvidence=await snapshotContractorData(db);
  if(evidence) {
    for(const name of ['20261129075920_contractor_comment_evidence.sql','20261129080351_contractor_note_context_guards.sql']) {
      const correction=await fs.readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url),'utf8');
      if(!correction.trim()) throw new Error(`Contractor migration has not been written yet: ${name}`);
      await db.exec(correction);
    }
    if(statistics) {
      // Existing contractor/archive regressions must exercise the current shared
      // note parser after the all-history migration, not only its old definition.
      const current=await fs.readFile(new URL('../../supabase/migrations/20261129091636_all_history_statistics.sql', import.meta.url),'utf8');
      if(!current.trim()) throw new Error('All-history statistics migration has not been written yet');
      await db.exec(current);
    }
  }

  async function report(filters={},actor=actors.owner,role='authenticated') {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[actor||'']);
    await db.exec(`set role ${role}`);
    try {
      return (await db.query('select public.rpv_contractor_overview($1,$2,$3,$4,$5,$6,$7,$8,$9) result',[
        filters.from??null,filters.to??null,filters.query??'',filters.page??0,filters.view??'groups',
        filters.contractor??null,filters.network??null,filters.region??null,filters.service??null,
      ])).rows[0].result;
    } finally { await db.exec('reset role'); }
  }
  async function card(no,text) {
    await db.query(`insert into rpv_keycrm_history(kind,source_key,order_no,source_data)
      values('card',$1,$2,$3)`,[`card-${no}`,String(no),JSON.stringify({'Текст карточки при просмотре':text})]);
  }
  return {db,report,order,visit,item,app,card,beforeEvidence};
  } catch (error) {
    await db.close();
    throw error;
  }
}
