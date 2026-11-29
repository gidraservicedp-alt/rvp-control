import fs from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';

async function loadApi() {
  const calls = [];
  const response = { data: null, error: null };
  const supabase = { rpc(name, args) {
    const call = { name, args, signal: undefined };
    calls.push(call);
    const request = Promise.resolve(response);
    request.abortSignal = signal => { call.signal = signal; return request; };
    return request;
  } };
  const source = await fs.readFile(new URL('../src/lib/statisticsApi.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const api = {};
  new Function('require', 'exports', compiled)(name => {
    assert.equal(name, '@/lib/supabase', 'statistics must not issue a second legacy finance/raw-order request');
    return { supabase };
  }, api);
  return { api, calls, response };
}

test('statistics API defaults to the entire archive and preserves totals and more than 30 monthly observations', async () => {
  const { api, calls, response } = await loadApi();
  const data = { summary: { orders: 1703 }, monthly: Array.from({ length: 48 }, (_, index) => ({ month: `SYNTHETIC-${index}`, orders: index + 1 })) };
  response.data = data;
  assert.equal(await api.fetchStatistics(), data, 'aggregate response must not be clipped or recomputed on the client');
  assert.deepEqual(calls, [{ name: 'rpv_statistics', args: { p_from: null, p_to: null, p_source: 'all', p_network: null }, signal: undefined }]);
  assert.deepEqual(api.emptyStatisticsFilters, { from: '', to: '', source: 'all', network: '' });
});

test('statistics API forwards every selected filter and cancellation signal to one aggregate request', async () => {
  const { api, calls, response } = await loadApi();
  response.data = { limited: true };
  const controller = new AbortController();
  const filters = { from: '2026-05-01', to: '2026-05-31', source: 'keycrm', network: 'SYNTHETIC' };
  assert.deepEqual(await api.fetchStatistics(filters, controller.signal), { limited: true });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, { p_from: filters.from, p_to: filters.to, p_source: 'keycrm', p_network: 'SYNTHETIC' });
  assert.equal(calls[0].signal, controller.signal);
  assert.deepEqual(filters, { from: '2026-05-01', to: '2026-05-31', source: 'keycrm', network: 'SYNTHETIC' });
});

test('statistics API reports permission, retry and absent-response failures without returning stale data', async () => {
  const { api, response } = await loadApi();
  response.error = { code: '42501', message: 'PRIVATE ACL DETAILS' };
  await assert.rejects(api.fetchStatistics(), error => /Немає доступу/.test(error.message) && !/PRIVATE/.test(error.message));
  response.error = { code: 'TEST', message: 'Синтетична помилка' };
  await assert.rejects(api.fetchStatistics(), /Не вдалося завантажити статистику: Синтетична помилка/);
  response.error = null;
  response.data = null;
  await assert.rejects(api.fetchStatistics(), /Сервер не повернув статистику/);
});
