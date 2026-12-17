import type { Application, ApplicationStatus } from '../types';

export const APPLICATION_STAGES: readonly ApplicationStatus[] = [
  'Нова', 'Прийнята', 'В роботі', 'Виконана', 'Скасована',
];

// amount is the mapped card value (explicit payout, otherwise the existing
// volume × unit price calculation). Never interpret it as customer revenue.
export function cardAmount(app: Pick<Application, 'amount'>): number {
  return Number.isFinite(app.amount) && app.amount > 0
    ? Math.round(app.amount * 100) / 100
    : 0;
}

export function buildApplicationFunnel<T extends Pick<Application, 'status' | 'amount'>>(applications: readonly T[]) {
  return APPLICATION_STAGES.map(status => {
    const cards = applications.filter(app => app.status === status);
    const cents = cards.reduce((total, app) => total + Math.round(cardAmount(app) * 100), 0);
    return { status, cards, total: cents / 100, unspecified: cards.filter(app => cardAmount(app) === 0).length };
  });
}
