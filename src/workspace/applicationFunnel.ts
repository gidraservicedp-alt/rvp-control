import type { Application, ApplicationStatus } from '../types';
export const APPLICATION_STAGES: readonly ApplicationStatus[] = ['Нова','Прийнята','В роботі','Виконана','Скасована'];
type SaleApplication = Pick<Application, 'status' | 'actualVolume' | 'saleUnitPrice' | 'requestedVolume'>;
export function saleVolume(app: SaleApplication) {
  if (app.actualVolume > 0 && Number.isFinite(app.actualVolume)) return app.actualVolume;
  return app.status !== 'Виконана' && app.requestedVolume && app.requestedVolume > 0 && Number.isFinite(app.requestedVolume) ? app.requestedVolume : null;
}
export function cardAmount(app: SaleApplication): number | null {
  if (app.status === 'Нова') return null;
  const volume = saleVolume(app), rate = app.saleUnitPrice;
  if (!volume || !rate || !Number.isFinite(rate) || rate <= 0) return null;
  const milli = BigInt(Math.round(volume * 1000));
  const rateCents = BigInt(Math.round(rate * 100));
  return Number((milli * rateCents + 500n) / 1000n) / 100;
}
export function buildApplicationFunnel<T extends SaleApplication>(applications: readonly T[]) {
  return APPLICATION_STAGES.map(status => {
    const cards = applications.filter(app => app.status === status);
    const values = cards.map(cardAmount);
    const cents = values.reduce<number>((sum, v) => sum + (v === null ? 0 : Math.round(v * 100)),0);
    return {status,cards,total:cents/100,unspecified:values.filter(v => v === null).length};
  });
}
