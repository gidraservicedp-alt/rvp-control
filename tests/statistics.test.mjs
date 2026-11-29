import fs from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createContractorDb, id, actors, snapshotContractorData } from './fixtures/contractor-statistics.mjs';

const migration = new URL('../supabase/migrations/20261129091636_all_history_statistics.sql', import.meta.url);
const sum = (rows, key) => rows.reduce((value, row) => value + (row[key] ?? 0), 0);
const day = value => ({ from: value, to: value });

test('all-history statistics aggregates every eligible deal with sourced quantities and guarded finances', async t => {
  const { db, order, visit, item, app, card } = await createContractorDb({ statistics: false });
  try {
    // Keep only synthetic people, sites and auth metadata; seed an isolated deal history.
    await db.exec(`truncate applications, rpv_service_reports, rpv_offline_assignments, rpv_order_archives,
      rpv_keycrm_history, rpv_keycrm_owner_review_20261127, rpv_keycrm_contractor_visits;
      insert into rpv_keycrm_history(kind,source_key,order_no,period_date,buyer,status,source_data)
      select 'order','BULK-'||g,'BULK-'||g,(date '2018-01-01'+(g%40)*interval '1 month')::date,
        'BULK','ВЫПОЛНЕН',jsonb_build_object('report_services',
          jsonb_build_array(jsonb_build_array('Вивіз сміття','послуга',1,'позиція CRM')))
      from generate_series(1,1107) g;`);

    await order('STAT-001', { day: '2026-01-10', actual: 7, services: [['РПВ', 'м³', 7, 'первинний акт']],
      extra: { primary_act_date: '2017-12-31', report_day: '2026-01-11' } });
    await db.query('insert into rpv_keycrm_owner_review_20261127 values($1,$2,$3)', ['STAT-001', '2026-01-12', 8]);
    await visit('STAT-001', 1); await item('STAT-001', 1, 7, 100);
    await order('STAT-002', { day: '2026-06-01', network: 'WOG', site: id(502),
      services: [['Прочищення', 'пог. м', 12.5, 'позиція CRM']] });
    await order('STAT-003', { day: '2026-06-02', extra: {
      'Комментарий менеджера': 'Тест Альфа 0990000001. РПВ 7,5 куба. 1м3-123,45.',
    } });
    await order('STAT-004', { day: '2026-06-03', services: [['РПВ', 'м³', null, 'позиція CRM']], extra: {
      'Комментарий менеджера': 'Тест Альфа 0990000001. РПВ від 3 до 4 кубів.',
    } });
    await order('STAT-005', { day: '2026-06-04', actual: 20, services: [['РПВ', 'м³', 20, 'первинний акт']], extra: {
      'Оплаченные расходы по журналу, грн': 999999, 'Оплаченные поступления по журналу, грн': 888888,
    } });
    await visit('STAT-005', 1); await visit('STAT-005', '099 000 00 01', 'comment'); await visit('STAT-005', 2);
    await item('STAT-005', 1, 1, 10); await item('STAT-005', 2, 1, 20);
    await order('STAT-006', { day: '2026-06-05', status: ' отменён ', actual: 500 });
    await order('STAT-007', { day: '2026-06-06', status: 'К ОПЛАТЕ', actual: 30,
      services: [['РПВ', 'м³', 30, 'позиція CRM']] });
    await order('STAT-008', { day: null, actual: 1, services: [['РПВ', 'м³', 1, 'первинний акт']] });
    await order('STAT-009', { day: '2040-05-01', actual: 2, services: [['РПВ', 'м³', 2, 'первинний акт']] });
    await order('STAT-010', { day: '2026-08-01', actual: 0, services: [['РПВ', 'м³', null, 'позиція CRM']], extra: {
      primary_act_date: '2026-02-30', report_day: '2026-06-07',
      'Комментарий менеджера': 'Тест Альфа 0990000001. РПВ 12 м³.',
    } });
    await db.query('insert into rpv_keycrm_owner_review_20261127 values($1,$2,$3)', ['STAT-010', '2026-05-31', 9]);
    await order('STAT-011', { day: '2026-08-02', services: [['РПВ', 'м³', 6, 'перевірка власника']],
      extra: { primary_act_date: 'invalid', report_day: '2026-02-30' } });
    await db.query('insert into rpv_keycrm_owner_review_20261127 values($1,$2,$3)', ['STAT-011', '2026-06-08', 6]);
    await order('STAT-012', { day: '2026-06-15', network: 'WOG', site: id(502), services: [
      ['Жир · відкачування й очищення', 'м³', 3, 'первинний акт'],
      ['Жир · розмивання', 'послуга', 2, 'позиція CRM'],
      ['Прочищення', 'м³', 99, 'позиція CRM'],
    ] });
    await db.query(`update rpv_keycrm_history set amount_uah=case source_key
      when 'STAT-001' then 1000 when 'STAT-002' then 250 when 'STAT-005' then 300 end
      where kind='order' and source_key in ('STAT-001','STAT-002','STAT-005')`);

    await app(601, { day: '2026-06-10', volume: 3, rate: 10 });
    await db.query('update rpv_service_reports set work_date=$1 where application_id=$2', ['2026-06-08', id(601)]);
    await db.query(`insert into rpv_service_reports values($1,'2026-06-09','approved'),($1,'2099-01-01','draft')`, [id(601)]);
    await app(602, { day: '2026-06-11', who: id(102), volume: 2, amount: 20, paid: 'paid', site: id(502) });
    await app(603, { day: '2026-06-12', volume: 5, amount: 50, archived: true });
    await app(604, { day: '2026-06-13', status: 'cancelled', volume: 900, amount: 900 });
    await app(605, { day: '2026-06-13', who: null, volume: 4, amount: 40 });
    await app(606, { day: '2040-06-01', status: 'assigned', volume: 100, amount: 100 });
    await app(607, { day: '2026-06-16', who: id(102), volume: 1.5, site: id(502) });
    await db.query('update applications set created_at=null,scheduled_at=null,payout_accrued_at=null where id=$1', [id(607)]);
    await db.query('update rpv_service_reports set work_date=null where application_id=$1', [id(607)]);
    await app(608, { day: '2026-06-14', volume: 99, amount: 10, description: 'Доставка обладнання', site: id(502) });

    const snapshot = await snapshotContractorData(db);
    const sql = await fs.readFile(migration, 'utf8');
    assert.ok(sql.trim(), 'statistics migration must be ready');
    await db.exec(sql);
    assert.deepEqual(await snapshotContractorData(db), snapshot, 'aggregate migration must not rewrite historical records');

    async function report(filters = {}, actor = actors.owner, role = 'authenticated') {
      await db.exec('reset role');
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actor || '']);
      await db.exec(`set role ${role}`);
      try {
        return (await db.query('select public.rpv_statistics($1,$2,$3,$4) result', [
          filters.from ?? null, filters.to ?? null, filters.source ?? 'all', filters.network ?? null,
        ])).rows[0].result;
      } finally { await db.exec('reset role'); }
    }

    await t.test('all-time includes more than 1000 deals, unassigned and non-RPV work, native archives and future records', async () => {
      const r = await report();
      assert.equal(r.summary.orders, 1125);
      assert.equal(r.summary.completed_orders, 1123);
      assert.equal(r.summary.keycrm_orders, 1118);
      assert.equal(r.summary.native_orders, 7);
      assert.equal(r.summary.excluded_cancelled_orders, 2);
      assert.equal(r.summary.undated_orders, 2);
      assert.equal(r.summary.unassigned_orders, 1114);
      assert.deepEqual(r.source_counts, { keycrm: 1118, rpv: 7 });
      assert.deepEqual(r.bounds, { from: '2017-12-31', to: '2040-06-01' });
      const bulk = await report({ network: 'BULK' });
      assert.equal(bulk.summary.orders, 1107);
      assert.equal(bulk.summary.rpv_orders, 0);
      assert.equal(bulk.summary.rpv_order_m3, null);
      assert.equal(bulk.monthly.filter(row => row.orders > 0).length, 40, 'history cannot be clipped to the last 30 observations');
      assert.equal((await report(day('2026-06-12'))).summary.native_orders, 1, 'native archive markers do not remove completed work');
      assert.equal((await report({ from: '2040-01-01' })).summary.orders, 2, 'future records remain visible in explicit all-history reporting');
    });

    await t.test('each deal contributes once even when it has multiple contractors, item lines and approved reports', async () => {
      const crm = await report(day('2026-06-04'));
      assert.equal(crm.summary.orders, 1);
      assert.equal(crm.summary.completed_orders, 1);
      assert.equal(crm.summary.rpv_confirmed_m3, 20);
      assert.equal(crm.summary.rpv_order_m3, 20);
      assert.equal(crm.finance.crm_procurement_uah, 30);
      assert.equal(crm.finance.crm_procurement_orders, 1);
      const native = await report(day('2026-06-09'));
      assert.equal(native.summary.orders, 1);
      assert.equal(native.summary.rpv_order_m3, 3);
      assert.equal(native.finance.accrued_uah, 30);
      assert.equal((await report(day('2026-06-10'))).summary.orders, 0, 'approved work date takes precedence over creation/accrual date');
    });

    await t.test('source, network and inclusive date filters reconcile while undated/source context remains explicit', async () => {
      const crm = await report({ source: 'keycrm' });
      const native = await report({ source: 'rpv' });
      assert.equal(crm.summary.orders, 1118);
      assert.equal(native.summary.orders, 7);
      assert.equal(crm.summary.orders + native.summary.orders, 1125);
      assert.equal(crm.summary.native_orders, 0);
      assert.equal(native.summary.keycrm_orders, 0);
      const upg = await report({ network: ' UPG ' });
      assert.equal(upg.summary.orders, 13);
      assert.deepEqual(upg.source_counts, { keycrm: 9, rpv: 4 });
      const selected = await report({ from: '2026-06-01', to: '2026-06-30' });
      assert.equal(selected.summary.orders, 13);
      assert.equal(selected.summary.completed_orders, 12);
      assert.equal(selected.summary.undated_orders, 2, 'date-filtered report explains excluded undated records');
      assert.deepEqual(selected.source_counts, { keycrm: 1118, rpv: 7 });
      assert.equal(selected.summary.rpv_order_m3, 56.5);
      assert.equal((await report({ to: '2026-12-31' })).summary.orders, 1121);
      assert.equal((await report({ ...day('2017-12-31'), source: 'keycrm' })).summary.orders, 1,
        'primary act date wins over report, review and order creation dates');
      assert.equal((await report(day('2026-06-07'))).summary.rpv_confirmed_m3, 9,
        'valid report date wins when primary act date is malformed');
      assert.equal((await report(day('2026-06-08'))).summary.rpv_confirmed_m3, 6,
        'owner review supplies a date when raw source dates are invalid');
    });

    await t.test('confirmed, clear note and other-service quantities retain their meaning and units', async () => {
      const r = await report();
      assert.equal(r.summary.rpv_orders, 15);
      assert.equal(r.summary.completed_rpv_orders, 13);
      assert.equal(r.summary.rpv_confirmed_m3, 60.5);
      assert.equal(r.summary.rpv_note_m3, 7.5);
      assert.equal(r.summary.rpv_order_m3, 68);
      assert.equal(r.summary.grease_m3, 3);
      assert.equal(r.summary.cleaning_m, 12.5);
      assert.equal(r.summary.washing_services, 2);
      assert.equal(r.summary.missing_volume_orders, 2,
        'ambiguous CRM RPV and native work without a classified measurable service both need review');
      assert.equal(r.summary.volume_review_orders, 2);
      const note = await report(day('2026-06-02'));
      assert.equal(note.summary.rpv_confirmed_m3, null);
      assert.equal(note.summary.rpv_note_m3, 7.5);
      assert.equal(note.summary.rpv_order_m3, 7.5);
      const pending = await report(day('2026-06-06'));
      assert.equal(pending.summary.orders, 1);
      assert.equal(pending.summary.completed_orders, 0);
      assert.equal(pending.summary.rpv_confirmed_m3, null);
      assert.equal((await report(day('2026-06-14'))).summary.rpv_order_m3, null,
        'a numeric actual_volume on a non-RPV delivery cannot be counted as wastewater');
    });

    await t.test('continuous months reconcile all dated totals, preserve unknown quantities and retain old periods', async () => {
      const r = await report();
      assert.equal(r.monthly.length, 271);
      assert.equal(r.monthly[0].month, '2017-12');
      assert.equal(r.monthly.at(-1).month, '2040-06');
      assert.equal(sum(r.monthly, 'orders') + r.summary.undated_orders, r.summary.orders);
      assert.equal(sum(r.monthly, 'completed_orders') + 2, r.summary.completed_orders);
      assert.equal(sum(r.monthly, 'rpv_confirmed_m3') + 2.5, r.summary.rpv_confirmed_m3);
      assert.equal(sum(r.monthly, 'rpv_note_m3'), r.summary.rpv_note_m3);
      assert.equal(sum(r.monthly, 'rpv_order_m3') + 2.5, r.summary.rpv_order_m3);
      assert.equal(sum(r.statuses, 'count'), r.summary.orders);
      assert.equal(sum(r.networks, 'orders'), r.summary.orders);
      assert.equal(sum(r.regions, 'orders'), r.summary.orders);
      assert.ok(r.options.networks.includes('BULK') && r.options.networks.includes('UPG') && r.options.networks.includes('WOG'));
      assert.ok(r.regions.every(group => group.name !== 'self'));
      const emptyMonth = r.monthly.find(row => row.month === '2022-01');
      assert.equal(emptyMonth.orders, 0);
      assert.equal(emptyMonth.rpv_confirmed_m3, 0);
      const nonRpvMonth = r.monthly.find(row => row.month === '2018-01');
      assert.ok(nonRpvMonth.orders > 0);
      assert.equal(nonRpvMonth.rpv_confirmed_m3, null, 'unknown/no RPV quantities cannot be displayed as confirmed zeros');
      const unclear = await report(day('2026-06-03'));
      assert.equal(unclear.monthly.length, 1);
      assert.equal(unclear.monthly[0].rpv_order_m3, null);
      assert.equal(unclear.monthly[0].missing_volume_orders, 1);
    });

    await t.test('malformed report payloads fall back safely to items and normalized completed statuses keep actual volume', async () => {
      await db.exec('begin');
      try {
        await order('STAT-MALFORMED-OBJECT', { day: '2026-09-01', network: 'SYNTHETIC-SHAPE', site: null,
          extra: { report_services: { invalid: 'object instead of report lines' } } });
        await item('STAT-MALFORMED-OBJECT', 1, 6, 1, { name: 'Прочищення', unit: 'пог. м' });
        await order('STAT-MALFORMED-STRING', { day: '2026-09-02', network: 'SYNTHETIC-SHAPE', site: null,
          extra: { report_services: 'not an array' } });
        await item('STAT-MALFORMED-STRING', 1, 3, 1, { name: 'Жир', unit: 'м³' });
        for (const [index, status] of [' выполнен ', 'акт підписаний', ' акт підписаний_ '].entries()) {
          await order(`STAT-STATUS-${index}`, { day: '2026-09-03', network: 'SYNTHETIC-SHAPE', site: null,
            status, actual: 4 + index, services: [['РПВ', 'м³', 4 + index, 'первинний акт']] });
        }
        const r = await report({ network: 'SYNTHETIC-SHAPE' });
        assert.equal(r.summary.orders, 5);
        assert.equal(r.summary.completed_orders, 5);
        assert.equal(r.summary.rpv_confirmed_m3, 15);
        assert.equal(r.summary.cleaning_m, 6);
        assert.equal(r.summary.grease_m3, 3);
        assert.equal(sum(r.statuses, 'count'), 5);
      } finally { await db.exec('rollback'); }
    });

    await t.test('full CRM card product quantities and filenames never become note volume; explicit request comments remain usable', async () => {
      await db.exec('begin');
      try {
        const fullCard = comment => `Файлы\nsynthetic 20м3.jpg\nПокупатель\nСинтетичний покупець\nКомментарий покупателя\n\nКомментарий менеджера\n${comment}\nТовары (1)\nНайменування\nЦіна\n1 m3`;
        for (let index = 1; index <= 4; index++) {
          await order(`STAT-CARD-${index}`, { day: `2026-10-0${index}`, network: 'SYNTHETIC-CARD', site: null,
            actual: index === 3 ? 4 : null, services: [['РПВ', 'м³', index === 3 ? 4 : null, 'первинний акт']] });
        }
        await card('STAT-CARD-1', fullCard(''));
        await card('STAT-CARD-2', fullCard('РПВ 7,5 м³. Синтетичний коментар.'));
        await card('STAT-CARD-3', fullCard('РПВ 7,5 м³. Синтетичний коментар.'));
        await card('STAT-CARD-4', 'Синтетична заявка без інтерфейсу CRM. РПВ 6,25 куба.');
        const r = await report({ network: 'SYNTHETIC-CARD' });
        assert.equal(r.summary.orders, 4, 'uncertain quantity cannot discard the archived deal');
        assert.equal(r.summary.rpv_confirmed_m3, 4);
        assert.equal(r.summary.rpv_note_m3, 13.75);
        assert.equal(r.summary.rpv_order_m3, 17.75);
        const products = await report({ ...day('2026-10-01'), network: 'SYNTHETIC-CARD' });
        assert.equal(products.summary.orders, 1);
        assert.equal(products.summary.rpv_order_m3, null, 'product placeholder and filename are not actual work or requested volume');
        assert.equal(products.summary.missing_volume_orders, 1);
        const comment = await report({ ...day('2026-10-02'), network: 'SYNTHETIC-CARD' });
        assert.equal(comment.summary.rpv_note_m3, 7.5);
        assert.equal(comment.summary.rpv_confirmed_m3, null);
        const confirmed = await report({ ...day('2026-10-03'), network: 'SYNTHETIC-CARD' });
        assert.equal(confirmed.summary.rpv_confirmed_m3, 4);
        assert.equal(confirmed.summary.rpv_note_m3, null);
        assert.equal(confirmed.summary.volume_review_orders, 1);
      } finally { await db.exec('rollback'); }
    });

    await t.test('finance distinguishes native settlement from CRM order amounts and procurement without inventing debt', async () => {
      for (const actor of [actors.owner, actors.admin]) {
        const r = await report({}, actor);
        assert.equal(r.financial_access, true);
        assert.equal(r.finance.accrued_uah, 150);
        assert.equal(r.finance.paid_uah, 20);
        assert.equal(r.finance.debt_uah, 130);
        assert.equal(r.finance.missing_amount_orders, 1);
        assert.equal(r.finance.crm_amount_uah, 1550);
        assert.equal(r.finance.crm_amount_orders, 3);
        assert.equal(r.finance.crm_procurement_uah, 730);
        assert.equal(r.finance.crm_procurement_orders, 2);
        assert.equal(sum(r.finance.monthly, 'accrued_uah'), 150);
        assert.equal(sum(r.finance.monthly, 'debt_uah'), 130);
        assert.doesNotMatch(JSON.stringify(r), /999999|888888/);
      }
      const crm = await report({ source: 'keycrm' });
      assert.ok(crm.finance.debt_uah == null || crm.finance.debt_uah === 0);
      assert.ok(crm.finance.paid_uah == null || crm.finance.paid_uah === 0);
      assert.equal(crm.finance.crm_procurement_uah, 730);
      const dispatcher = await report({}, actors.dispatcher);
      assert.equal(dispatcher.financial_access, false);
      assert.equal(dispatcher.finance, null);
      assert.equal(dispatcher.summary.orders, 1125);
      const inspect = value => {
        if (!value || typeof value !== 'object') return;
        for (const [key, child] of Object.entries(value)) {
          assert.ok(!/_uah$|^crm_(amount|procurement)_orders$/.test(key), `dispatcher finance leak: ${key}`);
          inspect(child);
        }
      };
      inspect(dispatcher);
    });

    await t.test('empty filters return truthful zero totals and invalid filters are rejected', async () => {
      const empty = await report({ network: 'NO-SUCH-SYNTHETIC-NETWORK' });
      assert.equal(empty.summary.orders, 0);
      assert.equal(empty.summary.rpv_order_m3, 0);
      assert.equal(empty.summary.undated_orders, 0);
      assert.deepEqual(empty.statuses, []);
      assert.deepEqual(empty.bounds, { from: null, to: null });
      for (const filters of [{ from: '2026-06-02', to: '2026-06-01' }, { source: 'invalid' },
        { network: 'x'.repeat(121) }, { from: '1999-12-31' }, { to: '2101-01-01' }]) {
        await assert.rejects(report(filters), e => e.code === '22023');
      }
    });

    await t.test('office access and shared quota are enforced without limiting the active owner', async () => {
      await db.query("insert into admin_users values($1,'accountant',true,'Synthetic accountant')", [id(906)]);
      for (const [actor, role] of [[null, 'anon'], [null, 'authenticated'], [actors.revoked, 'authenticated'],
        [actors.outsider, 'authenticated'], [actors.viewer, 'authenticated'], [id(906), 'authenticated']]) {
        await assert.rejects(report({}, actor, role), e => e.code === '42501');
      }
      await db.query(`insert into rpv_office_archive_reads values($1,(now() at time zone 'Europe/Kyiv')::date,80)
        on conflict(actor,read_day) do update set hits=80`, [actors.owner]);
      assert.equal((await report()).summary.orders, 1125);
      for (const actor of [actors.admin, actors.dispatcher]) {
        await db.query(`insert into rpv_office_archive_reads values($1,(now() at time zone 'Europe/Kyiv')::date,39)
          on conflict(actor,read_day) do update set hits=39`, [actor]);
        assert.equal((await report({}, actor)).summary.orders, 1125);
        assert.deepEqual(await report({}, actor), { limited: true });
      }
      await assert.rejects(report({}, actors.revoked), e => e.code === '42501');
    });

    await t.test('statistics never changes source business records', async () => {
      assert.deepEqual(await snapshotContractorData(db), snapshot);
    });
  } finally { await db.close(); }
});
