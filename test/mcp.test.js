import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMcp } from '../worker/mcp.js';
import { applyMutation, emptyState, overview } from '../worker/garage.js';

function memoryStore(initial = emptyState()) {
  let state = initial;
  return { get state() { return state; }, async read() { return state; }, async mutate(op, input) { const r = applyMutation(state, op, input); state = r.state; return r.result; } };
}
let nextId = 1;
async function rpc(store, method, params, { headers = {} } = {}) {
  const response = await handleMcp(new Request('https://garagem.test/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params })
  }), store);
  return { status: response.status, body: response.status === 202 ? null : await response.json() };
}
const call = async (store, name, args = {}) => (await rpc(store, 'tools/call', { name, arguments: args })).body.result;
const parse = result => JSON.parse(result.content[0].text);

test('MCP streamable HTTP: initialize e tools/list em modo stateless', async () => {
  const store = memoryStore();
  const init = await rpc(store, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } }, { headers: { 'MCP-Protocol-Version': undefined } });
  assert.equal(init.status, 200);
  assert.equal(init.body.result.serverInfo.name, 'garagem-hugo');
  assert.match(init.body.result.instructions, /confirmação explícita/);
  const { body } = await rpc(store, 'tools/list', {});
  const tools = new Map(body.result.tools.map(t => [t.name, t]));
  for (const name of ['get_garage_overview', 'list_records', 'list_components', 'get_component', 'list_scanner_sessions', 'create_record', 'add_refuel', 'add_reminder', 'update_odometer']) assert.ok(tools.has(name), name);
  assert.equal(tools.get('list_records').annotations.readOnlyHint, true);
  assert.equal(tools.get('create_record').annotations.readOnlyHint, false);
  assert.match(tools.get('add_refuel').description, /confirme com o usuário/);
  const get = await handleMcp(new Request('https://garagem.test/mcp'), store);
  assert.equal(get.status, 405);
});

test('MCP grava pelas mesmas regras e lê de volta', async () => {
  const store = memoryStore();
  const record = parse(await call(store, 'create_record', { system: 'Arrefecimento', title: 'Motor a 106 °C parado', status: 'reprovado', kind: 'sintoma', componentId: 'cooling.fan', date: '2026-12-04' }));
  assert.equal(record.componentId, 'cooling.fan');
  const component = parse(await call(store, 'get_component', { id: 'cooling.fan' }));
  assert.equal(component.status, 'problem');
  const wrong = await call(store, 'create_record', { system: 'Iluminação', title: 'x', componentId: 'cooling.fan' });
  assert.equal(wrong.isError, true);
  assert.match(wrong.content[0].text, /pertence a Arrefecimento/);
  const invalid = await call(store, 'add_refuel', { odometer: -1, liters: 30 });
  assert.equal(invalid.isError, true);
  await call(store, 'add_refuel', { odometer: 150000, liters: 30, full: true, date: '2026-12-01' });
  await call(store, 'add_refuel', { odometer: 150300, liters: 40, full: true, date: '2026-12-08' });
  assert.equal(store.state.odometer, 150300);
  const lower = await call(store, 'update_odometer', { odometer: 1000 });
  assert.equal(lower.isError, true);
  const summary = parse(await call(store, 'get_garage_overview'));
  assert.deepEqual(summary.fuelAverage, { kmPerLiter: 7.5, distanceKm: 300, liters: 40, fullTanks: 2 });
  assert.equal(summary.needsAttention[0].title, 'Motor a 106 °C parado');
  const listed = parse(await call(store, 'list_records', { query: '106' }));
  assert.equal(listed.length, 1);
});

test('mutações não alteram o estado original e exigem data ou odômetro no lembrete', () => {
  const state = emptyState();
  assert.throws(() => applyMutation(state, 'add_reminder', { title: 'Correia' }), /data ou um odômetro/);
  const { state: next } = applyMutation(state, 'add_reminder', { title: 'Correia', odometer: 160000, componentId: 'engine.timing_belt' });
  assert.equal(state.reminders.length, 0);
  assert.equal(next.reminders[0].odometer, '160000');
  assert.equal(overview(next, '2026-12-10').upcomingReminders.length, 1);
});
