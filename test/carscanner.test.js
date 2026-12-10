import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRecording, summarize, unzip, importFiles } from '../src/scanner/carscanner.js';
import { mergeSessions } from '../src/scanner/view.js';

function brc({ samples, tests = [], tail = [] }) {
  const out = [];
  const str = s => { const b = new TextEncoder().encode(s); out.push(b.length, ...b); };
  const i32 = (v, unsigned) => { const d = new DataView(new ArrayBuffer(4)); unsigned ? d.setUint32(0, v, true) : d.setInt32(0, v, true); out.push(...new Uint8Array(d.buffer)); };
  const f64 = v => { const d = new DataView(new ArrayBuffer(8)); d.setFloat64(0, v, true); out.push(...new Uint8Array(d.buffer)); };
  str('CARSCANNERRECORD'); i32(2); out.push(0); str('Meu carro'); str('Volkswagen OBD-II / EOBD'); str('Adaptador');
  const ticks = (BigInt(Date.UTC(2026, 11, 4, 18, 58, 27)) + 62135596800000n) * 10000n;
  const d = new DataView(new ArrayBuffer(8)); d.setBigInt64(0, ticks, true); out.push(...new Uint8Array(d.buffer));
  for (const [id, name, unit] of [[13, 'Velocidade do veículo', 1], [12, 'RPM do motor', 6], [5, 'Temperatura do líquido de \r\narrefecimento', 15], [0, 'Voltagem do modulo OBD', 10], [235, 'Distância percorrida', 3], [232, 'Combustível usado', 24]]) {
    i32(0x00d56190, true); i32(id); str(name); str(name); i32(unit);
  }
  for (const [t, id, v] of samples) { i32(0x01274350, true); f64(t); i32(id); f64(v); }
  for (const json of tests) { i32(0x038757de, true); f64(1); str(JSON.stringify(json)); }
  out.push(...tail);
  return new Uint8Array(out).buffer;
}
const trip = () => brc({
  samples: [
    [17, 12, 800], [17, 0, 14.1], [17, 13, 0], [18, 5, 80], [600, 13, 90], [600, 12, 3200], [600, 5, 106], [610, 0, 13.9],
    [1200, 235, 12.5], [1200, 232, 1.5], [1200, 13, Infinity], [1217, 13, 0]
  ],
  tests: [{ TestType: 0, Name: 'Tempo de aceleração: 0-100 km/h', Value: '00:14.200' }]
});

test('lê gravação .brc: cabeçalho, PIDs, amostras e testes', () => {
  const r = parseRecording(trip());
  assert.equal(r.car, 'Meu carro');
  assert.equal(new Date(r.startMs).toISOString(), '2026-12-04T18:58:27.000Z');
  assert.equal(r.pids.get(5).name, 'Temperatura do líquido de arrefecimento');
  assert.equal(r.samples.get(13).v.length, 3, 'descarta valores não finitos');
  assert.equal(r.tests[0].Value, '00:14.200');
  assert.equal(r.truncated, false);
});

test('resume trajeto e sinaliza superaquecimento sem inventar consumo', () => {
  const s = summarize(parseRecording(trip()), 'a.brc');
  assert.equal(s.id, 'cs-20261204185827');
  assert.equal(s.startedAt, '2026-12-04T18:58:27');
  assert.equal(s.durationS, 1200);
  assert.equal(s.distanceKm, 12.5);
  assert.equal(s.kmPerL, 8.3);
  assert.equal(s.speedMax, 90);
  assert.equal(s.coolantMax, 106);
  assert.deepEqual([s.voltageMin, s.voltageMax, s.voltageWhileRunning], [13.9, 14.1, true]);
  assert.match(s.alerts[0], /106 °C/);
  assert.ok(s.series.speed.length <= 120);
  const parked = summarize(parseRecording(brc({ samples: [[1, 12, 800], [60, 235, 0], [60, 232, .2]] })));
  assert.equal(parked.kmPerL, null);
});

test('gravação cortada é lida até onde dá e marcada', () => {
  const r = parseRecording(brc({ samples: [[1, 13, 10]], tail: [0x50, 0x43, 0x27, 0x01, 1, 2] }));
  assert.equal(r.truncated, true);
  assert.equal(r.samples.get(13).v.length, 1);
  assert.throws(() => parseRecording(new TextEncoder().encode('\u0003abc').buffer), /Car Scanner/);
});

async function zip(entries) {
  const parts = [], central = [];
  let offset = 0;
  for (const [name, data, deflate] of entries) {
    const raw = new Uint8Array(data);
    const body = deflate ? new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()) : raw;
    const n = new TextEncoder().encode(name);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(8, deflate ? 8 : 0, true); local.setUint32(18, body.length, true); local.setUint32(22, raw.length, true); local.setUint16(26, n.length, true);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true); dir.setUint16(10, deflate ? 8 : 0, true); dir.setUint32(20, body.length, true); dir.setUint32(24, raw.length, true); dir.setUint16(28, n.length, true); dir.setUint32(42, offset, true);
    parts.push(new Uint8Array(local.buffer), n, body); central.push(new Uint8Array(dir.buffer), n);
    offset += 30 + n.length + body.length;
  }
  const size = central.reduce((a, b) => a + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true); end.setUint32(12, size, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)]).arrayBuffer();
}

test('backup .cbz: extrai só as gravações e deduplica com .brc avulso', async () => {
  const archive = await zip([['Currency', new TextEncoder().encode('R$'), false], ['2026-12-04 18-58-27.brc', trip(), true]]);
  assert.equal((await unzip(archive)).length, 2);
  const file = (name, buffer) => ({ name, arrayBuffer: async () => buffer });
  const { sessions, errors } = await importFiles([file('backup.cbz', archive), file('avulso.brc', trip()), file('lixo.txt', new ArrayBuffer(8))]);
  assert.equal(sessions.length, 2);
  assert.equal(errors.length, 1);
  const merged = mergeSessions([], sessions);
  assert.equal(merged.sessions.length, 1);
  assert.equal(merged.added, 1);
});
