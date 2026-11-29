import { useState } from 'react';
import { portal } from '@/portal/api';
import ContractorHistoryList, { type ContractorHistoryJob } from '@/components/ContractorHistoryList';

type Card = { id: string; card_title: string };
type Props = {
  contractor?: string;
  onOpenArchivedOrder?: (orderNo: string) => void;
};

export default function SupplierArchive({ contractor, onOpenArchivedOrder }: Props) {
  const [query,setQuery] = useState('');
  const [cards,setCards] = useState<Card[]>([]);
  const [card,setCard] = useState<Card|null>(null);
  const [jobs,setJobs] = useState<ContractorHistoryJob[]>([]);
  const [page,setPage] = useState(0);
  const [more,setMore] = useState(false);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  async function request(selected?: Card, next = 0) {
    setBusy(true); setMessage(''); setJobs([]); setMore(false);
    try {
      if (selected) {
        setCard(selected);
        const result = await portal<{rows:ContractorHistoryJob[]; more:boolean}>('office.supplier_archive',{card:selected.id,page:next});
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
  return <section className="ws-passport-apps supplier-archive"><h2>Архів постачальників</h2>
    <form onSubmit={e=>{e.preventDefault();void request();}}>
      {!contractor && <input aria-label="Телефон або ім’я постачальника" placeholder="Телефон або ім’я" required value={query} onChange={e=>setQuery(e.target.value)}/>}
      <button className="ws-button" disabled={busy}>{contractor?'Знайти історію за телефоном':'Знайти постачальника'}</button>
    </form>
    {!!cards.length && <div className="sa-cards">{cards.map(c=><button type="button" className="ws-button" disabled={busy} key={c.id} onClick={()=>void request(c)}>{c.card_title}</button>)}</div>}
    {card && <h3>{card.card_title}</h3>}
    <ContractorHistoryList jobs={jobs} onOpenArchivedOrder={onOpenArchivedOrder}/>
    {card && (page>0 || more) && <div className="sa-pagination">
      {page>0 && <button type="button" className="ws-button" disabled={busy} onClick={()=>void request(card,page-1)}>Назад</button>}
      {more && <button type="button" className="ws-button" disabled={busy} onClick={()=>void request(card,page+1)}>Далі</button>}
    </div>}
    <div role="status">{busy?'Завантажуємо…':message}</div>
  </section>;
}
