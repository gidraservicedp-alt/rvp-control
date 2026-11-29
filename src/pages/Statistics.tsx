import { useEffect, useState } from 'react';
import PageHeader from '@/components/PageHeader';
import ContractorWorkHistory from './ContractorWorkHistory';
import RPVStatistics from './RPVStatistics';
import './rpv-statistics.css';

export type StatisticsTab = 'contractors' | 'rpv';

type Props = {
  activeTab?: StatisticsTab;
  onTabChange?: (tab: StatisticsTab) => void;
};

export default function Statistics({ activeTab, onTabChange }: Props) {
  const [localTab, setLocalTab] = useState<StatisticsTab>(activeTab ?? 'contractors');
  const tab = activeTab ?? localTab;
  const [visited, setVisited] = useState<Record<StatisticsTab, boolean>>({
    contractors: tab === 'contractors',
    rpv: tab === 'rpv',
  });

  useEffect(() => {
    setVisited(previous => previous[tab] ? previous : { ...previous, [tab]: true });
  }, [tab]);

  function selectTab(value: StatisticsTab) {
    setLocalTab(value);
    onTabChange?.(value);
  }

  return <PageHeader pageTitle="Статистика" pageSubtitle="Уся історія замовлень, обсяги та підрядники">
    <nav aria-label="Розділи статистики" className="statistics-tabs">
      {([['contractors', 'Підрядники'], ['rpv', 'Графіки РПВ']] as const).map(([value, label]) => <button
        key={value}
        type="button"
        aria-pressed={tab === value}
        aria-controls={`statistics-panel-${value}`}
        onClick={() => selectTab(value)}
      >{label}</button>)}
    </nav>
    {(visited.contractors || tab === 'contractors') && <div id="statistics-panel-contractors" className="statistics-panel" hidden={tab !== 'contractors'}>
      <ContractorWorkHistory />
    </div>}
    {(visited.rpv || tab === 'rpv') && <div id="statistics-panel-rpv" className="statistics-panel" hidden={tab !== 'rpv'}>
      <RPVStatistics active={tab === 'rpv'} />
    </div>}
  </PageHeader>;
}
