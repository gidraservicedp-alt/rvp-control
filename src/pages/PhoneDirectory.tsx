import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import './phone-directory.css';
import { Phone, MoreVertical, Search, UserRound } from 'lucide-react';
import { portal } from '@/portal/api';
import ContractorHistoryList, { type ContractorHistoryJob } from '@/components/ContractorHistoryList';

type Contact = {card:string|null; worker:string|null; phone:string|null; title:string; tags:string[]; cost:number|null; jobs:number};
type Props = {
  openWorker: (id: string) => void;
  onOpenArchivedOrder?: (orderNo: string) => void;
};

function formatPhone(phone: string | null) {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  const number = /^0\d{9}$/.test(digits) ? `38${digits}` : digits;
  return /^380\d{9}$/.test(number)
    ? `+${number.slice(0, 3)} ${number.slice(3, 5)} ${number.slice(5, 8)} ${number.slice(8, 10)} ${number.slice(10)}`
    : phone;
}

export default function PhoneDirectory({openWorker, onOpenArchivedOrder}: Props) {
  const [term,setTerm]=useState(''), [query,setQuery]=useState('');
  const [page,setPage]=useState(0), [total,setTotal]=useState(0);
  const [rows,setRows]=useState<Contact[]>([]), [contact,setContact]=useState<Contact|null>(null);
  const [jobs,setJobs]=useState<ContractorHistoryJob[]>([]), [jobPage,setJobPage]=useState(0), [more,setMore]=useState(false);
  const [busy,setBusy]=useState(true), [error,setError]=useState('');
  useEffect(()=>{
    let valid=true;
    setBusy(true);setError('');setRows([]);setJobs([]);setMore(false);
    async function load() {
      if(contact?.card){
        const result=await portal<{rows:ContractorHistoryJob[];more:boolean}>('office.supplier_archive',{card:contact.card,page:jobPage});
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
  useEffect(() => {
    const next = term.trim();
    if (next === query) return;
    const timer = window.setTimeout(() => {
      setPage(0);
      setQuery(next);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [term, query]);
  const back=()=>{setContact(null);setJobPage(0);};
  return <section className="phone-directory">
    {contact ? <><button type="button" className="ws-button pd-back" onClick={back}>До всіх підрядників</button>
      <header className="pd-profile"><div className="pd-avatar" aria-hidden="true"><UserRound size={19}/></div><div className="pd-profile-person"><h2>{contact.title}</h2>
      {contact.phone ? <a className="pd-tel" href={'tel:'+contact.phone}><Phone size={14} aria-hidden="true"/>{formatPhone(contact.phone)}</a> : <small>Телефон не вказано</small>}</div>
      {contact.tags.length > 0 && <div className="pd-tags">{contact.tags.map(tag=><span key={tag}>{tag}</span>)}</div>}
      <dl className="pd-stats"><div><dt>Призначені замовлення</dt><dd>{contact.jobs}</dd></div><div><dt>Закупівля за позиціями CRM</dt>
      <dd>{contact.cost==null?'Немає даних':new Intl.NumberFormat('uk-UA',{style:'currency',currency:'UAH',minimumFractionDigits:0,maximumFractionDigits:2}).format(contact.cost)}</dd></div></dl>
      {contact.worker && <button type="button" className="ws-button pd-profile-link" onClick={()=>openWorker(contact.worker!)}>Профіль у РПВ Контроль</button>}</header>
      <h3>Історія замовлень</h3>
      <ContractorHistoryList jobs={jobs} onOpenArchivedOrder={onOpenArchivedOrder}/>
      {!busy && !error && !jobs.length && <p className="pd-message">Пов’язаних замовлень немає.</p>}
    </> : <><h2>Усі підрядники{!busy && !error && ' · '+total}</h2>
      <form className="pd-search" onSubmit={e=>{e.preventDefault();setPage(0);setQuery(term.trim());}}>
        <Search size={17}/><input aria-label="Пошук у довіднику" placeholder="Телефон, ім’я або район" value={term} maxLength={80} onChange={e=>setTerm(e.target.value)}/>
        <button className="ws-button">Знайти</button>{query && <button type="button" className="ws-button" onClick={()=>{setTerm('');setQuery('');setPage(0);}}>Скинути</button>}
      </form>
      <div className="pd-list">{rows.map(c=>{
        const open=()=>{if(c.card){setContact(c);setJobPage(0);}else if(c.worker)openWorker(c.worker);};
        const words=c.title.normalize('NFKC').match(/[\p{L}\p{N}]+/gu) || [];
        const initials=(words.length>1 ? words.slice(0,2).map(word=>word.charAt(0)).join('') : (words[0]||'').slice(0,2)).toLocaleUpperCase('uk');
        const number=formatPhone(c.phone);
        return <article className="pd-row" key={c.card||c.worker}>
          <button type="button" className="pd-open" onClick={open} aria-label={'Відкрити картку '+c.title}>
            <span className="pd-avatar" aria-hidden="true">{initials||<UserRound size={18}/>}</span>
            <span className="pd-person"><strong>{c.title}</strong><small>{number||'Без номера'}</small>
              <span className="pd-tags"><span className="pd-source">{c.worker?'РПВ Контроль':'KeyCRM'}</span>
                {c.tags.slice(0,2).map(tag=><span key={tag}>{tag}</span>)}{c.tags.length>2 && <span>+{c.tags.length-2}</span>}
              </span>
            </span>
          </button>
          {c.phone && <a className="pd-call" href={'tel:'+c.phone} aria-label={'Зателефонувати '+c.title}><Phone size={18}/></a>}
          <details className="pd-actions" name="contact-actions"><summary aria-label={'Дії для '+c.title}><MoreVertical size={18}/></summary>
            <div><button onClick={open}>Відкрити картку</button>{c.phone && <a href={'sms:'+c.phone}>Написати SMS</a>}</div>
          </details>
        </article>;
      })}</div>
      {!busy && !error && !rows.length && <p className="pd-message">Збігів немає.</p>}
    </>}
    {busy && <p className="pd-message" role="status">Завантажуємо…</p>}{error && <p className="pd-message" role="alert">{error}</p>}
    {!busy && !error && <div className="pd-pagination">{(contact?jobPage:page)>0 && <button type="button" className="ws-button" onClick={()=>contact?setJobPage(jobPage-1):setPage(page-1)}>Назад</button>}
      {(contact?more:(page+1)*8<total) && <button type="button" className="ws-button" onClick={()=>contact?setJobPage(jobPage+1):setPage(page+1)}>Далі</button>}</div>}
  </section>;
}
