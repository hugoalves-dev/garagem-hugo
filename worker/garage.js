import { activeRecords, componentHistory, componentStatus, recordNeedsAttention, statuses } from '../src/vehicle/status.js';
import { byId, components } from '../src/vehicle/catalog.js';

export const SYSTEMS = ['Motor e versão', 'ABS e freios', 'Airbag', 'Injeção / EPC', 'Correia dentada', 'Carroceria / ferrugem', 'Chassi e identificação', 'Câmbio e embreagem', 'Suspensão e direção', 'Arrefecimento', 'Ar-condicionado', 'Limpadores e esguicho', 'Rádio e acessórios', 'Alarme / elétrica', 'OBD2 / scanner', 'Documentação', 'Pneus e rodas', 'Iluminação', 'Sintoma geral'];
export const RECORD_KINDS = ['inspecao', 'sintoma', 'servico', 'tarefa', 'reparo', 'substituicao', 'melhoria'];
export const RECORD_STATUSES = ['pendente', 'aprovado', 'reprovado', 'inconclusivo', 'agendado'];

export const garageToday = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const uid = () => 'id-' + crypto.randomUUID().replaceAll('-', '').slice(0, 16);
const withoutPhoto = ({ photoData, ...record }) => record;

export function emptyState() {
  return { odometer: '', fuel: 'Etanol', records: [], refuels: [], reminders: [] };
}

export function fuelAverage(refuels) {
  const full = refuels.filter(r => r.full).sort((a, b) => Number(a.odometer) - Number(b.odometer));
  if (full.length < 2) return null;
  const first = full[0], last = full[full.length - 1], distance = Number(last.odometer) - Number(first.odometer);
  const liters = refuels.filter(r => Number(r.odometer) > Number(first.odometer) && Number(r.odometer) <= Number(last.odometer)).reduce((s, r) => s + Number(r.liters || 0), 0);
  return distance > 0 && liters > 0 ? { kmPerLiter: Math.round(distance / liters * 10) / 10, distanceKm: distance, liters, fullTanks: full.length } : null;
}

export function overview(state, today = garageToday()) {
  const active = activeRecords(state.records);
  const counts = Object.fromEntries(RECORD_STATUSES.map(s => [s, active.filter(r => r.status === s).length]));
  const sessions = state.scannerSessions || [];
  const { series, ...lastScan } = sessions[0] || {};
  return {
    vehicle: 'Volkswagen Fox 1.6 2005/2006 (1ª geração), etanol',
    today, odometerKm: state.odometer === '' ? null : Number(state.odometer), fuel: state.fuel || 'Etanol',
    sideDoors: state.sideDoors ?? null,
    activeRecordsByStatus: counts,
    needsAttention: active.filter(r => recordNeedsAttention(r, today)).map(summary),
    upcomingReminders: [...state.reminders].sort((a, b) => String(a.date || '9999').localeCompare(String(b.date || '9999'))).slice(0, 10),
    fuelAverage: fuelAverage(state.refuels),
    scannerSessions: sessions.length,
    lastScannerSession: sessions.length ? lastScan : null
  };
}

const summary = r => ({ id: r.id, date: r.date, system: r.system, title: r.title, kind: r.kind, status: r.status, risk: r.risk, componentId: r.componentId || null, deadline: r.deadline || null, nextStep: r.nextStep || '' });

export function listRecords(state, { system, status, kind, componentId, query, includeResolved = true, limit = 50 } = {}) {
  const pool = includeResolved ? state.records : activeRecords(state.records);
  const term = query?.toLowerCase();
  return pool.filter(r => (!system || r.system === system) && (!status || r.status === status) && (!kind || r.kind === kind) &&
    (!componentId || r.componentId === componentId) &&
    (!term || [r.title, r.observation, r.result, r.nextStep].join(' ').toLowerCase().includes(term)))
    .sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, limit).map(summary);
}

export function getRecord(state, id) {
  const record = state.records.find(r => r.id === id);
  if (!record) throw new Error('Registro não encontrado: ' + id);
  return withoutPhoto({ ...record, hasPhoto: Boolean(record.photoId) });
}

