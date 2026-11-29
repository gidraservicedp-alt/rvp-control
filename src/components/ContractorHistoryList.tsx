import { ChevronRight } from 'lucide-react';
import { archivedStatus, formatArchiveDay } from '@/lib/archivedOrders';
import './contractor-history-list.css';

export type ContractorHistoryJob = {
  order_no: string;
  day: string | null;
  site: string | null;
  status: string | null;
  assigned: boolean;
};

type Props = {
  jobs: ContractorHistoryJob[];
  onOpenArchivedOrder?: (orderNo: string) => void;
};

export default function ContractorHistoryList({ jobs, onOpenArchivedOrder }: Props) {
  if (!jobs.length) return null;

  return <ul className="contractor-history-list" aria-label="Історія замовлень підрядника">
    {jobs.map(job => {
      const status = archivedStatus(job.status ?? '');
      const day = formatArchiveDay(job.day);
      const site = job.site?.trim() || 'Об’єкт не вказано';
      const assignment = job.assigned ? 'Підрядник у замовленні' : 'Потребує звірки';
      const content = <>
        <span className="chl-heading">
          <span className="chl-number">KeyCRM № {job.order_no}</span>
          <span className={`chl-status is-${status.tone}`}>{status.label}</span>
        </span>
        <span className="chl-location">
          <span className="chl-site" title={site}>{site}</span>
          {onOpenArchivedOrder && <ChevronRight className="chl-chevron" size={18} aria-hidden="true" />}
        </span>
        <span className="chl-meta">
          <span className="chl-date">{day}</span>
          <span className={`chl-assignment${job.assigned ? '' : ' needs-review'}`}>{assignment}</span>
        </span>
      </>;

      return <li key={job.order_no}>
        {onOpenArchivedOrder ? <button
          type="button"
          className="chl-card is-interactive"
          onClick={() => onOpenArchivedOrder(job.order_no)}
          aria-label={`Відкрити в архіві замовлення № ${job.order_no}. ${site}. ${day}. ${status.label}. ${assignment}.`}
          title="Відкрити в архіві"
        >{content}</button> : <article className="chl-card">{content}</article>}
      </li>;
    })}
  </ul>;
}
