import test from 'node:test';
import assert from 'node:assert/strict';
import { archivedStatus, formatArchiveDay } from '../src/lib/archivedOrders.ts';

test('archive status presentation separates completion, pending payment, cancellation and unknown states', () => {
  for (const value of ['ВЫПОЛНЕН', 'completed', ' акт підписаний_ ', 'ОПЛАЧЕН ЗАКАЗЧИКОМ']) {
    assert.equal(archivedStatus(value).tone, 'completed');
  }
  for (const value of [' отменён ', 'ОТМЕНЕНО', 'скасована', 'cancelled', 'canceled']) {
    assert.equal(archivedStatus(value).tone, 'cancelled', value);
    assert.equal(archivedStatus(value).label, 'Скасовано');
  }
  assert.deepEqual(archivedStatus(' К ОПЛАТЕ '), { label: 'До оплати', tone: 'pending' });
  assert.deepEqual(archivedStatus(''), { label: 'Статус не вказано', tone: 'neutral' });
  assert.deepEqual(archivedStatus('НЕЗНАЙОМИЙ СТАТУС'), { label: 'Незнайомий статус', tone: 'neutral' });
});

test('archive calendar dates remain the same day regardless of offset and missing dates are explicit', () => {
  assert.equal(formatArchiveDay('2026-05-01'), '01.05.2026');
  assert.equal(formatArchiveDay('2026-05-01T23:30:00-07:00'), '01.05.2026');
  assert.equal(formatArchiveDay('2026-05-01T00:30:00+14:00'), '01.05.2026');
  assert.equal(formatArchiveDay(null), 'Дата не вказана');
  assert.equal(formatArchiveDay(''), 'Дата не вказана');
  assert.equal(formatArchiveDay('needs review'), 'needs review');
});
