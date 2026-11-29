import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Archive, ArrowLeft, Building2, CalendarDays, ChevronDown, FileText, Loader2, Phone, RefreshCw, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { archivedStatus, formatArchiveDay, type ArchivedOrder, type ArchivedOrderResponse } from '@/lib/archivedOrders';
import './archived-order.css';

const numbers = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 2 });
const currency = new Intl.NumberFormat('uk-UA', { style: 'currency', currency: 'UAH', maximumFractionDigits: 2 });
const assignmentNames: Record<string, string> = {
  order_item: 'У позиціях замовлення',
  manager_comment: 'За телефоном у коментарі',
  client_card: 'За телефоном у заявці',
  conflict: 'Призначення потребує звірки',
};

export default function ArchivedOrderWorkspace({ orderNo, onClose, onOpenSite }: {
  orderNo: string;
  onClose: () => void;
  onOpenSite?: (site: string) => void;
}) {
  const [order, setOrder] = useState<ArchivedOrder | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    let active = true;
    setOrder(null); setError(''); setLoading(true);
    const load = async () => {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(orderNo)) throw new Error('Невірний номер архівного замовлення.');
      const response = await supabase.rpc('rpv_archived_order', { p_order_no: orderNo });
      if (response.error) throw response.error;
      const data = response.data as ArchivedOrderResponse | null;
      if (!data || 'not_found' in data) throw new Error('Замовлення не знайдено в архіві.');
      if ('limited' in data) throw new Error('Денний ліміт переглядів архіву вичерпано.');
      if (active) setOrder(data);
    };
    load().catch((err: Error & { code?: string }) => {
      if (active) setError(err.code === '42501' ? 'Немає доступу до архіву замовлень.' : err.message || 'Не вдалося завантажити замовлення.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [orderNo, attempt]);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panel.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); close.current(); }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], summary, [tabindex="0"]') ?? [])
        .filter(element => element.getClientRects().length > 0);
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', keydown, true);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', keydown, true);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  const status = archivedStatus(order?.status ?? '');
  return createPortal(<div className="ao-overlay">
    <div className="ao-backdrop" onClick={onClose} aria-hidden="true" />
    <div className="ao-panel" ref={panel} role="dialog" aria-modal="true" aria-labelledby="archive-order-title">
      <header className="ao-topbar">
        <button className="ao-back" type="button" onClick={onClose}><ArrowLeft size={17} aria-hidden="true" /> До історії</button>
        <span><Archive size={15} aria-hidden="true" /> Архів замовлень</span>
        <button className="ao-close" type="button" onClick={onClose} aria-label="Закрити архівне замовлення"><X size={19} /></button>
      </header>
      <div className="ao-body">
        <div className="ao-heading">
          <p className="ao-eyebrow">Історія KeyCRM</p>
          <div><h1 id="archive-order-title">Замовлення № {orderNo}</h1>{order && <span className={`ao-status is-${status.tone}`}>{status.label}</span>}</div>
        </div>
        {loading && <p className="ao-message" role="status"><Loader2 size={20} className="animate-spin" aria-hidden="true" /> Завантажуємо архівне замовлення…</p>}
        {error && <div className="ao-error" role="alert"><p>{error}</p><button className="ao-button" type="button" onClick={() => setAttempt(value => value + 1)}><RefreshCw size={15} /> Спробувати ще раз</button></div>}
        {order && <>
          <section className="ao-site" aria-label="Об’єкт замовлення">
            <span className="ao-site-icon" aria-hidden="true"><Building2 size={22} /></span>
            <div><h2>{[order.network, order.azk_code && `АЗК ${order.azk_code}`].filter(Boolean).join(' · ') || 'Об’єкт замовлення'}</h2>
              <p>{order.site || 'Адресу не вказано'}</p>{order.region && <small>{order.region}</small>}
              {order.site_id && onOpenSite && <button type="button" className="ao-text-button" onClick={() => onOpenSite(order.site_id!)}>Паспорт об’єкта</button>}
            </div>
          </section>
          <dl className="ao-facts">
            <div><dt><CalendarDays size={14} aria-hidden="true" /> Дата замовлення</dt><dd>{formatArchiveDay(order.day)}</dd><small>{order.date_basis}</small></div>
            <div><dt>РПВ · обсяг замовлення</dt><dd>{order.rpv_order_m3 == null ? 'Не вказано' : `${numbers.format(order.rpv_order_m3)} м³`}</dd>
              <small>{order.volume_basis === 'confirmed' ? 'Підтверджений факт' : order.volume_basis === 'comment' ? 'Із заявки / коментаря' : 'Потребує уточнення'}</small></div>
          </dl>
          {order.volume_review && <p className="ao-notice">Обсяг потребує звірки. У підсумку збережено підтверджений факт, якщо він є.</p>}
          {order.volume_note && <p className="ao-volume-note"><span>Розпізнано в заявці:</span> {order.volume_note}</p>}
          <section className="ao-section" aria-labelledby="archive-contractors-title">
            <h2 id="archive-contractors-title">Підрядники</h2>
            {order.contractors.length ? <div className="ao-contractors">{order.contractors.map((contractor, index) => <div className="ao-contractor" key={`${contractor.phone}-${index}`}>
              <div><strong>{contractor.name}</strong><small className={contractor.assigned ? '' : 'ao-warning'}>{assignmentNames[contractor.assignment_basis] || (contractor.assigned ? 'Підрядник у замовленні' : 'Потребує звірки')}</small></div>
              {contractor.phone && <a href={`tel:${contractor.phone}`}><Phone size={14} aria-hidden="true" />{contractor.phone.replace(/^(\+380)(\d{2})(\d{3})(\d{2})(\d{2})$/, '$1 $2 $3 $4 $5')}</a>}
            </div>)}</div> : <p className="ao-muted">Підрядника ще не визначено.</p>}
          </section>
          <section className="ao-section" aria-labelledby="archive-services-title">
            <h2 id="archive-services-title">Послуги замовлення</h2>
            {order.services.length ? <ul className="ao-services">{order.services.map((service, index) => <li key={`${service.service}-${index}`}>
              <div><strong>{service.service}</strong>{service.evidence && <small>{service.evidence}</small>}</div>
              <span>{service.qty == null ? 'Обсяг не вказано' : `${numbers.format(service.qty)} ${service.unit || ''}`}</span>
            </li>)}</ul> : <p className="ao-muted">Окремі позиції послуг в архіві не збережені.</p>}
          </section>
          {order.financial_access && order.finance && <section className="ao-section" aria-labelledby="archive-finance-title">
            <h2 id="archive-finance-title">Суми в архіві</h2>
            <dl className="ao-finance">
              <div><dt>Сума замовлення</dt><dd>{order.finance.customer_total_uah == null ? 'Немає даних' : currency.format(order.finance.customer_total_uah)}</dd></div>
              <div><dt>Закупівля за позиціями CRM</dt><dd>{order.finance.crm_procurement_uah == null ? 'Немає даних' : currency.format(order.finance.crm_procurement_uah)}</dd></div>
            </dl><p className="ao-muted">Оплату підряднику потрібно звірити окремо.</p>
          </section>}
          {order.sources.length > 0 && <section className="ao-section" aria-labelledby="archive-sources-title">
            <h2 id="archive-sources-title">Заявка та коментарі</h2>
            {order.sources.map((source, index) => <details className="ao-source" key={`${source.label}-${index}`} open={index === 0}>
              <summary><span><FileText size={16} aria-hidden="true" />{source.label}</span><ChevronDown size={16} aria-hidden="true" /></summary>
              <p>{source.text}</p>
            </details>)}
          </section>}
          {order.files.length > 0 && <section className="ao-section" aria-labelledby="archive-files-title">
            <h2 id="archive-files-title">Документи, зазначені в архіві</h2>
            <ul className="ao-files">{order.files.map((file, index) => <li key={`${file}-${index}`}><FileText size={15} aria-hidden="true" />{file}</li>)}</ul>
          </section>}
          <p className="ao-footnote">Архівна картка KeyCRM{order.created_day ? ` · створено ${formatArchiveDay(order.created_day)}` : ''}</p>
        </>}
      </div>
    </div>
  </div>, document.body);
}
