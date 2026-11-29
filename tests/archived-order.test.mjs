import fs from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createContractorDb, id, phone, actors, snapshotContractorData } from './fixtures/contractor-statistics.mjs';

// Synthetic records only. Exercise the real PostgreSQL function and permissions.
const migration = new URL('../supabase/migrations/20261129083427_archived_order_detail.sql', import.meta.url);

test('archived order detail preserves evidence, access rules and source records', async t => {
  const { db, order, visit, item, card } = await createContractorDb();
  try {
    const beforeMigration = await snapshotContractorData(db);
    const sql = await fs.readFile(migration, 'utf8');
    assert.ok(sql.trim(), 'archive detail migration must be ready');
    await db.exec(sql);
    assert.deepEqual(await snapshotContractorData(db), beforeMigration, 'adding a read API cannot rewrite history');

    await order('TEST-401', { day: '2026-05-01', actual: 4, services: [['РПВ', 'м³', 4, 'первинний акт']], extra: {
      primary_act_date: '2026-05-10', report_day: '2026-05-11',
      'Комментарий менеджера': 'Тест Альфа +380 (99) 000-00-01. РПВ 7,5 м³. PRIVATE-COMMENT. 1м3-123,45.',
      'Детализация': 'PRIVATE-DETAIL. Телефон замовника +380990000099.',
      attachment_names: ['synthetic-photo.jpg', 'synthetic-photo.jpg', 'https://example.invalid/private.pdf', { url: 'https://example.invalid/other.pdf' }],
      reviewed_crm_files: ['synthetic-table.csv'],
      primary_act_file: 'synthetic-act.pdf', reviewed_primary_act_file: 'synthetic-review.pdf',
      'Оплаченные расходы по журналу, грн': 999999, 'Оплаченные поступления по журналу, грн': 888888,
    } });
    await db.query('update rpv_keycrm_history set amount_uah=100.25 where kind=$1 and source_key=$2', ['order', 'TEST-401']);
    await db.query('insert into rpv_keycrm_owner_review_20261127 values($1,$2,$3)', ['TEST-401', '2026-05-12', 3]);
    await visit('TEST-401', 1); await visit('TEST-401', '099 000 00 01', 'comment');
    await item('TEST-401', 1, 4, 10);
    await card('TEST-401', 'PRIVATE-CARD. Тест Альфа 0990000001. РПВ 8 куб.');

    await order('TEST-402', { day: '2026-05-02', extra: {
      'Комментарий менеджера': 'Тест Альфа 099 000 00 01. РПВ 7,5 м³. PRIVATE-NOTE. 1м3-123,45.',
    } });
    await order('TEST-403', { day: '2026-05-03', extra: {
      'Комментарий менеджера': 'Тест Альфа 0990000001. РПВ від 3 до 4 м³.',
    } });
    await order('TEST-404', { day: '2026-05-04', actual: 5, services: [['РПВ', 'м³', 5, 'первинний акт']], extra: {
      'Комментарий менеджера': 'Тест Бета 0990000002. РПВ 5 м³.',
    } });
    await visit('TEST-404', 1); await item('TEST-404', 1, 5, 10);
    await order('TEST-405', { day: '2026-05-05', extra: { report_services: null } });
    await visit('TEST-405', 1);
    await item('TEST-405', 1, 6.25, 10);
    await item('TEST-405', 1, 12.5, 2, { name: 'Прочищення', unit: 'пог. м' });
    await item('TEST-405', 1, 2, 1, { name: 'Розмивання', unit: 'послуга' });
    await item('TEST-405', 1, 9, 'not-a-price', { name: 'Прочищення', unit: 'м³' });
    await item('TEST-405', 1, 8, 'not-a-price', { name: 'Розмивання', unit: 'м³' });
    await item('TEST-405', 1, -3, 'not-a-price', { name: 'Жир', unit: 'м³' });
    await order('TEST-406', { day: '2026-05-06', status: ' отменён ', actual: 99 });
    await order('TEST-407', { day: '2026-05-07', status: 'НОВИЙ', actual: 99 });
    await order('TEST-408', { day: '2026-05-08', extra: {
      'Комментарий менеджера': 'Тест Альфа 0990000001. Тест Бета 0990000002. РПВ 14 куб.',
    } });
    await order('TEST-409', { day: '2026-05-09', extra: {
      'Комментарий менеджера': 'Тест Альфа 0990000001. РПВ 12 куб.',
    } });
    await db.query('insert into rpv_keycrm_owner_review_20261127 values($1,$2,$3)', ['TEST-409', '2026-05-09', 9]);
    await order('TEST-410', { day: '2026-05-10', actual: 3, services: [['РПВ', 'м³', 3, 'PRIVATE-EVIDENCE +380990000099']] });
    await order('TEST-0402', { day: '2026-05-09', actual: 2, services: [['РПВ', 'м³', 2, 'первинний акт']] });
    const sourceSnapshot = await snapshotContractorData(db);

    async function detail(no, actor = actors.owner, role = 'authenticated') {
      await db.exec('reset role');
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actor || '']);
      await db.exec(`set role ${role}`);
      try {
        return (await db.query('select public.rpv_archived_order($1) result', [no])).rows[0].result;
      } finally { await db.exec('reset role'); }
    }

    await t.test('exact archive key, authoritative date and confirmed actual survive the detail response', async () => {
      const r = await detail(' TEST-401 ');
      assert.equal(r.order_no, 'TEST-401');
      assert.equal(r.completed, true);
      assert.equal(r.day, '2026-05-10');
      assert.equal(r.date_basis, 'первинний акт');
      assert.equal(r.site_id, id(501));
      assert.equal(r.network, 'UPG');
      assert.equal(r.region, 'Київ', 'routing region_key=self cannot appear as a geographic label');
      assert.equal(r.rpv_confirmed_m3, 4);
      assert.equal(r.rpv_order_m3, 4);
      assert.equal(r.rpv_note_m3, null);
      assert.equal(r.volume_basis, 'confirmed');
      assert.equal(r.volume_review, true);
      assert.equal((await detail('TEST-0402')).rpv_order_m3, 2, 'archive keys must not be numerically coerced');
      assert.equal((await detail('TEST-402')).rpv_order_m3, 7.5);
      const reviewed = await detail('TEST-409');
      assert.equal(reviewed.rpv_confirmed_m3, 9, 'owner-reviewed actual is used when the original confirmed value is absent');
      assert.equal(reviewed.rpv_order_m3, 9);
      assert.equal(reviewed.volume_basis, 'confirmed');
      assert.equal(reviewed.volume_review, true);
    });

    await t.test('contractor identity is deduplicated and lower priority conflicts stay unassigned', async () => {
      const same = await detail('TEST-401');
      assert.equal(same.contractors.filter(c => c.phone === phone(1)).length, 1);
      assert.equal(same.contractors[0].assigned, true);
      assert.equal(same.contractors[0].assignment_basis, 'order_item');
      const conflict = await detail('TEST-404');
      const assigned = conflict.contractors.find(c => c.phone === phone(1));
      const mentioned = conflict.contractors.find(c => c.phone === phone(2));
      assert.equal(assigned.assigned, true);
      assert.equal(assigned.assignment_basis, 'order_item');
      assert.equal(mentioned.assigned, false);
      assert.equal(mentioned.assignment_basis, 'conflict');
      const shared = await detail('TEST-408');
      assert.equal(shared.contractors.filter(c => c.assigned).length, 2);
      assert.equal(new Set(shared.contractors.map(c => c.phone)).size, 2);
      assert.equal(shared.rpv_order_m3, 14, 'whole-order quantity is represented once, not once per contractor');
    });

    await t.test('clear note volume remains a sourced estimate and ambiguous notes require review', async () => {
      const note = await detail('TEST-402');
      assert.equal(note.rpv_confirmed_m3, null);
      assert.equal(note.rpv_order_m3, 7.5);
      assert.equal(note.rpv_note_m3, 7.5);
      assert.equal(note.volume_basis, 'comment');
      assert.match(note.volume_note, /7[,.]5/);
      assert.doesNotMatch(note.volume_note, /PRIVATE|099|123[,.]45/);
      const unclear = await detail('TEST-403');
      assert.equal(unclear.rpv_confirmed_m3, null);
      assert.equal(unclear.rpv_order_m3, null);
      assert.equal(unclear.volume_review, true);
      const unfinished = await detail('TEST-407');
      assert.equal(unfinished.completed, false);
      assert.equal(unfinished.rpv_confirmed_m3, null, 'an unfinished record must not present confirmed completed volume');
    });

    await t.test('missing report services fall back to typed item quantities without accepting wrong units', async () => {
      const r = await detail('TEST-405');
      assert.ok(r.services.some(s => s.service === 'РПВ' && s.qty === 6.25 && s.unit === 'м³'));
      assert.ok(r.services.some(s => s.service.includes('Прочищення') && s.qty === 12.5 && s.unit === 'пог. м'));
      assert.ok(r.services.some(s => /розмивання/i.test(s.service) && s.qty === 2 && s.unit === 'послуга'));
      assert.ok(!r.services.some(s => s.qty === 9 || s.qty === 8 || (s.qty != null && s.qty <= 0)),
        'invalid units and nonpositive quantities cannot become typed service quantities');
      assert.equal(r.finance.crm_procurement_uah, 89.5, 'malformed prices are not parsed or inferred');
    });

    await t.test('financial history is explicit procurement, never inferred contractor payment', async () => {
      for (const actor of [actors.owner, actors.admin]) {
        const r = await detail('TEST-401', actor);
        assert.equal(r.financial_access, true);
        assert.equal(r.finance.customer_total_uah, 100.25);
        assert.equal(r.finance.crm_procurement_uah, 40);
        assert.equal(r.finance.payment_state, 'unknown');
        assert.ok(r.sources.some(s => s.text.includes('PRIVATE-COMMENT')));
        assert.ok(r.sources.some(s => s.text.includes('PRIVATE-DETAIL')));
        assert.ok(r.sources.some(s => s.text.includes('PRIVATE-CARD')));
        assert.ok(!JSON.stringify(r.finance).includes('999999'));
        assert.ok(!JSON.stringify(r.finance).includes('888888'));
      }
      assert.equal((await detail('TEST-402')).finance.crm_procurement_uah, null,
        'a price-like number in a comment is not procurement evidence');
    });

    await t.test('dispatcher receives safe operational evidence without raw customer notes or finances', async () => {
      const r = await detail('TEST-401', actors.dispatcher);
      assert.equal(r.financial_access, false);
      assert.equal(r.finance, null);
      assert.deepEqual(r.sources, []);
      assert.equal(r.rpv_confirmed_m3, 4);
      assert.equal(r.contractors[0].phone, phone(1));
      assert.doesNotMatch(JSON.stringify(r), /PRIVATE-|380990000099|999999|888888|123[,.]45/);
      const note = await detail('TEST-402', actors.dispatcher);
      assert.equal(note.rpv_note_m3, 7.5);
      assert.match(note.volume_note, /7[,.]5/);
      assert.doesNotMatch(JSON.stringify(note), /PRIVATE-|123[,.]45/);
      const unsafeEvidence = await detail('TEST-410', actors.dispatcher);
      assert.equal(unsafeEvidence.services[0].qty, 3);
      assert.doesNotMatch(JSON.stringify(unsafeEvidence), /PRIVATE-|380990000099/,
        'free-text report provenance cannot bypass restricted source notes');
    });

    await t.test('file metadata contains existing names, without invented storage links', async () => {
      const r = await detail('TEST-401');
      for (const name of ['synthetic-photo.jpg', 'synthetic-table.csv', 'synthetic-act.pdf', 'synthetic-review.pdf']) {
        assert.ok(r.files.includes(name), `missing known attachment: ${name}`);
      }
      assert.equal(r.files.length, new Set(r.files).size, 'duplicate filename metadata should be deduplicated');
      assert.ok(r.files.every(name => typeof name === 'string' && !/^https?:/i.test(name)));
    });

    await t.test('unknown and excluded orders reveal no detail and invalid keys are rejected', async () => {
      assert.deepEqual(await detail('TEST-MISSING'), { not_found: true });
      assert.deepEqual(await detail('TEST-406'), { not_found: true });
      for (const invalid of [null, '', '   ', 'TEST-401 OR 1=1', '../TEST-401', 'x'.repeat(81)]) {
        await assert.rejects(detail(invalid), e => e.code === '22023', `invalid archive key: ${invalid}`);
      }
    });

    await t.test('anonymous, inactive and nonoffice accounts cannot use the archive detail RPC', async () => {
      await db.query("insert into admin_users values($1,'accountant',true,'Synthetic accountant')", [id(906)]);
      for (const [actor, role] of [[null, 'anon'], [null, 'authenticated'], [actors.revoked, 'authenticated'],
        [actors.viewer, 'authenticated'], [actors.outsider, 'authenticated'], [id(906), 'authenticated']]) {
        await assert.rejects(detail('TEST-401', actor, role), e => e.code === '42501');
      }
    });

    await t.test('the shared daily quota still protects office roles while owner reads remain unrestricted', async () => {
      await db.query(`insert into rpv_office_archive_reads values($1,(now() at time zone 'Europe/Kyiv')::date,40)
        on conflict(actor,read_day) do update set hits=40`, [actors.owner]);
      for (let i = 0; i < 42; i++) assert.equal((await detail('TEST-402')).order_no, 'TEST-402');
      for (const actor of [actors.admin, actors.dispatcher]) {
        await db.query(`insert into rpv_office_archive_reads values($1,(now() at time zone 'Europe/Kyiv')::date,39)
          on conflict(actor,read_day) do update set hits=39`, [actor]);
        assert.equal((await detail('TEST-402', actor)).order_no, 'TEST-402');
        assert.deepEqual(await detail('TEST-402', actor), { limited: true });
      }
      await assert.rejects(detail('TEST-402', actors.revoked), e => e.code === '42501',
        'unlimited owner policy must never bypass revoked access');
    });

    await t.test('detail reads leave source business records unchanged', async () => {
      assert.deepEqual(await snapshotContractorData(db), sourceSnapshot);
    });
  } finally { await db.close(); }
});
