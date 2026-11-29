import test from 'node:test';
import assert from 'node:assert/strict';
import {createContractorDb,id,phone,actors,snapshotContractorData} from './fixtures/contractor-statistics.mjs';

const period=day=>({from:day,to:day});
const moneyKeys=['crm_procurement_uah','native_accrued_uah','native_paid_uah','native_debt_uah'];
const noTotal=value=>value==null||value===0;

test('comment evidence adds known contractors and sourced order volumes without inventing actuals or payments',async t=>{
  const {db,report,order,visit,item,card,beforeEvidence}=await createContractorDb();
  try {
    assert.deepEqual(await snapshotContractorData(db),beforeEvidence,'migration must preserve stored business data');
    const initial=await report();

    await order(301,{day:'2026-04-01',extra:{'Комментарий менеджера':
      'РПВ. Виконавець Альфа +380 (99) 000-00-01. Відкачали 7,5 м³. Ціна 1м3-285,71.'}});
    await order(302,{day:'2026-04-02',actual:4,services:[['РПВ','м³',4,'первинний акт']],extra:{'Комментарий менеджера':
      'Альфа 099 000 00 01. Відкачали 7,5 м3. Повтор контакту: +380990000001.'}});
    await visit(302,1); await item(302,1,4,100);
    await order(303,{day:'2026-04-03',actual:8,services:[['РПВ','м³',8,'первинний акт']],extra:{'Комментарий менеджера':
      'Інший телефон Бета 099-000-00-02. Відкачали 8 м³.'}});
    await visit(303,1); await item(303,1,8,100);
    await order(304,{day:'2026-04-04',extra:{'Комментарий менеджера':
      'РПВ 14 куб\nАльфа +380 (99) 000-00-01\n1м3-285,71\nБета 0990000002\n1м3-246,15'}});
    await order(305,{day:'2026-04-05',extra:{'Комментарий менеджера':
      'Телефон клієнта +380 (99) 000-00-99. РПВ 7 м³.'}});
    await order(306,{day:'2026-04-06',status:' отменён ',extra:{'Комментарий менеджера':
      'Виконавець 0990000001, відкачати 30 м³.'}});
    await db.query(`insert into contractors(id,phone,first_name,region_name,region_code)
      values($1,$2,'Тест тільки РПВ','Київ','UA80')`,[id(103),phone(5)]);
    await order(307,{day:'2026-04-07',extra:{'Комментарий менеджера':'РПВ 5 м³. Виконавець +380990000005.'}});
    await order(308,{day:'2026-04-08'});
    await card(308,'Тестова картка замовлення. Виконавець Альфа: +380 (99) 000-00-01. РПВ 6,25 куба.');
    await order(309,{day:'2026-04-09',extra:{'Комментарий менеджера':'Виконавець 0990000001. РПВ 12 м3.'}});
    await db.query('insert into rpv_keycrm_owner_review_20261127 values($1,$2,$3)',['309','2026-04-09',9]);
    await order(310,{day:'2026-04-10',extra:{'Комментарий менеджера':'Виконавець 0990000001. РПВ від 3 до 4 м³.'}});
    await card(310,'Виконавець Альфа 0990000001. РПВ 20 м³.');
    await order(311,{day:'2026-04-11',services:[['Прочищення','пог. м',20,'позиція CRM']],extra:{'Комментарий менеджера':
      'Виконавець 0990000001. Прочистили 20 пог. м. Ціна 100 грн за метр.'}});
    await order(312,{day:'2026-04-12',extra:{'Комментарий менеджера':'Виконавець Альфа 0990000001. РПВ 7 м³.'}});
    await card(312,'Контакт Бета 0990000002. РПВ 8 м³.');
    await order(313,{day:'2026-04-13',extra:{'Комментарий менеджера':'Альфа 0990000001. РОзмиття 2х резервуаров 60кубов'}});
    await order(314,{day:'2026-04-14',extra:{'Комментарий менеджера':'Альфа 0990000001\n17.08 15м3\n18.08 15м3\n22.08 15м3'}});
    const seeded=await snapshotContractorData(db);

    await t.test('formatted known phone in raw manager comment creates one assignment with transparent volume provenance',async()=>{
      const r=await report({...period('2026-04-01'),view:'orders'});
      assert.equal(r.rows.length,1);
      const job=r.rows[0];
      assert.equal(job.contractor_key,id(1));
      assert.equal(job.evidence,'assigned');
      assert.equal(job.assignment_basis,'manager_comment');
      assert.equal(job.rpv_confirmed_m3,null);
      assert.equal(job.rpv_order_m3,7.5);
      assert.equal(job.rpv_note_m3,7.5);
      assert.equal(job.volume_basis,'comment');
      assert.match(job.volume_note,/7[,.]5/);
      assert.equal(job.volume_review,false);
      assert.equal(job.upg_billable_m3,null,'comment quantity must not generate UPG billing');
      assert.ok(noTotal(r.summary.rpv_m3),'source text is not verified actual volume');
      assert.equal(r.summary.rpv_order_m3,7.5);
      assert.equal(r.summary.rpv_note_m3,7.5);
      assert.equal(r.summary.comment_assigned_orders,1);
      assert.equal(r.summary.volume_review_orders,0);
      assert.equal(job.payment_state,'unknown');
      for(const key of moneyKeys) assert.equal(job[key],null,'a phone or volume note cannot prove price or payment');
      assert.equal((await report({...period('2026-04-01'),view:'mentions'})).rows.length,0);
      const filtered=await report({...period('2026-04-01'),service:'rpv'});
      assert.equal(filtered.total_orders,1,'clear RPV text remains discoverable without a structured service line');
      assert.equal(filtered.rows[0].metrics.rpv_order_m3,7.5);
    });

    await t.test('item assignment and confirmed actual win over duplicate formatted comment phones and conflicting note volume',async()=>{
      const r=await report({...period('2026-04-02'),view:'orders'});
      assert.equal(r.total_assignments,1);
      assert.equal(r.rows.length,1);
      const job=r.rows[0];
      assert.equal(job.assignment_basis,'order_item');
      assert.equal(job.rpv_confirmed_m3,4);
      assert.equal(job.rpv_order_m3,4);
      assert.equal(job.rpv_note_m3,null);
      assert.equal(job.volume_basis,'confirmed');
      assert.equal(job.volume_review,true,'contradictory comment is visible for review, never used instead of actual');
      assert.equal(job.upg_billable_m3,10);
      assert.equal(r.summary.rpv_m3,4);
      assert.equal(r.summary.rpv_order_m3,4);
      assert.ok(noTotal(r.summary.rpv_note_m3));
      assert.equal(r.summary.comment_assigned_orders,0);
      assert.equal(r.summary.volume_review_orders,1);
      assert.equal((await report({...period('2026-04-02'),view:'mentions'})).rows.length,0);
    });

    await t.test('a different comment phone conflicts with explicit item supplier and cannot acquire work or money',async()=>{
      const r=await report({...period('2026-04-03'),view:'orders'});
      assert.equal(r.rows.length,1);
      assert.equal(r.rows[0].contractor_key,id(1));
      assert.equal(r.rows[0].rpv_confirmed_m3,8);
      assert.equal(r.rows[0].rpv_order_m3,8);
      assert.equal(r.rows[0].quantity_unallocated,false,'unresolved mention must not dilute the known assignment');
      assert.equal(r.summary.rpv_order_m3,8);
      assert.equal(r.summary.crm_procurement_uah,800);
      const conflicts=await report({...period('2026-04-03'),view:'mentions'});
      assert.equal(conflicts.rows.length,1);
      const conflict=conflicts.rows[0];
      assert.equal(conflict.contractor_key,id(3));
      assert.equal(conflict.assignment_basis,'conflict');
      assert.equal(conflict.evidence,'comment');
      assert.equal(conflict.completed,false);
      for(const key of [...moneyKeys,'rpv_confirmed_m3','rpv_order_m3','rpv_note_m3','upg_billable_m3']) assert.equal(conflict[key],null);
      const focused=await report({...period('2026-04-03'),contractor:id(3),view:'orders'});
      assert.equal(focused.total_orders,0);
      assert.ok(noTotal(focused.summary.rpv_order_m3));
      assert.equal(focused.summary.comment_assigned_orders,0);
    });

    await t.test('two known comment contractors are assigned once each but shared quantities remain unallocated',async()=>{
      const r=await report({...period('2026-04-04'),view:'orders'});
      assert.equal(r.total_orders,1);
      assert.equal(r.total_assignments,2);
      assert.equal(r.completed_orders,1);
      assert.equal(r.rows.length,2);
      assert.ok(r.rows.every(row=>row.assignment_basis==='manager_comment'&&row.quantity_unallocated));
      assert.ok(r.rows.every(row=>row.rpv_order_m3==null&&row.rpv_note_m3==null&&row.rpv_confirmed_m3==null));
      assert.ok(noTotal(r.summary.rpv_order_m3));
      assert.ok(noTotal(r.summary.rpv_note_m3));
      assert.equal(r.summary.comment_assigned_orders,1,'summary counts distinct orders, not phone matches');
      assert.equal(r.summary.unallocated_orders,1);
      assert.equal((await report({...period('2026-04-04'),view:'mentions'})).rows.length,0);
    });

    await t.test('only known suppliers are assigned; cancelled records are excluded; native-only contacts are recognized',async()=>{
      const unknown=await report({...period('2026-04-05'),view:'orders'});
      assert.equal(unknown.rows.length,0);
      assert.equal(unknown.unassigned_orders,1);
      assert.equal((await report({...period('2026-04-05'),view:'mentions'})).rows.length,0);
      const cancelled=await report({...period('2026-04-06'),view:'orders'});
      assert.equal(cancelled.rows.length,0);
      assert.equal(cancelled.total_included_orders,0);
      const native=await report({...period('2026-04-07'),view:'orders'});
      assert.equal(native.rows.length,1);
      assert.equal(native.rows[0].contractor_key,id(103));
      assert.equal(native.rows[0].assignment_basis,'manager_comment');
      assert.equal((await report()).total_contractors,initial.total_contractors+1,'unknown phone must not create a directory entry');
    });

    await t.test('linked client card supports historical assignment and note volume with its own evidence label',async()=>{
      const r=await report({...period('2026-04-08'),view:'orders'});
      assert.equal(r.rows.length,1);
      assert.equal(r.rows[0].assignment_basis,'client_card');
      assert.equal(r.rows[0].contractor_key,id(1));
      assert.equal(r.rows[0].rpv_order_m3,6.25);
      assert.equal(r.rows[0].rpv_note_m3,6.25);
      assert.equal(r.rows[0].volume_basis,'comment');
      assert.ok(noTotal(r.summary.rpv_m3));
      const manager=await report({...period('2026-04-12'),view:'orders'});
      assert.equal(manager.rows.length,1);
      assert.equal(manager.rows[0].contractor_key,id(1));
      assert.equal(manager.rows[0].assignment_basis,'manager_comment');
      assert.equal(manager.rows[0].rpv_order_m3,7);
      assert.equal(manager.rows[0].quantity_unallocated,false);
      const conflict=await report({...period('2026-04-12'),view:'mentions'});
      assert.equal(conflict.rows.length,1);
      assert.equal(conflict.rows[0].contractor_key,id(3));
      assert.equal(conflict.rows[0].assignment_basis,'conflict','client-card fallback cannot override the manager’s known supplier');
      assert.equal(conflict.rows[0].rpv_order_m3,null);
    });

    await t.test('owner-reviewed quantities override notes; ambiguous note totals require review and other services keep their units',async()=>{
      const reviewed=await report({...period('2026-04-09'),view:'orders'});
      assert.equal(reviewed.rows[0].rpv_confirmed_m3,9);
      assert.equal(reviewed.rows[0].rpv_order_m3,9);
      assert.equal(reviewed.rows[0].rpv_note_m3,null);
      assert.equal(reviewed.rows[0].volume_basis,'confirmed');
      assert.equal(reviewed.rows[0].volume_review,true);
      const range=await report({...period('2026-04-10'),view:'orders'});
      assert.equal(range.rows.length,1,'ambiguous quantity must not discard a known contractor');
      assert.equal(range.rows[0].rpv_order_m3,null);
      assert.equal(range.rows[0].volume_review,true);
      assert.equal(range.summary.volume_review_orders,1);
      assert.equal(range.rows[0].assignment_basis,'manager_comment','clear card text must not override an ambiguous manager note');
      const cleaning=await report({...period('2026-04-11'),view:'orders'});
      assert.equal(cleaning.summary.cleaning_m,20);
      assert.ok(noTotal(cleaning.summary.rpv_order_m3));
      assert.ok(noTotal(cleaning.summary.rpv_m3));
    });

    await t.test('note details preserve office authorization and never mutate original history, actuals or finance',async()=>{
      const dispatch=await report({...period('2026-04-01'),view:'orders'},actors.dispatcher);
      assert.equal(dispatch.rows[0].rpv_order_m3,7.5);
      assert.equal(dispatch.rows[0].payment_state,'restricted');
      for(const key of moneyKeys) assert.equal(dispatch.rows[0][key],null);
      assert.match(dispatch.rows[0].volume_note,/7[,.]5/);
      assert.doesNotMatch(dispatch.rows[0].volume_note,/380|099|000-00|285[,.]71/,'quantity excerpt must not expose phone or unit price');
      for(const actor of [actors.revoked,actors.outsider,null]) await assert.rejects(report(period('2026-04-01'),actor),e=>e.code==='42501');
      await assert.rejects(report(period('2026-04-01'),actors.owner,'anon'),e=>e.code==='42501');
      assert.deepEqual(await snapshotContractorData(db),seeded);
      await db.exec('set role authenticated');
      try {
        for(const statement of [
          "select rvp_private.contractor_note_volume('РПВ 7 м3')",
          "select * from rvp_private.contractor_text_phones('0990000001')",
          'select * from rvp_private.contractor_archive_evidence',
        ]) await assert.rejects(db.query(statement),e=>e.code==='42501');
      } finally { await db.exec('reset role'); }
      assert.equal((await db.query("select has_schema_privilege('service_role','rvp_private','USAGE') allowed")).rows[0].allowed,false);
      assert.deepEqual((await db.query("select reloptions from pg_class where oid='public.rpv_supplier_archived_jobs'::regclass")).rows[0].reloptions,['security_invoker=true']);
      await db.exec('set role service_role');
      try {
        const shared=(await db.query("select order_no,phone,assigned from public.rpv_supplier_archived_jobs where order_no='301' order by phone")).rows;
        assert.deepEqual(shared,[{order_no:'301',phone:phone(1),assigned:true}],'existing service consumers can read the public invoker view without private-schema access');
      } finally { await db.exec('reset role'); }
    });

    await t.test('phone parsing normalizes formatting and never extracts a known phone from a larger number',async()=>{
      const phones=async raw=>(await db.query('select phone from rvp_private.contractor_text_phones($1)',[raw])).rows.map(r=>r.phone);
      for(const raw of ['+380 (99) 000-00-01','099 000 00 01','099-000-00-01','+380990000001']) {
        assert.deepEqual(await phones(raw),[phone(1)],raw);
      }
      assert.deepEqual([...new Set(await phones('0990000001; +380 (99) 000-00-01; 099 000 00 01'))],[phone(1)]);
      assert.deepEqual(await phones('Ідентифікатор 1238099000000134; 42 грн; 11:30'),[]);
    });

    await t.test('note volume parser accepts exact quantities and separates RPV from other services and unit rates',async()=>{
      const parse=async raw=>(await db.query('select rvp_private.contractor_note_volume($1) v',[raw])).rows[0].v;
      for(const [raw,qty] of [
        ['Відкачали 7,5 м³',7.5],['РПВ 8.25м3',8.25],['Відкачка 9 кубів',9],['куб-11',11],['куб–11',11],['7кубы',7],
        ['рпв10куб\nжир3куб\nрозмивкажир3куб',10],
        ['РПВ 7,5 м3. Підтвердження: 7.5 м³.',7.5],
        ['РПВ 14 куб\nАльфа 0990000001\n1м3-285,71\nБета 0990000002\n1м3-246,15',14],
      ]) {
        const r=await parse(raw);
        assert.equal(r.qty,qty,raw);
        assert.equal(r.review,false,raw);
        assert.ok(r.excerpt,'accepted quantity retains a safe provenance summary');
        assert.match(r.excerpt,new RegExp(String(qty).replace('.', '[,.]')));
        assert.match(r.excerpt,/м³|м3|куб/i);
        assert.doesNotMatch(r.excerpt,/380|099|285[,.]71|246[,.]15/,'provenance summary excludes phones and rates');
      }
      for(const raw of [
        'РПВ 3-4 м3','РПВ від 3 до 4 м³','РПВ до 5 м3','РПВ приблизно 45 м3','РПВ>5куб',
        'Ємність 10 м3','Об’єм септика 10 м³','РПВ 10м3 + 15м3','2 рейси по 10 м³',
      ]) {
        const r=await parse(raw);
        assert.equal(r.qty,null,raw);
        assert.equal(r.review,true,raw);
      }
      for(const raw of ['1м3-285,71','Ціна 12500 грн; час 11:30; дата 29.11.2026; телефон 0990000001','Прочистка 25 пог. м']) {
        assert.equal((await parse(raw)).qty,null,raw);
      }
    });

    await t.test('context guards reject reservoir sizes and repeated dated visits without discarding decimals or isolated reverse rates',async()=>{
      const parse=async raw=>(await db.query('select rvp_private.contractor_note_volume($1) v',[raw])).rows[0].v;
      for(const raw of [
        'РОзмиття 2х резервуаров 60кубов',
        '17.08 15м3 /18.08 15м3 /22.08 15м3',
        '17.08 15м3\n18.08 15м3\n22.08 15м3',
        'РПВ 14 куб\n10-15 куб',
        '14куб /228,57 -1куб',
      ]) {
        const r=await parse(raw);
        assert.equal(r.qty,null,raw);
        assert.equal(r.review,true,raw);
      }
      for(const [raw,qty] of [
        ['7.5м3 /7.5м3',7.5],
        ['14куб\n228,57 -1куб',14],
        ['8 куб\n250-1м3',8],
      ]) {
        const r=await parse(raw);
        assert.equal(r.qty,qty,raw);
        assert.equal(r.review,false,raw);
        assert.doesNotMatch(r.excerpt,/228[,.]57|250/,'isolated reverse unit rates remain outside quantity provenance');
      }
      for(const day of ['2026-04-13','2026-04-14']) {
        const r=await report({...period(day),view:'orders'});
        assert.equal(r.rows.length,1,'ambiguous volume must not lose an otherwise valid contractor assignment');
        assert.equal(r.rows[0].rpv_order_m3,null);
        assert.equal(r.rows[0].rpv_note_m3,null);
        assert.equal(r.rows[0].volume_review,true);
        assert.equal(r.summary.volume_review_orders,1);
        assert.ok(noTotal(r.summary.rpv_order_m3));
        assert.ok(noTotal(r.summary.rpv_m3));
      }
    });
  } finally { await db.close(); }
});
