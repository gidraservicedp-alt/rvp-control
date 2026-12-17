import { useEffect, useState } from 'react';
import { acceptApplicationIntake, saveApplicationSalePrice } from '@/lib/applicationsApi';
import { cardAmount, saleVolume } from '@/workspace/applicationFunnel';
import type { Application } from '@/types';
import { formatCurrency } from '@/utils/helpers';
import { useApp } from '@/context/AppContext';

export default function ApplicationSaleEditor({application,onSaved}:{application:Application;onSaved:()=>void|Promise<void>}) {
 const {showToast}=useApp();
 const [rate,setRate]=useState(''),[volume,setVolume]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{setRate(application.saleUnitPrice?String(application.saleUnitPrice):'');setVolume(application.requestedVolume?String(application.requestedVolume):'');},[application.id,application.saleUnitPrice,application.requestedVolume]);
 const parse=(v:string)=>Number(v.trim().replace(',','.'));
 const run=async()=>{if(busy)return;setBusy(true);try{
  if(application.status==='Нова'){await acceptApplicationIntake(application.id);showToast('Заявку прийнято','success');}
  else {const r=parse(rate),v=volume.trim()?parse(volume):null;if(!/^\d+(?:[.,]\d{1,2})?$/.test(rate)||!Number.isFinite(r)||r<=0||r>=1000000||(v!==null&&(!/^\d+(?:[.,]\d{1,3})?$/.test(volume)||v<=0||v>=1000000)))throw new Error('Перевірте тариф і обсяг.');await saveApplicationSalePrice(application.id,r,v);showToast('Вартість продажу збережено','success');}
  await onSaved();
 }catch(e){showToast(e instanceof Error?e.message:'Не вдалося зберегти заявку','error');}finally{setBusy(false);}};
 const amount=cardAmount(application);
 if(application.status==='Скасована')return <div className="rounded-2xl border border-white/10 p-4 text-sm text-slate-300">Вартість продажу: {amount===null?'Не вказано':formatCurrency(amount)}</div>;
 return <section className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.025] p-4">
 {application.status==='Нова'?<>
  <h3 className="text-sm font-semibold text-white">Прийняття заявки</h3>
  <p className="text-xs text-slate-400">Після прийняття можна вказати тариф продажу та призначити підрядника.</p>
  <button type="button" disabled={busy} onClick={run} className="w-full rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white disabled:opacity-40">Прийняти заявку</button>
 </>:<>
  <div className="flex items-center justify-between"><h3 className="text-sm font-semibold text-white">Вартість продажу</h3><strong className="text-emerald-300">{amount===null?'Не розраховано':formatCurrency(amount)}</strong></div>
  <div className="grid gap-3 sm:grid-cols-2">
   <label className="text-xs text-slate-400">Наш тариф для мережі, грн/м³<input aria-label="Тариф продажу" inputMode="decimal" value={rate} onChange={e=>setRate(e.target.value)} disabled={busy} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b1018] p-2 text-white"/></label>
   {application.status!=='Виконана'&&<label className="text-xs text-slate-400">Плановий обсяг, м³<input aria-label="Плановий обсяг" inputMode="decimal" value={volume} onChange={e=>setVolume(e.target.value)} disabled={busy} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b1018] p-2 text-white"/></label>}
  </div>
  <p className="text-xs text-slate-400">Розрахунок за {application.actualVolume>0?'фактичним':'плановим'} обсягом: {saleVolume(application)??'не вказано'} м³. Виплата підряднику не входить у суму продажу.</p>
  <button type="button" disabled={busy} onClick={run} className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">Зберегти тариф продажу</button>
 </>}
 </section>;
}
