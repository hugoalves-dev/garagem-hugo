// Formato reverso dos arquivos do app Car Scanner ELM OBD2:
// .brc = gravação (strings com prefixo 7-bit, inteiros e doubles little-endian)
// .cbz = backup do app (ZIP com gravações .brc e configurações)
const PID_DEFINITION = 0x00d56190;
const SAMPLE = 0x01274350;
const TEST_RESULT = 0x038757de;
const TICKS_TO_UNIX_MS = 62135596800000;

export const PIDS = {
  voltage: 0, load: 4, coolant: 5, map: 11, rpm: 12, speed: 13, intake: 15,
  fuelRate: 230, fuelUsed: 232, distance: 235
};
const SERIES = ['speed', 'rpm', 'coolant', 'voltage'];
const MAX_POINTS = 120;

class Reader {
  constructor(buffer) { this.view = new DataView(buffer); this.bytes = new Uint8Array(buffer); this.p = 0; }
  get left() { return this.bytes.length - this.p; }
  need(n) { if (this.left < n) throw new RangeError('Fim inesperado do arquivo'); }
  u8() { this.need(1); return this.bytes[this.p++]; }
  i32() { this.need(4); const v = this.view.getInt32(this.p, true); this.p += 4; return v; }
  u32() { this.need(4); const v = this.view.getUint32(this.p, true); this.p += 4; return v; }
  f64() { this.need(8); const v = this.view.getFloat64(this.p, true); this.p += 8; return v; }
  i64() { this.need(8); const v = this.view.getBigInt64(this.p, true); this.p += 8; return v; }
  str() {
    let n = 0, shift = 0, b;
    do { b = this.u8(); n |= (b & 127) << shift; shift += 7; } while (b & 128 && shift < 35);
    this.need(n);
    const text = new TextDecoder().decode(this.bytes.subarray(this.p, this.p + n));
    this.p += n;
    return text;
  }
}

function localIso(ms) { return new Date(ms).toISOString().slice(0, 19); }

export function parseRecording(buffer) {
  const r = new Reader(buffer);
  if (r.str() !== 'CARSCANNERRECORD') throw new Error('Não é uma gravação do Car Scanner (.brc).');
  const version = r.i32();
  r.u8();
  const car = r.str(), profile = r.str(), adapter = r.str();
  // DateTime.Ticks em horário local do celular: tratado como "relógio de parede", sem fuso.
  const startMs = Number(r.i64() / 10000n) - TICKS_TO_UNIX_MS;
  const pids = new Map(), samples = new Map(), tests = [];
  let truncated = false;
  try {
    while (r.left >= 4) {
      const marker = r.u32();
      if (marker === PID_DEFINITION) {
        const id = r.i32(), name = r.str(), short = r.str(), unit = r.i32();
        pids.set(id, { name: name.replace(/\s+/g, ' ').trim(), short, unit });
      } else if (marker === SAMPLE) {
        const t = r.f64(), id = r.i32(), v = r.f64();
        if (!Number.isFinite(v) || !Number.isFinite(t)) continue;
        if (!samples.has(id)) samples.set(id, { t: [], v: [] });
        const s = samples.get(id); s.t.push(t); s.v.push(v);
      } else if (marker === TEST_RESULT) {
        const t = r.f64(), raw = r.str();
        try { tests.push({ t, ...JSON.parse(raw) }); } catch (_) {}
      } else { truncated = true; break; }
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    truncated = true;
  }
  return { version, car, profile, adapter, startMs, pids, samples, tests, truncated };
}

function stats(series, filter) {
  if (!series) return null;
  let min = Infinity, max = -Infinity, sum = 0, n = 0;
  for (let i = 0; i < series.v.length; i++) {
    if (filter && !filter(i)) continue;
    const v = series.v[i];
    if (v < min) min = v; if (v > max) max = v; sum += v; n++;
  }
  return n ? { min, max, avg: sum / n, last: series.v[series.v.length - 1], count: n } : null;
}

function valueAt(series, t) {
  if (!series?.t.length) return null;
  let lo = 0, hi = series.t.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (series.t[mid] <= t) lo = mid; else hi = mid - 1; }
  return series.v[lo];
}

export function downsample(series, t0, t1, points = MAX_POINTS) {
  if (!series?.t.length) return [];
  const span = Math.max(1e-6, t1 - t0), buckets = new Map();
  for (let i = 0; i < series.t.length; i++) {
    const k = Math.min(points - 1, Math.floor((series.t[i] - t0) / span * points));
    const b = buckets.get(k) || buckets.set(k, [0, 0, 0]).get(k);
    b[0] += series.t[i]; b[1] += series.v[i]; b[2]++;
  }
  return [...buckets.keys()].sort((a, b) => a - b).map(k => {
    const [ts, vs, n] = buckets.get(k);
    return [Math.round(ts / n - t0), Math.round(vs / n * 10) / 10];
  });
}

const round = (v, digits = 1) => v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** digits) / 10 ** digits;