export function listComponents(state, { system, mode, query } = {}, today = garageToday()) {
  const term = query?.toLowerCase();
  return components.filter(c => (!system || c.system === system) && (!mode || c.mode === mode) && (!term || c.name.toLowerCase().includes(term) || c.id.includes(term)))
    .map(c => {
      const { records, reminders } = componentHistory(state, c.id);
      const status = componentStatus(records, reminders, today, state.odometer);
      return { id: c.id, name: c.name, system: c.system, mode: c.mode, optional: c.optional, status, statusLabel: statuses[status][0] };
    });
}

export function getComponent(state, id, today = garageToday()) {
  const c = byId.get(id);
  if (!c) throw new Error('Peça não encontrada: ' + id);
  const { records, reminders } = componentHistory(state, id);
  const status = componentStatus(records, reminders, today, state.odometer);
  return { id, name: c.name, system: c.system, mode: c.mode, optional: c.optional, status, statusLabel: statuses[status][0], records: records.map(summary), reminders };
}

export function scannerSessions(state, { limit = 20 } = {}) {
  return (state.scannerSessions || []).slice(0, limit).map(({ series, ...s }) => s);
}
export function scannerSession(state, id, includeSeries = false) {
  const s = (state.scannerSessions || []).find(x => x.id === id);
  if (!s) throw new Error('Gravação não encontrada: ' + id);
  if (includeSeries) return s;
  const { series, ...rest } = s;
  return rest;
}

function checkComponent(componentId, system) {
  if (!componentId) return;
  const c = byId.get(componentId);
  if (!c) throw new Error('Peça desconhecida: ' + componentId);
  if (system && c.system !== system) throw new Error('A peça ' + c.name + ' pertence a ' + c.system + ', não a ' + system + '.');
}

export const mutations = {
  create_record(state, input) {
    if (!SYSTEMS.includes(input.system)) throw new Error('Sistema inválido.');
    checkComponent(input.componentId, input.system);
    const record = {
      id: uid(), system: input.system, title: input.title.trim(), status: input.status || 'pendente', kind: input.kind || 'inspecao',
      date: input.date || garageToday(), observation: input.observation || '', result: input.result || '', risk: input.risk || 'baixo',
      cost: input.cost ?? '', responsible: input.responsible || 'Proprietário', deadline: input.deadline || '', repair: Boolean(input.repair),
      rollback: '', nextStep: input.nextStep || '', location: input.location || '', source: input.source || 'Agente via MCP', photoId: '',
      ...(input.componentId ? { componentId: input.componentId } : {})
    };
    state.records.push(record);
    return record;
  },
  add_refuel(state, input) {
    const item = { id: uid(), date: input.date || garageToday(), odometer: input.odometer, liters: input.liters, amount: input.amount || 0, full: Boolean(input.full), note: input.note || '' };
    state.refuels.push(item);
    state.odometer = Math.max(Number(state.odometer || 0), item.odometer);
    return item;
  },
  add_reminder(state, input) {
    checkComponent(input.componentId);
    if (!input.date && !input.odometer) throw new Error('Informe uma data ou um odômetro alvo.');
    const item = { id: uid(), title: input.title.trim(), responsible: input.responsible || '', date: input.date || '', odometer: input.odometer ? String(input.odometer) : '', note: input.note || '', ...(input.componentId ? { componentId: input.componentId } : {}) };
    state.reminders.push(item);
    return item;
  },
  update_odometer(state, input) {
    const previous = state.odometer === '' ? null : Number(state.odometer);
    if (previous != null && input.odometer < previous && !input.allowDecrease) throw new Error('O odômetro novo (' + input.odometer + ') é menor que o atual (' + previous + '). Confirme e repita com allowDecrease.');
    state.odometer = input.odometer;
    return { previous, current: input.odometer };
  }
};

export function applyMutation(state, op, input) {
  const fn = mutations[op];
  if (!fn) throw new Error('Operação desconhecida: ' + op);
  const next = structuredClone(state || emptyState());
  for (const key of ['records', 'refuels', 'reminders']) if (!Array.isArray(next[key])) next[key] = [];
  const result = fn(next, input);
  return { state: next, result };
}
