import {useEffect,useMemo,useRef,useState} from 'react';
import {Search,UserRoundCheck,Loader2,Phone,CheckCircle2} from 'lucide-react';
import {assignSupplier,fetchAssignableSuppliers,searchArchiveSuppliers,type BaseSupplier,type ArchiveSupplier} from '@/lib/supplierAssignmentApi';
import type {Application} from '@/types';
import {useApp} from '@/context/AppContext';

type Choice={id:string;source:'base'|'archive';title:string;phone:string};
const name=(c:BaseSupplier)=>[c.first_name,c.last_name].filter(Boolean).join(' ')||c.username||c.phone;
const normalize=(v:string)=>v.toLocaleLowerCase('uk-UA').trim();
const digits=(v:string)=>v.replace(/\D/g,'');
export default function ApplicationSupplierPicker({application,onSaved,disabled=false}:{application:Application;onSaved:()=>void|Promise<void>;disabled?:boolean}){
 const {showToast}=useApp();
 const [query,setQuery]=useState(''),[base,setBase]=useState<BaseSupplier[]>([]),[archive,setArchive]=useState<ArchiveSupplier[]>([]),
 [choice,setChoice]=useState<Choice|null>(null),[baseLoading,setBaseLoading]=useState(true),[baseError,setBaseError]=useState(false),
 [archiveState,setArchiveState]=useState<'idle'|'loading'|'ready'|'limited'|'error'>('idle'),[saving,setSaving]=useState(false),[notice,setNotice]=useState('');
 const savingRef=useRef(false);
 useEffect(()=>{let live=true;setBaseLoading(true);setBaseError(false);
 fetchAssignableSuppliers().then(rows=>{if(live)setBase(rows);}).catch(()=>{if(live)setBaseError(true);}).finally(()=>{if(live)setBaseLoading(false);});
 return()=>{live=false};},[application.id]);
 useEffect(()=>{setChoice(null);setQuery('');setNotice('');},[application.id]);
 useEffect(()=>{let live=true;const term=query.trim();setArchive([]);setArchiveState('idle');
 if(application.status!=='Прийнята'||term.length<3||(/^[+0-9() .-]+$/.test(term)&&digits(term).length<4))return;
 setArchiveState('loading');
 const timer=window.setTimeout(()=>{searchArchiveSuppliers(term).then(result=>{if(live){setArchive(result.rows);setArchiveState(result.limited?'limited':'ready');}}).catch(()=>{if(live)setArchiveState('error');});},650);
 return()=>{live=false;window.clearTimeout(timer);};},[query,application.status]);
 const baseResults=useMemo(()=>{const q=normalize(query),d=digits(query);return base.filter(c=>!q||normalize([name(c),c.username,c.region_name].filter(Boolean).join(' ')).includes(q)||(d.length>=3&&digits(c.phone).includes(d))).slice(0,15);},[base,query]);
 const isSelected=(source:'base'|'archive',id:string)=>choice?.source===source&&choice.id===id;
 const select=(c:Choice)=>{setChoice(c);setNotice('');};
 const save=async()=>{if(!choice||savingRef.current||disabled)return;savingRef.current=true;setSaving(true);setNotice('');
 try{const result=await assignSupplier(application.id,choice.id,choice.source);
  const message=!result.registered?'Призначено з KeyCRM. Зателефонуйте підряднику: він ще не зареєстрований у боті.':result.notificationSent?'Підрядника призначено. Сповіщення надіслано.':'Підрядника призначено. Telegram не підтвердив доставку — зв’яжіться телефоном.';
  setNotice(message);showToast(message,result.registered&&result.notificationSent===false?'error':'success');setChoice(null);await onSaved();
 }catch(e){setNotice(e instanceof Error?e.message:'Не вдалося призначити підрядника');}finally{setSaving(false);savingRef.current=false;}};
 const item=(c:Choice,detail:string)=> <button key={c.source+':'+c.id} type="button" onClick={()=>select(c)} disabled={saving||disabled}
 aria-pressed={isSelected(c.source,c.id)} className={`flex w-full items-start justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm ${isSelected(c.source,c.id)?'border-blue-400/60 bg-blue-600/15':'border-white/5 bg-white/[0.025] hover:bg-white/5'} disabled:opacity-50`}>
 <span className="min-w-0"><span className="block break-words font-medium text-slate-100">{c.title}</span><span className="block break-words text-xs text-slate-400">{c.phone}{detail?' · '+detail:''}</span></span>
 {isSelected(c.source,c.id)&&<CheckCircle2 size={16} className="shrink-0 text-blue-300"/>}</button>;
 return <section className="space-y-3 rounded-2xl border border-white/[0.07] bg-white/[0.025] p-4">
 <h3 className="flex items-center gap-2 text-sm font-semibold text-white"><UserRoundCheck size={16} className="text-blue-400"/> Підрядник</h3>
 {(application.contractorId||application.archiveContractorId)&&<div className="rounded-lg border border-emerald-400/20 bg-emerald-500/5 p-3 text-sm text-emerald-200">Призначено: {application.contractorName}
 {application.archiveContractorId&&!application.contractorId&&<p className="mt-1 text-xs text-amber-300">KeyCRM · очікує реєстрації в боті</p>}
 {application.contractorPhone&&application.contractorPhone!=='—'&&<a className="mt-1 flex items-center gap-1 text-xs text-sky-300" href={'tel:'+application.contractorPhone.replace(/[^+\d]/g,'')}><Phone size={12}/>{application.contractorPhone}</a>}</div>}
 <div className="relative"><Search size={16} className="absolute left-3 top-3.5 text-slate-500"/><input aria-label="Пошук підрядника" placeholder="Ім’я, телефон, район, населений пункт…" value={query} maxLength={64} disabled={saving||disabled} onChange={e=>{setQuery(e.target.value);setChoice(null);setNotice('');}} className="min-h-11 w-full rounded-xl border border-white/10 bg-[#0b1018] pl-9 pr-3 text-sm text-white outline-none focus:border-blue-500/50"/></div>
 <div><h4 className="mb-2 text-xs font-semibold text-sky-300">Наша база</h4><div className="max-h-56 space-y-1 overflow-y-auto">
 {baseLoading?<p className="text-xs text-slate-400">Завантаження…</p>:baseError?<p className="text-xs text-amber-300">Не вдалося завантажити нашу базу.</p>:baseResults.length?baseResults.map(c=>item({source:'base',id:c.id,title:name(c),phone:c.phone},c.region_name||'')):<p className="text-xs text-slate-400">Збігів немає.</p>}
 </div></div>
 {application.status==='Прийнята'&&<div><h4 className="mb-2 text-xs font-semibold text-violet-300">Архів KeyCRM</h4><div className="max-h-56 space-y-1 overflow-y-auto">
 {archiveState==='idle'?<p className="text-xs text-slate-400">Введіть від 3 літер або 4 цифр телефону.</p>:archiveState==='loading'?<p className="flex items-center gap-2 text-xs text-slate-400"><Loader2 size={14} className="animate-spin"/>Шукаємо в архіві…</p>:archiveState==='limited'?<p className="text-xs text-amber-300">Денний ліміт пошуку в архіві вичерпано.</p>:archiveState==='error'?<p className="text-xs text-amber-300">Не вдалося виконати пошук в архіві.</p>:archive.length?archive.map(c=>item({source:'archive',id:c.card_id,title:c.title,phone:c.phone},c.reason)):<p className="text-xs text-slate-400">Збігів в архіві немає.</p>}
 </div></div>}
 {choice&&<div className="rounded-lg bg-blue-500/10 p-2 text-xs text-blue-200">Обрано: {choice.title} · {choice.source==='archive'?'KeyCRM':'Наша база'}<p className="mt-1">{choice.phone}</p></div>}
 <button type="button" disabled={!choice||saving||disabled||!!(choice.source==='base'&&choice.id===application.contractorId)||!!(choice.source==='archive'&&choice.id===application.archiveContractorId)} onClick={save} className="min-h-11 w-full rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white disabled:opacity-40">{saving?'Збереження…':application.contractorId||application.archiveContractorId?'Перепризначити підрядника':'Призначити підрядника'}</button>
 {notice&&<p role="status" className="text-xs text-slate-300">{notice}</p>}
 </section>;
}
