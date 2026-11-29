import test from 'node:test';
import assert from 'node:assert/strict';
import { createContractorDb, id, phone, actors } from './fixtures/contractor-statistics.mjs';

const moneyKeys=['crm_procurement_uah','native_accrued_uah','native_paid_uah','native_debt_uah'];
const period=day=>({from:day,to:day});

test('contractor statistics reconciles identity, evidence, exact units, finance and permissions',async t=>{
  const {db,report}=await createContractorDb();
  try {
    const sourceBefore=(await db.query(`select jsonb_build_object(
      'applications',(select jsonb_agg(to_jsonb(a) order by id) from applications a),
      'archive',(select jsonb_agg(to_jsonb(h) order by kind,source_key) from rpv_keycrm_history h),
      'contacts',(select jsonb_agg(to_jsonb(c) order by id) from contractors c)) data`)).rows[0].data;
    const all=await report();
    const alpha=all.rows.find(c=>c.phone===phone(1));

    await t.test('phone identity joins native and duplicate CRM cards; idle contacts and tags remain people',async()=>{
      assert.equal(all.total_contractors,5);
      assert.equal(all.rows.length,5);
      assert.ok(alpha);
      assert.equal(alpha.worker_id,id(101));
      assert.equal(alpha.card_id,id(1));
      assert.deepEqual([...alpha.sources].sort(),['keycrm','rpv']);
      assert.ok(alpha.tags.includes('Глеваха'));
      assert.equal(all.rows.find(c=>c.phone===phone(3)).orders,0,'cancelled-only contact remains visible with zero jobs');
      assert.ok(all.rows.some(c=>c.worker_id===id(102)&&c.phone==null),'native contact without phone is preserved');
      assert.equal(all.rows.filter(c=>c.contractor==='Глеваха').length,0,'a location tag must never become a contractor');
      const searched=await report({query:'Глеваха'});
      assert.equal(searched.total_contractors,1);
      assert.equal(searched.rows[0].contractor_key,alpha.contractor_key);
      const searchedPhone=await report({query:'099 000 00 01'});
      assert.equal(searchedPhone.rows.length,1);
      assert.equal(searchedPhone.rows[0].contractor_key,alpha.contractor_key);
      for(const row of all.rows) assert.ok(!row.contractor_key.includes('+380'),'no raw phone in deep-link identity');
    });

    await t.test('item evidence wins over duplicate mentions; known comment-only contractor is assigned; cancelled work is excluded',async()=>{
      const assigned=await report({...period('2026-01-02'),view:'orders'});
      assert.equal(assigned.total_orders,1);
      assert.equal(assigned.total_assignments,1);
      assert.equal(assigned.rows.length,1);
      assert.equal(assigned.rows[0].evidence,'assigned');
      assert.equal(assigned.rows[0].assignment_basis,'order_item');
      assert.equal((await report({...period('2026-01-02'),view:'mentions'})).rows.length,0);
      const comment=await report({...period('2026-01-04'),view:'orders'});
      assert.equal(comment.rows.length,1);
      assert.equal(comment.rows[0].completed,true);
      assert.equal(comment.rows[0].assignment_basis,'manager_comment');
      assert.equal(comment.total_orders,1);
      assert.equal(comment.completed_orders,1);
      assert.equal(comment.rows[0].rpv_confirmed_m3,99);
      assert.equal(comment.summary.rpv_m3,99);
      assert.equal((await report({...period('2026-01-04'),view:'mentions'})).rows.length,0);
      const cancelled=await report({...period('2026-01-05'),view:'orders'});
      assert.equal(cancelled.rows.length,0);
      assert.equal(cancelled.total_included_orders,0);
      assert.equal((await report({...period('2026-01-13'),view:'orders'})).rows.length,0,'cancelled native order also excluded');
    });

    await t.test('UPG minimum is separate from actual volume; service units and unknown quantities are preserved',async()=>{
      const rpv=await report(period('2026-01-02'));
      assert.equal(rpv.summary.rpv_m3,7);
      assert.equal(rpv.summary.upg_billable_m3,10);
      const service=await report(period('2026-01-03'));
      assert.equal(service.summary.grease_m3,5);
      assert.equal(service.summary.cleaning_m,12.5);
      assert.equal(service.summary.washing_services,2);
      assert.ok(service.summary.rpv_m3==null||service.summary.rpv_m3===0);
      const invalid=await report({...period('2026-01-07'),view:'orders'});
      for(const key of ['grease_m3','cleaning_m','washing_services']) assert.ok(invalid.summary[key]==null||invalid.summary[key]===0,`${key} must not coerce another unit`);
      assert.ok(invalid.summary.missing_quantity_orders>0);
      assert.ok(invalid.rows[0].services.every(s=>s.qty==null),'invalid units stay unknown in order details too');
      const active=await report(period('2026-01-14'));
      assert.equal(active.completed_orders,0);
      assert.ok(active.summary.rpv_m3==null||active.summary.rpv_m3===0,'open order volume is not completed work');
      const invoicing=await report(period('2026-03-01'));
      assert.equal(invoicing.completed_orders,0,'an invoicing status alone does not prove performed work');
      assert.ok(invoicing.summary.rpv_m3==null||invoicing.summary.rpv_m3===0);
    });

    await t.test('multiple contractors never duplicate whole-order quantities or assigned item procurement',async()=>{
      const split=await report({...period('2026-01-06'),view:'orders'});
      assert.equal(split.total_orders,1);
      assert.equal(split.total_assignments,2);
      assert.equal(split.rows.length,2);
      assert.equal(split.completed_orders,1);
      assert.ok(split.rows.every(o=>o.quantity_unallocated&&o.rpv_confirmed_m3==null&&o.upg_billable_m3==null));
      assert.ok(split.rows.every(o=>o.services.every(s=>s.qty==null)));
      assert.ok(split.summary.rpv_m3==null||split.summary.rpv_m3===0);
      assert.equal(split.summary.crm_procurement_uah,300);
      assert.deepEqual(split.rows.map(o=>o.crm_procurement_uah).sort((a,b)=>a-b),[100,200]);
    });

    await t.test('historical purchase prices do not become paid/debt from customer payment or journal expenses',async()=>{
      const history=await report({...period('2026-02-01'),view:'orders'});
      assert.equal(history.rows.length,1);
      assert.equal(history.rows[0].crm_procurement_uah,30);
      assert.equal(history.rows[0].payment_state,'unknown');
      for(const key of ['native_accrued_uah','native_paid_uah','native_debt_uah']) assert.equal(history.rows[0][key],null);
      assert.equal(history.summary.unknown_payment_orders,1);
      assert.ok(history.summary.native_paid_uah==null||history.summary.native_paid_uah===0);
      assert.ok(history.summary.native_debt_uah==null||history.summary.native_debt_uah===0);
    });

    await t.test('native finance matches authoritative debt, preserves missing prices and protected archived work',async()=>{
      const debt=await report({...period('2026-01-10'),view:'orders'});
      assert.equal(debt.rows[0].native_accrued_uah,500);
      assert.equal(debt.rows[0].native_debt_uah,500);
      assert.equal(debt.rows[0].payment_state,'pending');
      const missing=await report({...period('2026-01-11'),view:'orders'});
      assert.equal(missing.rows[0].native_accrued_uah,null);
      assert.equal(missing.rows[0].payment_state,'pending');
      assert.equal(missing.summary.missing_amount_orders,1);
      const paid=await report({...period('2026-01-12'),view:'orders'});
      assert.equal(paid.rows[0].native_paid_uah,600);
      assert.equal(paid.rows[0].payment_state,'paid');
      const offline=await report({...period('2026-01-15'),view:'orders'});
      assert.equal(offline.rows.length,1);
      assert.equal(offline.rows[0].contractor_key,id(3));
      assert.equal(offline.rows[0].native_debt_uah,80);
      const archived=await report({...period('2026-01-16'),view:'orders'});
      assert.equal(archived.rows[0].application_id,id(207));
      assert.equal(archived.rows[0].native_debt_uah,1000);
    });

    await t.test('date, network, region and service filters reconcile roster, summary and drilldown',async()=>{
      assert.ok(!all.options.regions.includes('self'),'routing metadata is not a geographic region');
      assert.deepEqual([...all.options.regions].sort(),['Київ','Полтавська область'].sort());
      const filter={from:'2026-01-01',to:'2026-01-08',network:'WOG',region:'UA53',service:'cleaning'};
      const groups=await report(filter);
      const orders=await report({...filter,view:'orders'});
      assert.equal(groups.total_contractors,1);
      assert.equal(groups.rows[0].contractor_key,alpha.contractor_key);
      assert.equal(groups.total_orders,2);
      assert.equal(orders.rows.length,2);
      assert.deepEqual(orders.rows.map(o=>o.order_no).sort(),['102','106']);
      assert.equal(groups.summary.cleaning_m,12.5);
      assert.deepEqual(groups.summary,orders.summary);
      assert.deepEqual((await report({...filter,region:'Полтавська область'})).rows,groups.rows,'region label and geographic code select the same work');
      assert.equal((await report({...filter,network:'UPG'})).total_orders,0);
      const selected=await report({...filter,contractor:alpha.contractor_key,view:'orders'});
      assert.equal(selected.profile.contractor_key,alpha.contractor_key);
      assert.equal(selected.profile.phone,phone(1));
      assert.equal(selected.profile.metrics.cleaning_m,12.5);
      const emptyProfile=await report({...period('2020-01-01'),contractor:alpha.contractor_key,view:'orders'});
      assert.ok(emptyProfile.profile,'selected contact stays visible when current period is empty');
      assert.equal(emptyProfile.rows.length,0);
      const actDate=await report({...period('2025-12-20'),view:'orders'});
      assert.equal(actDate.rows.length,1);
      assert.equal(actDate.rows[0].order_no,'111');
      assert.equal(actDate.rows[0].date_basis,'первинний акт');
      assert.equal((await report({...period('2026-01-20'),view:'orders'})).rows.length,0,'creation date must not override primary act date');
    });

    await t.test('owner can work beyond daily quota while other roles retain limits and financial restrictions',async()=>{
      await db.query(`insert into rpv_office_archive_reads values($1,(now() at time zone 'Europe/Kyiv')::date,40)
        on conflict(actor,read_day) do update set hits=40`,[actors.owner]);
      for(let n=0;n<43;n++) assert.equal((await report({query:'No matching fixture'})).limited,undefined);
      const dispatch=await report({view:'orders'},actors.dispatcher);
      assert.equal(dispatch.financial_access,false);
      for(const key of moneyKeys) assert.equal(dispatch.summary[key],null);
      for(const row of dispatch.rows) {
        for(const key of moneyKeys) assert.equal(row[key],null);
        assert.equal(row.payment_state,'restricted');
      }
      const profile=await report({contractor:alpha.contractor_key,view:'orders'},actors.dispatcher);
      for(const key of moneyKeys) assert.equal(profile.profile.metrics[key],null);
      for(const actor of [actors.revoked,actors.viewer,actors.outsider,null]) {
        await assert.rejects(report({},actor),e=>e.code==='42501');
      }
      await assert.rejects(report({},actors.owner,'anon'),e=>e.code==='42501');
      await db.query(`insert into rpv_office_archive_reads values($1,(now() at time zone 'Europe/Kyiv')::date,39)
        on conflict(actor,read_day) do update set hits=39`,[actors.admin]);
      assert.equal((await report({},actors.admin)).limited,undefined);
      assert.equal((await report({},actors.admin)).limited,true);
      for(const filters of [{view:'bad'},{page:-1},{page:100000},{query:'x'.repeat(81)},
        {from:'2026-02-01',to:'2026-01-01'},{service:'bad'}]) {
        await assert.rejects(report(filters),e=>e.code==='22023');
      }
    });

    await t.test('reads do not rewrite contacts, actual quantities, prices or payment flags',async()=>{
      const sourceAfter=(await db.query(`select jsonb_build_object(
        'applications',(select jsonb_agg(to_jsonb(a) order by id) from applications a),
        'archive',(select jsonb_agg(to_jsonb(h) order by kind,source_key) from rpv_keycrm_history h),
        'contacts',(select jsonb_agg(to_jsonb(c) order by id) from contractors c)) data`)).rows[0].data;
      assert.deepEqual(sourceAfter,sourceBefore);
    });

    await t.test('pagination is deterministic and summaries use the full filtered result',async()=>{
      for(let n=10;n<32;n++) await db.query('insert into rpv_supplier_archive_cards(id,phone,card_title) values($1,$2,$3)',[id(n),phone(n),`Резерв ${n}`]);
      const first=await report();
      assert.equal(first.total_contractors,27);
      assert.equal(first.rows.length,first.page_size);
      const keys=[];
      for(let page=0;page<Math.ceil(first.total_rows/first.page_size);page++) {
        const current=await report({page});
        assert.deepEqual(current.summary,first.summary);
        assert.equal(current.total_orders,first.total_orders);
        keys.push(...current.rows.map(c=>c.contractor_key));
      }
      assert.equal(keys.length,27);
      assert.equal(new Set(keys).size,27);
      assert.deepEqual((await report()).rows,first.rows);
      assert.equal((await report({page:50})).rows.length,0);
      const orderPages=[];
      const initialOrders=await report({view:'orders'});
      for(let page=0;page<Math.ceil(initialOrders.total_rows/initialOrders.page_size);page++) {
        const current=await report({view:'orders',page});
        assert.deepEqual(current.summary,initialOrders.summary);
        orderPages.push(...current.rows);
      }
      assert.equal(orderPages.length,initialOrders.total_assignments);
      assert.equal(new Set(orderPages.map(o=>`${o.order_key}:${o.contractor_key}`)).size,orderPages.length);
    });
  } finally { await db.close(); }
});