export function summarize(recording, source = '') {
  const { samples, startMs } = recording;
  const get = id => samples.get(id);
  let t0 = Infinity, t1 = -Infinity;
  for (const s of samples.values()) { t0 = Math.min(t0, s.t[0]); t1 = Math.max(t1, s.t[s.t.length - 1]); }
  if (!Number.isFinite(t0)) { t0 = 0; t1 = 0; }
  const rpm = get(PIDS.rpm), voltage = get(PIDS.voltage);
  const speed = stats(get(PIDS.speed)), rpmStats = stats(rpm), coolant = stats(get(PIDS.coolant));
  const running = voltage ? stats(voltage, i => (valueAt(rpm, voltage.t[i]) || 0) > 500) : null;
  const moving = stats(get(PIDS.speed), i => get(PIDS.speed).v[i] > 2);
  const distanceKm = stats(get(PIDS.distance))?.max ?? null;
  const fuelL = stats(get(PIDS.fuelUsed))?.max ?? null;
  const startedAt = localIso(startMs);
  const summary = {
    id: 'cs-' + startedAt.replace(/\D/g, ''),
    source: String(source).slice(0, 120),
    startedAt, date: startedAt.slice(0, 10),
    durationS: Math.round(t1 - t0),
    car: recording.car, profile: recording.profile,
    distanceKm: round(distanceKm, 2), fuelL: round(fuelL, 2),
    kmPerL: distanceKm > .5 && fuelL > 0 ? round(distanceKm / fuelL, 1) : null,
    speedMax: round(speed?.max, 0), speedAvgMoving: round(moving?.avg, 0),
    rpmMax: round(rpmStats?.max, 0),
    coolantMax: round(coolant?.max, 0), coolantLast: round(coolant?.last, 0),
    intakeMax: round(stats(get(PIDS.intake))?.max, 0),
    loadMax: round(stats(get(PIDS.load))?.max, 0),
    voltageMin: round(running?.min ?? stats(voltage)?.min, 1), voltageMax: round(running?.max ?? stats(voltage)?.max, 1),
    voltageWhileRunning: !!running,
    tests: recording.tests.slice(0, 20).map(t => ({ name: String(t.Name || 'Teste').slice(0, 80), value: String(t.Value || '').slice(0, 20) })),
    truncated: recording.truncated,
    series: Object.fromEntries(SERIES.map(k => [k, downsample(get(PIDS[k]), t0, t1)]))
  };
  summary.alerts = alerts(summary);
  return summary;
}

// Limiares conservadores: servem para chamar atenção, não para diagnosticar.
export function alerts(s) {
  const list = [];
  if (s.coolantMax >= 105) list.push('Temperatura do motor chegou a ' + s.coolantMax + ' °C. Verifique o arrefecimento.');
  if (s.voltageWhileRunning && s.voltageMin != null && s.voltageMin < 12.8) list.push('Tensão com motor ligado caiu para ' + s.voltageMin + ' V. Verifique bateria e alternador.');
  if (s.voltageWhileRunning && s.voltageMax != null && s.voltageMax > 15.2) list.push('Tensão com motor ligado chegou a ' + s.voltageMax + ' V. Verifique o regulador do alternador.');
  if (s.truncated) list.push('A gravação terminou com dados incompletos; parte do trecho pode faltar.');
  return list;
}

export async function unzip(buffer) {
  const bytes = new Uint8Array(buffer), view = new DataView(buffer);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Arquivo .cbz inválido: não é um ZIP.');
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error('Arquivo .cbz corrompido.');
    const method = view.getUint16(p + 10, true), size = view.getUint32(p + 20, true);
    const nameLength = view.getUint16(p + 28, true), extra = view.getUint16(p + 30, true), comment = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLength));
    entries.push({ name, method, size, local });
    p += 46 + nameLength + extra + comment;
  }
  return entries.map(entry => ({
    name: entry.name,
    async read() {
      const start = entry.local + 30 + view.getUint16(entry.local + 26, true) + view.getUint16(entry.local + 28, true);
      const data = bytes.slice(start, start + entry.size);
      if (entry.method === 0) return data.buffer;
      if (entry.method !== 8) throw new Error('Compressão não suportada em ' + entry.name);
      return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
    }
  }));
}

export async function importFiles(files) {
  const sessions = [], errors = [];
  for (const file of files) {
    const name = file.name || 'arquivo';
    try {
      const buffer = await file.arrayBuffer();
      const isZip = new Uint8Array(buffer, 0, 2).every((b, i) => b === [0x50, 0x4b][i]);
      if (isZip) {
        for (const entry of await unzip(buffer)) {
          if (!/\.brc$/i.test(entry.name)) continue;
          try { sessions.push(summarize(parseRecording(await entry.read()), entry.name)); }
          catch (error) { errors.push(entry.name + ': ' + error.message); }
        }
      } else sessions.push(summarize(parseRecording(buffer), name));
    } catch (error) { errors.push(name + ': ' + error.message); }
  }
  return { sessions, errors };
}
