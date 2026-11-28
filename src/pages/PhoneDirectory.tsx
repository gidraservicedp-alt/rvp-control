import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { portal } from '@/portal/api';

type Contact = {card:string|null; worker:string|null; phone:string|null; title:string; note:string|null; jobs:number};
type Job = {order_no:string; day:string; site:string; status:string; assigned:boolean};

export default function PhoneDirectory({openWorker}:{openWorker:(id:string)=>void}) {
  const [term,setTerm]=useState(''), [query,setQuery]=useState('');
  const [page,setPage]=useState(0), [total,setTotal]=useState(0);
  const [rows,setRows]=useState<Contact[]>([]), [contact,setContact]=useState<Contact|null>(null);
  const [jobs,setJobs]=useState<Job[]>([]), [jobPage,setJobPage]=useState(0), [more,setMore]=useState(false);
  const [busy,setBusy]=useState(true), [error,setError]=useState('');
  useEffect(()=>{
    let valid=true;
    setBusy(true);setError('');setRows([]);setJobs([]);setMore(false);
    async function load() {
      if(contact?.card){
        const result=await portal<{rows:Job[];more:boolean}>('office.supplier_archive',{card:contact.card,page:jobPage});
        if(valid){setJobs(result.rows);setMore(result.more);}
      }else{
        const {data,error}=await supabase.rpc('rpv_office_directory',{p_page:page,p_query:query});
        if(error)throw error;
        if(data.limited)throw new Error('Денний ліміт переглядів довідника вичерпано.');
        if(valid){setRows(data.rows);setTotal(data.total);}
      }
    }
    load().catch(e=>{if(valid)setError(e.message);}).finally(()=>{if(valid)setBusy(false);});
    return ()=>{valid=false;};
  },[contact,jobPage,page,query]);
  const back=()=>{setContact(null);setJobPage(0);};
  return <section className="ws-passport-apps">
    {contact ? <><button className="ws-button" onClick={back}>До всіх підрядників</button>
      <h2>{contact.title || 'Картка KeyCRM'}</h2><p>{contact.phone||'Телефон не вказано'}</p>
      <p>{contact.note}</p><h3>Історія замовлень</h3>
      {contact.worker && <button className="ws-button" onClick={()=>openWorker(contact.worker!)}>Профіль у РПВ Контроль</button>}
      {jobs.map(j=><article className="ws-history-card" key={j.order_no}><strong>CRM-{j.order_no} · {j.site}</strong>
        <p>{j.day} · {j.status} · {j.assigned?'Виконавець у позиції замовлення':'Номер згадано в коментарі'}</p></article>)}
      {!busy && !error && !jobs.length && <p>Пов’язаних замовлень немає.</p>}
    </> : <><h2>Усі підрядники{!busy && !error && ' · '+total}</h2>
      <form onSubmit={e=>{e.preventDefault();setPage(0);setQuery(term.trim());}}>
        <input aria-label="Пошук у довіднику" placeholder="Телефон, ім’я або район" value={term} maxLength={80} onChange={e=>setTerm(e.target.value)}/>
        <button className="ws-button">Знайти</button>{query && <button type="button" className="ws-button" onClick={()=>{setTerm('');setQuery('');setPage(0);}}>Скинути</button>}
      </form>
      {rows.map(c=><button type="button" key={c.card||c.worker} className="ws-history-card block w-full text-left" onClick={()=>{
        if(c.card){setContact(c);setJobPage(0);}else if(c.worker)openWorker(c.worker);
      }}><strong>{c.title || 'Картка KeyCRM'}</strong><p>{c.phone || 'Без номера · потребує уточнення'} · {c.card?'KeyCRM':'РПВ Контроль'}</p>
      {c.note && <p>{c.note}</p>}{c.card && <small>Замовлень із підтвердженим призначенням · {c.jobs}</small>}</button>)}
      {!busy && !error && !rows.length && <p>Збігів немає.</p>}
    </>}
    {busy && <p role="status">Завантажуємо…</p>}{error && <p role="alert">{error}</p>}
    {!busy && !error && <div>{(contact?jobPage:page)>0 && <button className="ws-button" onClick={()=>contact?setJobPage(jobPage-1):setPage(page-1)}>Назад</button>}
      {(contact?more:(page+1)*8<total) && <button className="ws-button" onClick={()=>contact?setJobPage(jobPage+1):setPage(page+1)}>Далі</button>}</div>}
  </section>;
}
