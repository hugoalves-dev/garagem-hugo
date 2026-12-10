export const MAX_SESSIONS = 400;
const seriesLabels = { speed: 'Velocidade (km/h)', rpm: 'RPM', coolant: 'Temperatura do motor (°C)', voltage: 'Tensão (V)' };

const unit = (v, suffix, digits = 0) => v == null ? '—' : num(v, digits) + ' ' + suffix;
const num = (v, digits = 0) => v == null ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: digits, minimumFractionDigits: digits });
export function duration(seconds) {
  const m = Math.round((seconds || 0) / 60);
  return m >= 60 ? Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' min' : m + ' min';
}
export function dateTime(iso) {
  const [date, time] = String(iso).split('T');
  return new Date(date + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }) + ' · ' + (time || '').slice(0, 5);
}

export function mergeSessions(current, incoming) {
  const byId = new Map((current || []).map(s => [s.id, s]));
  let added = 0;
  for (const s of incoming) { if (!byId.has(s.id)) added++; byId.set(s.id, s); }
  const all = [...byId.values()].sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
  return { sessions: all.slice(0, MAX_SESSIONS), added, updated: incoming.length - added, dropped: Math.max(0, all.length - MAX_SESSIONS) };
}

export function totals(sessions) {
  const km = sessions.reduce((sum, s) => sum + (s.distanceKm || 0), 0);
  const fuel = sessions.reduce((sum, s) => sum + (s.distanceKm > .5 && s.fuelL > 0 ? s.fuelL : 0), 0);
  const kmWithFuel = sessions.reduce((sum, s) => sum + (s.distanceKm > .5 && s.fuelL > 0 ? s.distanceKm : 0), 0);
  const coolant = Math.max(-Infinity, ...sessions.map(s => s.coolantMax ?? -Infinity));
  return { km, fuel, kmPerL: fuel > 0 ? kmWithFuel / fuel : null, coolantMax: Number.isFinite(coolant) ? coolant : null };
}

export function summaryText(s) {
  return [
    'Gravação do Car Scanner de ' + dateTime(s.startedAt) + ' (' + duration(s.durationS) + ').',
    s.distanceKm ? 'Distância: ' + num(s.distanceKm, 1) + ' km' + (s.fuelL > 0 ? ', combustível: ' + num(s.fuelL, 2) + ' L' : '') + (s.kmPerL ? ' (' + num(s.kmPerL, 1) + ' km/L)' : '') + '.' : 'Carro parado durante a gravação.',
    'Máximas: ' + num(s.speedMax) + ' km/h, ' + num(s.rpmMax) + ' RPM, motor a ' + num(s.coolantMax) + ' °C.',
    s.voltageMin != null ? 'Tensão' + (s.voltageWhileRunning ? ' com motor ligado' : '') + ': ' + num(s.voltageMin, 1) + '–' + num(s.voltageMax, 1) + ' V.' : '',
    ...(s.alerts || [])
  ].filter(Boolean).join('\n');
}

export function sessionCard(s, escape) {
  const stat = (label, value) => '<span><small>' + label + '</small><strong>' + value + '</strong></span>';
  return '<article class="record-card scanner-card"><div class="record-card-top"><span class="record-icon">⌕</span><div class="record-title"><strong>' + escape(dateTime(s.startedAt)) + '</strong><small>' + escape(duration(s.durationS) + ' · ' + (s.source || 'Car Scanner')) + '</small></div>' +
    (s.alerts?.length ? '<span class="status-badge reprovado"><i class="dot failed"></i>Atenção</span>' : '<span class="status-badge aprovado"><i class="dot approved"></i>Sem alertas</span>') + '</div>' +
    '<div class="scanner-stats">' + stat('Distância', unit(s.distanceKm, 'km', 1)) + stat('Consumo', s.kmPerL ? num(s.kmPerL, 1) + ' km/L' : '—') +
    stat('Vel. máx.', unit(s.speedMax, 'km/h')) + stat('RPM máx.', num(s.rpmMax)) + stat('Motor máx.', unit(s.coolantMax, '°C')) +
    stat('Tensão', s.voltageMin == null ? '—' : num(s.voltageMin, 1) + '–' + num(s.voltageMax, 1) + ' V') + '</div>' +
    (s.alerts || []).map(a => '<p class="scanner-alert">' + escape(a) + '</p>').join('') +
    (s.tests?.length ? '<details class="scanner-tests"><summary>Medições do app (' + s.tests.length + ')</summary>' + s.tests.map(t => '<div><span>' + escape(t.name) + '</span><strong>' + escape(t.value) + '</strong></div>').join('') + '</details>' : '') +
    '<div class="record-actions"><button type="button" data-scanner-chart="' + escape(s.id) + '">Ver gráficos</button><button type="button" data-scanner-record="' + escape(s.id) + '">Registrar inspeção</button><button type="button" class="danger" data-scanner-delete="' + escape(s.id) + '">Excluir</button></div></article>';
}

export function chart(points, label, escape) {
  if (!points?.length) return '<figure class="scanner-chart"><figcaption>' + escape(label) + '</figcaption><div class="empty-note">Sem leituras deste sensor.</div></figure>';
  const w = 600, h = 140, pad = 26;
  const tMax = Math.max(1, points[points.length - 1][0]);
  let lo = Math.min(...points.map(p => p[1])), hi = Math.max(...points.map(p => p[1]));
  if (hi - lo < 1) { lo -= .5; hi += .5; }
  const x = t => pad + t / tMax * (w - pad - 6), y = v => h - 18 - (v - lo) / (hi - lo) * (h - 30);
  const path = points.map((p, i) => (i ? 'L' : 'M') + x(p[0]).toFixed(1) + ' ' + y(p[1]).toFixed(1)).join('');
  const fmt = v => num(v, hi - lo < 10 ? 1 : 0);
  return '<figure class="scanner-chart"><figcaption>' + escape(label) + '</figcaption><svg viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="' + escape(label + ': mínimo ' + fmt(lo) + ', máximo ' + fmt(hi)) + '">' +
    '<line x1="' + pad + '" x2="' + (w - 6) + '" y1="' + y(hi) + '" y2="' + y(hi) + '" class="grid"/><line x1="' + pad + '" x2="' + (w - 6) + '" y1="' + y(lo) + '" y2="' + y(lo) + '" class="grid"/>' +
    '<text x="2" y="' + (y(hi) + 4) + '">' + fmt(hi) + '</text><text x="2" y="' + (y(lo) + 4) + '">' + fmt(lo) + '</text>' +
    (points.length > 1 ? '<text x="' + (w - 6) + '" y="' + (h - 2) + '" text-anchor="end">' + duration(tMax) + '</text>' : '') +
    (points.length === 1 ? '<circle cx="' + x(points[0][0]).toFixed(1) + '" cy="' + y(points[0][1]).toFixed(1) + '" r="3.5"/>' : '<path d="' + path + '"/>') + '</svg></figure>';
}

export function charts(s, escape) {
  return Object.entries(seriesLabels).map(([key, label]) => chart(s.series?.[key], label, escape)).join('');
}
