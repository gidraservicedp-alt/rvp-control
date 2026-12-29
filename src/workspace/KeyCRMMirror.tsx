import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { RefreshCw, Search, Link2 } from 'lucide-react';

type Order={order_no:string;created_on:string;kind:string;status:string;client:string;address:string|null;address_source:string|null;manager_comment:string|null;amount:number|null;paid_crm:number|null;expenses_crm:number|null;margin_crm:number|null;source_at:string};
type Journal={source_key:string;order_no:string;label:string;typ:string;status:string;amount:number};
type Visit={order_no:string;supplier_phone:string;evidence:string|null;buyer:string|null;period_date:string|null;status:string|null};
type Balance={ledger_id:string;payee:string;payer:string;object_label:string;liability_date:string|null;as_of:string;opening:number;balance:number;reported_balance:number|null;status:string};
type Payment={request_id:string;ledger_id:string;payment_date:string;amount:number;source_ref:string};
type Link={ledger_id:string;order_no:string;evidence:string};
type Obligation={source_id:number;order_no:string|null;data:{payee?:string;object_label?:string;amount?:number;category?:string}};
type Meta={source:string;source_at:string;row_count:number;imported_at:string};
type Snapshot={orders:Order[];journal:Journal[];visits:Visit[];balances:Balance[];payments:Payment[];links:Link[];ai:Obligation[];meta:Meta[]};
const money=(value:number|null|undefined)=>value==null?'—':new Intl.NumberFormat('uk-UA',{style:'currency',currency:'UAH',maximumFractionDigits:2}).format(Number(value));
const date=(value:string|null|undefined)=>value?new Date(value).toLocaleString('uk-UA',{timeZone:'Europe/Kyiv',dateStyle:'short',...(value.includes('T')?{timeStyle:'short'}:{})}):'—';
const btn='rounded-lg bg-white/5 border border-white/10 px-3 py-2 text-sm font-medium hover:bg-white/10 disabled:opacity-50';
const input='rounded-lg bg-slate-950/70 border border-white/10 px-3 py-2 text-sm text-slate-100 min-w-0';
const panel='rounded-2xl border border-white/10 bg-[#141720] p-4 space-y-4';
const types:Record<string,string>={active:'Активні',closed:'Закриті',cancelled:'Скасовані',other:'Інші'};
const ledgerStatuses:Record<string,string>={open:'Відкрито',closed_reported:'Закрито за реєстром',missing:'Немає в новому звіті — звірити',difference:'Розбіжність — звірити',new_reported:'Нове — звірити'};
async function rows<T>(table:string,columns:string,sort:string,secondary?:string):Promise<T[]>{
 const all:T[]=[];
 for(let offset=0;;offset+=500){
  let query=supabase.from(table).select(columns).order(sort,{ascending:true});
  if(secondary)query=query.order(secondary,{ascending:true});
  const {data,error}=await query.range(offset,offset+499);
  if(error)throw new Error(error.message);
  all.push(...((data??[]) as unknown as T[]));
  if(!data||data.length<500)return all;
 }
}
async function snapshot():Promise<Snapshot>{
 const [orders,journal,visits,balances,payments,links,ai,meta]=await Promise.all([
  rows<Order>('rpv_control_keycrm_orders','order_no,created_on,kind,status,client,address,address_source,manager_comment,amount,paid_crm,expenses_crm,margin_crm,source_at','order_no'),
  rows<Journal>('rpv_control_keycrm_journal','source_key,order_no,label,typ,status,amount','source_key'),
  rows<Visit>('rpv_control_contractor_visits','order_no,supplier_phone,evidence,buyer,period_date,status','order_no','supplier_phone'),
  rows<Balance>('rpv_control_contractor_ledger','ledger_id,payee,payer,object_label,liability_date,as_of,opening,balance,reported_balance,status','ledger_id'),
  rows<Payment>('rpv_control_contractor_payments','request_id,ledger_id,payment_date,amount,source_ref','request_id'),
  rows<Link>('rpv_control_contractor_order_links','ledger_id,order_no,evidence','ledger_id'),
  rows<Obligation>('rpv_control_ai_obligations','source_id,order_no,data','source_id'),
  rows<Meta>('rpv_control_sync_meta','source,source_at,row_count,imported_at','source'),
 ]);
 const complete=meta.find(x=>x.source==='keycrm_history');
 if(complete&&orders.length<complete.row_count)throw new Error('Завантажено неповний архів. Повторіть оновлення.');
 return {orders,journal,visits,balances,payments,links,ai,meta};
}
export default function KeyCRMMirror({initialTab='orders'}:{initialTab?:'orders'|'contractors'}){
 const [owner,setOwner]=useState(false),[data,setData]=useState<Snapshot|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [tab,setTab]=useState<'orders'|'contractors'|'visits'>(initialTab),[search,setSearch]=useState(''),[kind,setKind]=useState('all'),[page,setPage]=useState(0),[selected,setSelected]=useState<string|null>(null);
 const [linkRow,setLinkRow]=useState<string|null>(null),[linkOrder,setLinkOrder]=useState(''),[evidence,setEvidence]=useState(''),[linkBusy,setLinkBusy]=useState(false);
 const load=useCallback(async()=>{setBusy(true);setError('');try{setData(await snapshot())}catch(e){setError(e instanceof Error?e.message:'Помилка завантаження')}finally{setBusy(false)}},[]);
 useEffect(()=>{let alive=true;void(async()=>{const {data:{user}}=await supabase.auth.getUser();if(!user||!alive)return;const {data:admin,error}=await supabase.from('admin_users').select('role,is_active').eq('user_id',user.id).maybeSingle();if(alive&&!error&&admin?.role==='owner'&&admin.is_active){setOwner(true);void load();}})();return()=>{alive=false}},[load]);
 const orderMap=useMemo(()=>new Map((data?.orders??[]).map(x=>[x.order_no,x])),[data]);
 const filtered=useMemo(()=>{const q=search.trim().toLowerCase();return (data?.orders??[]).filter(x=>(kind==='all'||x.kind===kind)&&(!q||(/^\d+$/.test(q)?x.order_no===q:[x.order_no,x.client,x.address,x.manager_comment,x.status].join(' ').toLowerCase().includes(q)))).sort((a,b)=>Number(b.order_no)-Number(a.order_no))},[data,search,kind]);
 const visitGroups=useMemo(()=>{const map=new Map<string,Visit[]>();for(const x of data?.visits??[]){const group=map.get(x.supplier_phone)??[];group.push(x);map.set(x.supplier_phone,group)}return [...map.entries()].sort((a,b)=>b[1].length-a[1].length)},[data]);
 const debt=useMemo(()=>data?.balances.reduce((a,x)=>a+Number(x.balance),0)??0,[data]);
 if(!owner)return null;
 const order=selected?orderMap.get(selected):null;
 const orderJournal=data?.journal.filter(x=>x.order_no===selected)??[], orderVisits=data?.visits.filter(x=>x.order_no===selected)??[], orderLinks=data?.links.filter(x=>x.order_no===selected)??[];
 const paidRows=orderJournal.filter(x=>x.status==='ОПЛАЧЕНО'), receipts=paidRows.filter(x=>x.typ==='Оплаты'),costs=paidRows.filter(x=>x.typ==='Затраты'),sum=(list:Journal[])=>list.reduce((a,x)=>a+Number(x.amount),0);
 const show=(id:string)=>{setTab('orders');setSearch(id);setKind('all');setPage(0);setSelected(id)};
 const switchTab=(t:typeof tab)=>{setTab(t);setSearch('');setPage(0)};
 const saveLink=async()=>{if(!linkRow||!orderMap.has(linkOrder.trim())||evidence.trim().length<5)return;setLinkBusy(true);setError('');try{const {error:e}=await supabase.from('rpv_control_contractor_order_links').insert({ledger_id:linkRow,order_no:linkOrder.trim(),evidence:evidence.trim()});if(e)throw new Error(e.message);setLinkRow(null);setLinkOrder('');setEvidence('');await load()}catch(e){setError(e instanceof Error?e.message:'Помилка зв’язку')}finally{setLinkBusy(false)}};
 return <section className={panel} aria-label="KeyCRM і підрядники">
  <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-bold text-yellow-300">KeyCRM · історія та підрядники</h2><p className="text-sm text-slate-400">Оригінальні номери замовлень · тільки власник</p></div><button className={btn} disabled={busy} onClick={load}><RefreshCw size={14} className="inline mr-2"/>Оновити дані</button></div>
  {error&&<p role="alert" className="text-sm text-red-300">{error}</p>}
  {busy&&!data?<p className="text-slate-400">Завантаження…</p>:!data?<p className="text-slate-400">Немає даних. Повторіть оновлення.</p>:<>
   <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">{[['Замовлення KeyCRM',data.orders.length],['Активні',data.orders.filter(x=>x.kind==='active').length],['Замовлення з підрядником',new Set(data.visits.map(x=>x.order_no)).size],['Залишок реєстру Алли',money(debt)]].map(([label,value])=><div key={String(label)} className="rounded-xl bg-white/5 p-3"><p className="text-sm text-slate-400">{label}</p><p className="mt-1 text-xl font-semibold text-yellow-200">{value}</p></div>)}</div>
   <p className="text-xs text-slate-400">Архів KeyCRM: {date(data.meta.find(x=>x.source==='keycrm_history')?.source_at)} · реєстр Алли: {date(data.meta.find(x=>x.source==='contractor_ledger')?.source_at)}. Відсутня сума ≠ нуль; записи CRM не є банківською випискою.</p>
   <div className="flex flex-wrap gap-2">{([['orders','Замовлення KeyCRM'],['contractors','Борги та оплати'],['visits','Історія виконавців']] as const).map(([t,label])=><button className={btn+' '+(t===tab?'text-yellow-300 border-yellow-400/30':'')} key={t} onClick={()=>switchTab(t)}>{label}</button>)}</div>
   {tab==='orders'&&<>
    <div className="flex flex-wrap gap-2"><label className="flex items-center gap-2"><Search size={16}/><input className={input} placeholder="№ KeyCRM, клієнт, адреса" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);setSelected(null)}}/></label><select className={input} value={kind} onChange={e=>{setKind(e.target.value);setPage(0)}}><option value="all">Усі статуси</option>{Object.entries(types).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></div>
    {order&&<div className="rounded-xl border border-yellow-400/30 p-3 space-y-3"><div className="flex justify-between gap-2"><h3 className="font-bold text-yellow-200">Замовлення #{order.order_no} · {order.client}</h3><button className={btn} onClick={()=>setSelected(null)}>Закрити</button></div><p className="text-sm">{order.address??'Окреме поле адреси не завантажено'}</p>{order.address_source&&<p className="text-xs text-slate-400">Джерело адреси: {order.address_source}</p>}<p className="text-xs whitespace-pre-wrap text-slate-400">Коментар CRM: {order.manager_comment||'—'}</p><div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-sm">{[['Вартість CRM',money(order.amount)],['Оплачено API CRM',money(order.paid_crm)],['Надходження журналу',receipts.length?money(sum(receipts)):'—'],['Витрати журналу',costs.length?money(-sum(costs)):'—']].map(([k,v])=><div key={k} className="bg-white/5 p-2 rounded"><div className="text-slate-400">{k}</div><b>{v}</b></div>)}</div><p className="text-xs text-slate-400">Поля API і журнал не додаються. Прибуток не підтверджений без повної собівартості та банківської звірки.</p>
     <h4 className="font-medium">Підрядники: історичні зв’язки</h4>{orderVisits.length?orderVisits.map(x=><p key={x.supplier_phone} className="text-sm">{x.supplier_phone} · {x.evidence||'Історична прив’язка'}</p>):<p className="text-sm text-slate-400">Не знайдено точного зв’язку.</p>}
     <h4 className="font-medium">Реєстр заборгованості</h4>{orderLinks.length?orderLinks.map(x=><p key={x.ledger_id} className="text-sm">{data.balances.find(b=>b.ledger_id===x.ledger_id)?.payee} · {money(data.balances.find(b=>b.ledger_id===x.ledger_id)?.balance)} · {x.evidence}</p>):<p className="text-sm text-slate-400">Немає звірених рядків реєстру для цього номера.</p>}
     <h4 className="font-medium">Журнал KeyCRM</h4>{orderJournal.map(x=><p key={x.source_key} className="text-sm">{x.label} · {x.status} · {money(x.amount)}</p>)}</div>}
    <div className="overflow-auto"><table className="w-full text-sm"><thead className="text-left text-slate-400"><tr><th className="p-2">№ KeyCRM</th><th>Клієнт / адреса</th><th>Статус</th><th>Вартість</th><th>Оплачено CRM</th></tr></thead><tbody>{filtered.slice(page*25,page*25+25).map(x=><tr className="border-t border-white/5" key={x.order_no}><td className="p-2"><button className="text-yellow-300 underline" onClick={()=>setSelected(x.order_no)}>#{x.order_no}</button><div className="text-xs text-slate-400">{x.created_on}</div></td><td className="min-w-[150px]">{x.client}<div className="text-xs text-slate-400">{x.address??'Адреса не завантажена'}{x.address_source?.includes('Историческая')&&<span className="text-amber-300"> · архівна</span>}</div></td><td>{x.status}</td><td>{money(x.amount)}</td><td>{money(x.paid_crm)}</td></tr>)}</tbody></table></div><div className="flex items-center gap-2 justify-between"><button className={btn} disabled={page===0} onClick={()=>setPage(p=>p-1)}>Назад</button><span className="text-sm text-slate-400">{filtered.length} · {page+1}/{Math.max(1,Math.ceil(filtered.length/25))}</span><button className={btn} disabled={(page+1)*25>=filtered.length} onClick={()=>setPage(p=>p+1)}>Далі</button></div>
   </>}
   {tab==='contractors'&&<><p className="text-sm text-slate-400">Джерело залишку — діючий реєстр Алли. Оплати вже відображені в залишку. Окремі AI-зобов’язання не додаються. Відсутність у новому звіті не погашає борг.</p><div className="space-y-3">{data.balances.map(x=>{const linked=data.links.find(l=>l.ledger_id===x.ledger_id),payments=data.payments.filter(p=>p.ledger_id===x.ledger_id);return <article key={x.ledger_id} className="rounded-xl bg-white/5 p-3 space-y-2"><div className="flex flex-wrap items-center justify-between gap-2"><div><b>{x.payee}</b><p className="text-sm text-slate-400">{x.object_label} · {x.payer} · {x.liability_date??'Дата потребує звірки'}</p></div><div className="text-xl font-bold text-yellow-200">{money(x.balance)}</div></div><p className="text-xs text-slate-400">{x.ledger_id} · {ledgerStatuses[x.status]??x.status} · заявлено: {money(x.reported_balance)}</p>{linked?<button className={btn} onClick={()=>show(linked.order_no)}>#{linked.order_no} · {linked.evidence}</button>:<button className={btn} onClick={()=>{setLinkRow(x.ledger_id);setLinkOrder('');setEvidence('')}}><Link2 size={14} className="inline mr-1"/>Потребує № KeyCRM</button>}{payments.map(p=><div key={p.request_id} className="text-xs text-slate-300">Оплата {p.payment_date} · {money(p.amount)} · {p.source_ref}</div>)}
     {linkRow===x.ledger_id&&<div className="rounded-lg border border-yellow-400/30 p-3 space-y-2"><p className="text-xs">Прив’язуйте лише після документальної звірки, якщо весь залишок цього рядка належить одній заявці. Якщо робіт декілька — потрібен розподіл, не прив’язуйте всю суму.</p><input className={input} value={linkOrder} inputMode="numeric" placeholder="Оригінальний № KeyCRM" onChange={e=>setLinkOrder(e.target.value.trim())}/><p className="text-xs text-slate-400">{orderMap.get(linkOrder)?.client??'Точний номер не знайдено'} · {orderMap.get(linkOrder)?.address??''}</p><input className={input+' w-full'} value={evidence} maxLength={300} placeholder="Підстава звірки (без банківських реквізитів)" onChange={e=>setEvidence(e.target.value)}/><div className="flex gap-2"><button className={btn+' text-yellow-300'} disabled={linkBusy||!orderMap.has(linkOrder)||evidence.trim().length<5} onClick={saveLink}>Підтвердити зв’язок</button><button className={btn} onClick={()=>setLinkRow(null)}>Скасувати</button></div></div>}
    </article>})}</div><details><summary className="cursor-pointer text-yellow-200">Окремі зобов’язання AI Manager ({data.ai.length}) · не додаються до залишку</summary>{data.ai.map(x=><div key={x.source_id} className="text-sm py-2 border-b border-white/5">{x.data.payee} · {x.data.object_label} · {money(x.data.amount)} · {x.order_no?'#'+x.order_no:'Без точного номера'}</div>)}</details></>}
   {tab==='visits'&&<><input className={input} placeholder="Контакт або точний номер заявки" value={search} onChange={e=>{setSearch(e.target.value);setPage(0)}}/><p className="text-sm text-slate-400">Контакти з історичних доказів; один контакт не прирівнюється автоматично до зареєстрованого ФОП.</p>{visitGroups.filter(([phone,visits])=>!search.trim()||phone.includes(search.trim())||visits.some(v=>v.order_no===search.trim())).slice(page*20,page*20+20).map(([phone,visits])=><details className="rounded-xl bg-white/5 p-3" key={phone}><summary className="cursor-pointer">{phone} · {visits.length} заявок</summary><div className="flex flex-wrap gap-2 mt-2">{visits.map(v=><button className={btn} key={v.order_no} onClick={()=>show(v.order_no)}>#{v.order_no}</button>)}</div></details>)}<div className="flex justify-between"><button className={btn} disabled={page===0} onClick={()=>setPage(p=>p-1)}>Назад</button><button className={btn} disabled={(page+1)*20>=visitGroups.filter(([phone,visits])=>!search.trim()||phone.includes(search.trim())||visits.some(v=>v.order_no===search.trim())).length} onClick={()=>setPage(p=>p+1)}>Далі</button></div></>}
  </>}
 </section>
}
