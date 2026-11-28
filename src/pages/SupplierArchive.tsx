import { useState } from 'react';
import { portal } from '@/portal/api';

type Card = { id: string; card_title: string };
type Job = { order_no: string; day: string; site: string; status: string; assigned: boolean };

export default function SupplierArchive({ contractor }: { contractor?: string }) {
  const [query,setQuery] = useState('');
  const [cards,setCards] = useState<Card[]>([]);
  const [card,setCard] = useState<Card|null>(null);
  const [jobs,setJobs] = useState<Job[]>([]);
  const [page,setPage] = useState(0);
  const [more,setMore] = useState(false);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  async function request(selected?: Card, next = 0) {
    setBusy(true); setMessage(''); setJobs([]); setMore(false);
    try {
      if (selected) {
        setCard(selected);
        const result = await portal<{rows:Job[]; more:boolean}>('office.supplier_archive',{card:selected.id,page:next});
        setJobs(result.rows); setMore(result.more); setPage(next);
        if (!result.rows.length) setMessage('Архівних заявок немає.');
      } else {
        setCard(null); setCards([]);
        const result = await portal<{cards:Card[]; refine?:boolean}>('office.supplier_archive',contractor ? {contractor} : {query});
        setCards(result.cards);
        if (!result.cards.length) setMessage(result.refine ? 'Уточніть ім’я або введіть повний телефон.' : 'Збігів не знайдено.');
      }
    } catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="ws-passport-apps"><h2>Архів постачальників</h2>
    <form onSubmit={e=>{e.preventDefault();void request();}}>
      {!contractor && <input aria-label="Телефон або ім’я постачальника" placeholder="Телефон або ім’я" required value={query} onChange={e=>setQuery(e.target.value)}/>}
      <button className="ws-button" disabled={busy}>{contractor?'Знайти історію за телефоном':'Знайти постачальника'}</button>
    </form>
    {cards.map(c=><button className="ws-button" disabled={busy} key={c.id} onClick={()=>void request(c)}>{c.card_title}</button>)}
    {card && <h3>{card.card_title}</h3>}
    {jobs.map(job=><p key={job.order_no}>№{job.order_no} · {job.day} · {job.site} · {job.status} · {job.assigned?'Призначений виконавець':'Згадка в архіві'}</p>)}
    {card && page>0 && <button disabled={busy} onClick={()=>void request(card,page-1)}>Назад</button>}
    {card && more && <button disabled={busy} onClick={()=>void request(card,page+1)}>Далі</button>}
    <div role="status">{busy?'Завантажуємо…':message}</div>
  </section>;
}
