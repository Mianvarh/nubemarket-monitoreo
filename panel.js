(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const set = (id, value) => { const node = $(id); const text = String(value); if (node.textContent !== text) node.textContent = text; };
  const number = (n, digits = 1) => n == null ? 'Sin dato' : new Intl.NumberFormat('es-PE', { maximumFractionDigits: digits }).format(n);
  const time = ms => new Date(ms).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  const date = ms => new Date(ms).toLocaleString('es-PE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const finite = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null;
  const Q = {
    api: 'up{job="api"}', db: 'max(nubemarket_db_activa)',
    cpu: '100*rate(process_cpu_seconds_total{job="api"}[30s])',
    memory: 'process_resident_memory_bytes{job="api"}',
    latency: 'histogram_quantile(0.95,sum by(le)(rate(nubemarket_latencia_segundos_bucket[30s])))',
    requests: 'sum by(estado)(rate(nubemarket_solicitudes_total[30s]))',
    errors: '100 * (sum(rate(nubemarket_solicitudes_total{estado=~"5.."}[30s])) or vector(0)) / (sum(rate(nubemarket_solicitudes_total[30s])) > 0) or vector(0)',
    orders: 'sum(increase(nubemarket_pedidos_total{guardado="si"}[15m]))',
    failedOrders: 'sum(increase(nubemarket_pedidos_total{guardado="no"}[15m]))',
    sales: 'sum(increase(nubemarket_ventas_soles_total[15m]))',
    traffic: 'sum(rate(nubemarket_bytes_enviados_total[30s]))',
    alerts: 'ALERTS{alertstate=~"firing|pending"}'
  };
  const charts = {
    cpu: { title: 'CPU', unit: '% de un núcleo', suffix: ' %', threshold: 70, queries: [Q.cpu] },
    latency: { title: 'Latencia p95', unit: 'segundos', suffix: ' s', threshold: 1, queries: [Q.latency] },
    requests: { title: 'Solicitudes', unit: 'solicitudes / s', suffix: ' req/s', queries: [Q.requests] },
    orders: { title: 'Pedidos', unit: 'pedidos / min', suffix: ' ped/min', queries: ['60*sum(rate(nubemarket_pedidos_total{guardado="si"}[30s]))', '60*sum(rate(nubemarket_pedidos_total{guardado="no"}[30s]))'] },
    traffic: { title: 'Tráfico', unit: 'bytes / s', suffix: ' B/s', queries: [Q.traffic] }
  };
  const params = new URLSearchParams(location.search);
  const from = finite(params.get('from')), to = finite(params.get('to'));
  const frozen = from !== null && to !== null && from >= 0 && to > from && to <= 8640000000000000;
  const state = { minutes: 5, chart: 'cpu', view: 'rules', selected: null, rules: [], logs: [], mails: [], metrics: {}, alertSeries: [], history: [], sequence: 0, failures: [], busy: false, range: null, chartStatus: 'Cargando historial…', rulesStatus: 'Cargando reglas…', logsStatus: 'Cargando errores…', mailsStatus: '' };
  const conditions = { CPUAlta: 'Se activa si la CPU de la API supera 70 % de un núcleo.', MemoriaAlta: 'Se activa si la API usa más de 200 MiB de memoria.', LatenciaAlta: 'Se activa si la latencia p95 supera 1 segundo.', ErroresAltos: 'Se activa si más del 5 % de las respuestas son errores 5xx.', BaseDatosCaida: 'Se activa si MySQL deja de responder.', APICaida: 'Se activa si la API deja de responder al monitoreo.' };
  const stateName = s => ({ inactive: 'Normal', pending: 'Pendiente', firing: 'Activa', unknown: 'Sin dato' }[s] || 'Sin dato');
  function element(tag, className, text) { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = text; return n; }
  function svg(tag, attributes) { const n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [key, value] of Object.entries(attributes || {})) n.setAttribute(key, value); return n; }
  // Keyed reconciliation keeps focus, selected rows and scroll positions across refreshes.
  function reconcile(parent, items, keyOf, create, update) {
    const existing = new Map(Array.from(parent.children).map(n => [n.dataset.key, n]));
    items.forEach((item, index) => {
      const key = String(keyOf(item, index)); let node = existing.get(key);
      if (!node) { node = create(item); node.dataset.key = key; }
      existing.delete(key); update(node, item);
      if (parent.children[index] !== node) parent.insertBefore(node, parent.children[index] || null);
    });
    existing.forEach(node => node.remove());
  }
  async function request(path, parameters = {}) {
    const response = await fetch(path + '?' + new URLSearchParams(parameters), { signal: AbortSignal.timeout(9000), cache: 'no-store' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const data = await response.json();
    if (data.status === 'error') throw new Error(data.error || 'Consulta rechazada');
    return data;
  }
  const result = data => {
    if (!data || data.status !== 'success' || !Array.isArray(data.data?.result)) throw new Error('Respuesta de métricas inválida');
    return data.data.result;
  };
  const instant = (query, range) => request('/mon/query', { query, ...(frozen ? { time: range.end / 1000 } : {}) }).then(result);
  const rangeQuery = (query, range) => request('/mon/query_range', { query, start: range.start / 1000, end: range.end / 1000, step: range.step }).then(result);
  const firstValue = rows => finite(rows?.[0]?.value?.[1]);
  const progress = [ ['cpu', 'CPU', 70, '%'], ['memory', 'Memoria', 200 * 1048576, 'MiB'], ['latency', 'Latencia', 1, 's'], ['errors', 'Errores', 5, '%'] ];
  progress.forEach(([key, title]) => {
    const row = element('div', 'progress-row'); const label = element('div', 'progress-label');
    label.append(element('span', '', title), element('span')); const bar = element('div', 'bar');
    bar.setAttribute('role', 'meter'); bar.setAttribute('aria-label', title + ' frente al umbral');
    bar.append(element('div', 'bar-fill')); row.append(label, bar); row.id = 'progress-' + key; $('progress-bars').append(row);
  });
  function renderMetrics() {
    const m = state.metrics;
    set('orders', number(m.orders, 0)); set('sales', m.sales == null ? 'Sin dato' : 'S/ ' + number(m.sales, 0));
    $('orders').title = 'Guardados en 15 min · No guardados: ' + number(m.failedOrders, 0);
    const active = state.alertSeries == null ? null : state.alertSeries.filter(r => r.metric.alertstate === 'firing' && firstValue([r]) > 0).length;
    set('alerts-count', active == null ? '—' : active); set('alert-chip', active == null ? 'sin dato' : active ? 'atención' : 'en orden');
    $('alert-chip').classList.toggle('danger', active > 0);
    for (const key of ['api', 'db']) {
      set(key, m[key] == null ? 'Sin dato' : m[key] === 1 ? 'Activa' : 'Caída');
      set(key + '-note', m[key] == null ? 'Métrica no disponible' : m[key] === 1 ? 'Servicio disponible' : 'Requiere atención');
    }
    set('cpu', m.cpu == null ? 'Sin dato' : number(m.cpu) + ' %');
    set('latency', m.latency == null ? 'Sin dato' : number(m.latency, 3) + ' s');
    const failed = { api: m.api === 0, db: m.db === 0, cpu: m.cpu > 70, latency: m.latency > 1 };
    Object.entries(failed).forEach(([key, value]) => $('card-' + key).classList.toggle('failed', value));
    $('card-api').classList.toggle('healthy', m.api === 1 && m.db === 1 && m.cpu != null && m.latency != null && !Object.values(failed).some(Boolean) && m.memory != null && m.memory <= 200 * 1048576 && m.errors != null && m.errors <= 5 && active === 0);
    progress.forEach(([key, , max, unit]) => {
      const value = m[key]; const row = $('progress-' + key); const display = key === 'memory' && value != null ? value / 1048576 : value;
      row.firstChild.lastChild.textContent = number(display, key === 'latency' ? 2 : 1) + (value == null ? '' : ' ' + unit) + ' / ' + (key === 'memory' ? 200 : max) + ' ' + unit;
      const bar = row.lastChild; bar.firstChild.style.transform = `scaleX(${value == null ? 0 : Math.min(1, Math.max(0, value / max))})`;
      bar.firstChild.classList.toggle('exceeded', value > max); bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', String(max));
      if (value == null) bar.removeAttribute('aria-valuenow'); else bar.setAttribute('aria-valuenow', String(Math.min(max, Math.max(0, value))));
      bar.setAttribute('aria-valuetext', row.firstChild.lastChild.textContent);
    });
  }
  function renderHistory() {
    const { start, end, step } = state.range; const buckets = [];
    if (state.history !== null) {
      const count = Math.ceil((end - start) / (step * 1000)); const levels = Array(count).fill(0);
      state.history.forEach(series => (series.values || []).forEach(([t, v]) => {
        const i = Math.min(count - 1, Math.max(0, Math.round((t * 1000 - start) / (step * 1000))));
        if (finite(v) > 0) levels[i] = Math.max(levels[i], series.metric.alertstate === 'firing' ? 2 : 1);
      }));
      levels.forEach((level, i) => { const last = buckets[buckets.length - 1]; if (last?.level === level) last.count++; else buckets.push({ key: i, level, count: 1 }); });
    }
    reconcile($('history-segments'), buckets, b => b.key, () => element('div', 'segment'), (node, b) => {
      node.className = 'segment ' + ['', 'pending', 'firing'][b.level]; node.style.flex = b.count;
      node.title = time(start + b.key * step * 1000) + ' · ' + ['Sin alertas', 'Pendiente', 'Activa'][b.level];
    });
    $('history-track').setAttribute('aria-label', state.history === null ? 'Historial no disponible' : buckets.map(b => time(start + b.key * step * 1000) + ': ' + ['sin alertas', 'pendiente', 'activa'][b.level]).join('; '));
    set('history-now', state.history === null ? 'sin dato' : frozen ? 'corte' : 'ahora'); set('history-end', time(end).slice(0, 5));
  }
  let plotted = [], cursor = null;
  // Monotone cubic: smooth, without overshooting the measured values.
  function smooth(p) {
    if (!p.length) return '';
    const n = p.length, slope = [], m = [];
    for (let i = 0; i < n - 1; i++) slope.push((p[i + 1].y - p[i].y) / (p[i + 1].x - p[i].x));
    for (let i = 0; i < n; i++) m.push(i === 0 ? slope[0] || 0 : i === n - 1 ? slope[n - 2] : slope[i - 1] * slope[i] <= 0 ? 0 : 2 * slope[i - 1] * slope[i] / (slope[i - 1] + slope[i]));
    let d = 'M' + p[0].x + ',' + p[0].y;
    for (let i = 0; i < n - 1; i++) { const k = (p[i + 1].x - p[i].x) / 3; d += ` C${p[i].x + k},${p[i].y + m[i] * k} ${p[i + 1].x - k},${p[i + 1].y - m[i + 1] * k} ${p[i + 1].x},${p[i + 1].y}`; }
    return d;
  }
  // The drawing area follows the real size of the card.
  let W = 600, H = 170;
  new ResizeObserver(([entry]) => {
    const w = Math.round(entry.contentRect.width), h = Math.round(entry.contentRect.height);
    if (w < 50 || h < 50 || (w === W && h === H)) return;
    W = w; H = h; $('chart').setAttribute('viewBox', `0 0 ${W} ${H}`);
    $('threshold').setAttribute('x2', W - 14); $('threshold-label').setAttribute('x', W - 15);
    $('chart-focus').firstElementChild.setAttribute('y2', H - 8);
    if (state.range) renderChart();
  }).observe($('chart').parentElement);
  function renderChart() {
    const config = charts[state.chart], r = state.range;
    set('chart-unit', config.unit); $('chart').setAttribute('aria-label', 'Historial de ' + config.title);
    $('chart').setAttribute('tabindex', '0');
    set('chart-start', time(r.start).slice(0, 5)); set('chart-end', time(r.end).slice(0, 5));
    const series = state.chartData || []; let max = config.threshold || 0;
    series.forEach(s => (s.values || []).forEach(v => { const value = finite(v[1]); if (value !== null) max = Math.max(max, value); })); max = max > 0 ? max * 1.18 : 1;
    const x = t => 42 + (t * 1000 - r.start) / (r.end - r.start) * (W - 56), y = v => H - 8 - v / max * (H - 24);
    const guides = Array.from({ length: 5 }, (_, i) => ({ i, value: max * i / 4 }));
    reconcile($('chart-grid'), guides, g => g.i, () => { const g = svg('g'); g.append(svg('line'), svg('text')); return g; }, (node, g) => {
      const yy = y(g.value); Object.entries({ x1: 42 + g.i * (W - 56) / 4, x2: 42 + g.i * (W - 56) / 4, y1: 12, y2: H - 8, stroke: '#e5e5e5' }).forEach(([k, v]) => node.firstChild.setAttribute(k, v));
      node.lastChild.setAttribute('x', '34'); node.lastChild.setAttribute('y', yy + 4); node.lastChild.setAttribute('text-anchor', 'end'); node.lastChild.textContent = number(g.value, max < 5 ? 2 : 0);
    });
    plotted = []; const paths = [];
    series.forEach((s, index) => {
      const points = (s.values || []).filter(v => finite(v[1]) !== null).map(([t, v]) => ({ t, value: Number(v), x: x(t), y: y(Number(v)) }));
      const name = s.metric?.estado ? 'HTTP ' + s.metric.estado : state.chart === 'orders' ? (index === 0 ? 'Guardados' : 'No guardados') : config.title;
      // Split missing samples so outages are never bridged with a fabricated line.
      const segments = []; points.forEach(p => { const last = segments[segments.length - 1]; if (!last || p.t - last[last.length - 1].t > r.step * 1.6) segments.push([p]); else last.push(p); });
      paths.push({ key: s.key || JSON.stringify(s.metric) + index, points, segments, color: index === 0 ? '#111213' : index === 1 ? '#799d13' : '#aa342e', name }); plotted.push({ points, name });
    });
    reconcile($('chart-series'), paths, s => s.key, () => svg('g'), (node, series) => {
      reconcile(node, series.segments, (_, i) => i, () => { const g = svg('g'); g.append(svg('path'), svg('path'), svg('circle')); return g; }, (g, points) => {
        const d = smooth(points); g.children[0].setAttribute('d', d + ` L${points[points.length - 1].x},${H - 8} L${points[0].x},${H - 8} Z`); g.children[0].setAttribute('fill', 'url(#fill)');
        Object.entries({ d, fill: 'none', stroke: series.color, 'stroke-width': 2.5 }).forEach(([k, v]) => g.children[1].setAttribute(k, v));
        Object.entries({ cx: points[points.length - 1].x, cy: points[points.length - 1].y, r: 3, fill: series.color }).forEach(([k, v]) => g.children[2].setAttribute(k, v));
      });
    });
    const hasData = plotted.some(s => s.points.length); $('chart-empty').hidden = hasData;
    set('chart-empty', state.chartStatus || 'Sin muestras en este rango');
    set('chart-legend', paths.map(p => p.name).join(' · ') || config.title);
    $('threshold').style.display = config.threshold ? '' : 'none'; $('threshold-label').style.display = config.threshold ? '' : 'none';
    if (config.threshold) { const yy = y(config.threshold); $('threshold').setAttribute('y1', yy); $('threshold').setAttribute('y2', yy); $('threshold-label').setAttribute('y', yy - 5); set('threshold-label', 'Umbral ' + number(config.threshold) + config.suffix); }
    if (cursor !== null) showPoint(cursor); else $('chart-focus').setAttribute('hidden', '');
  }
  function showPoint(ratio) {
    cursor = Math.max(0, Math.min(1, ratio)); const target = state.range.start / 1000 + cursor * (state.range.end - state.range.start) / 1000;
    const found = plotted.map(s => ({ name: s.name, point: s.points.reduce((best, p) => !best || Math.abs(p.t - target) < Math.abs(best.t - target) ? p : best, null) })).filter(s => s.point);
    if (!found.length) return;
    const p = found[0].point; const focus = $('chart-focus'); focus.removeAttribute('hidden'); focus.firstElementChild.setAttribute('x1', p.x); focus.firstElementChild.setAttribute('x2', p.x); focus.children[1].setAttribute('cx', p.x); focus.children[1].setAttribute('cy', p.y);
    const label = $('chart-label'), text = label.lastElementChild; text.textContent = number(p.value, p.value < 10 ? 2 : 0) + charts[state.chart].suffix;
    const width = text.getComputedTextLength() + 18; label.firstElementChild.setAttribute('width', width); label.firstElementChild.setAttribute('x', -width / 2);
    label.setAttribute('transform', `translate(${Math.max(42 + width / 2, Math.min(W - width / 2, p.x))},${p.y > 42 ? p.y - 36 : p.y + 12})`);
    set('chart-tip', time(p.t * 1000) + ' · ' + found.map(s => s.name + ': ' + number(s.point.value, 3) + charts[state.chart].suffix).join(' · '));
  }
  $('chart').addEventListener('pointermove', e => { const rect = $('chart').getBoundingClientRect(); showPoint(((e.clientX - rect.left) / rect.width * W - 42) / (W - 56)); });
  $('chart').addEventListener('pointerleave', () => { if (document.activeElement !== $('chart')) { cursor = null; $('chart-focus').setAttribute('hidden', ''); set('chart-tip', ''); } });
  $('chart').addEventListener('focus', () => showPoint(cursor ?? 1));
  $('chart').addEventListener('keydown', e => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) { e.preventDefault(); showPoint(e.key === 'Home' ? 0 : e.key === 'End' ? 1 : (cursor ?? 1) + (e.key === 'ArrowLeft' ? -1 : 1) * state.range.step * 1000 / (state.range.end - state.range.start)); } });
  function currentRules() {
    return state.rules.map(rule => {
      if (!frozen) return rule;
      const matches = state.alertSeries?.filter(s => s.metric.alertname === rule.name && firstValue([s]) > 0);
      return { ...rule, state: matches == null ? 'unknown' : matches.some(s => s.metric.alertstate === 'firing') ? 'firing' : matches.length ? 'pending' : 'inactive', alerts: (matches || []).map(s => ({ value: s.value[1], labels: s.metric })) };
    });
  }
  function renderRules() {
    const isLogs = state.view === 'logs'; const rows = isLogs ? [...state.logs] : currentRules().filter(r => state.view !== 'active' || ['pending', 'firing'].includes(r.state));
    const keyOf = r => isLogs ? r.key : r.name;
    const severity = { firing: 0, pending: 1 };
    if (!isLogs) rows.sort((a, b) => (severity[a.state] ?? 2) - (severity[b.state] ?? 2));
    if (!state.userSelected || !rows.some(r => keyOf(r) === state.selected)) { state.selected = rows.length ? keyOf(rows[0]) : null; state.userSelected = false; }
    const list = $('rule-list');
    reconcile(list, rows, keyOf, () => { const b = element('button', 'rule-row'); b.append(element('span'), element('span', 'state')); b.addEventListener('click', () => { state.selected = b.dataset.key; state.userSelected = true; renderRules(); }); return b; }, (node, row) => {
      node.classList.toggle('selected', keyOf(row) === state.selected); node.setAttribute('aria-pressed', String(keyOf(row) === state.selected));
      node.firstChild.textContent = isLogs ? time(row.ms) + ' · ' + (row.data.evento || 'Error') : row.name;
      node.lastChild.textContent = isLogs ? String(row.data.estado || 'ERROR') : stateName(row.state); node.lastChild.className = 'state ' + (isLogs ? 'firing' : row.state);
    });
    let empty = list.querySelector('.empty'); if (!rows.length) { if (!empty) { empty = element('p', 'empty'); list.append(empty); } empty.textContent = isLogs ? state.logsStatus || 'Sin errores en este rango.' : state.rulesStatus || (state.view === 'active' ? 'Sin alertas activas ni pendientes.' : 'No hay reglas disponibles.'); }
    const selected = rows.find(r => keyOf(r) === state.selected); $('rule-summary').classList.toggle('log-detail', isLogs);
    if (!selected) { set('rule-name', isLogs ? 'Errores registrados' : 'Reglas de alerta'); set('rule-summary', empty?.textContent || 'Selecciona una regla.'); ['state', 'severity', 'duration', 'value'].forEach(k => set('rule-' + k, '—')); set('rule-expression', frozen ? 'Consulta al instante de corte' : 'Prometheus · evaluación en vivo'); $('rule-link').href = 'evidencias.html#alertas'; return; }
    if (isLogs) {
      const d = selected.data; set('rule-name', d.evento || 'Error de la API'); set('rule-state', time(selected.ms)); set('rule-summary', [d.metodo, d.ruta, d.detalle].filter(Boolean).join(' · ') || selected.raw); set('rule-severity', d.nivel || 'ERROR'); set('rule-duration', d.ms == null ? '—' : number(finite(d.ms)) + ' ms'); set('rule-value', d.estado || '—'); set('rule-expression', 'Loki · servicio="api"'); $('rule-link').href = 'evidencias.html#alertas';
    } else {
      set('rule-name', selected.name); set('rule-state', stateName(selected.state)); set('rule-summary', selected.alerts?.find(a => a.annotations?.resumen)?.annotations.resumen || conditions[selected.name] || selected.query || 'Sin resumen'); set('rule-severity', ({ critical: 'Crítica', warning: 'Advertencia', info: 'Informativa' }[selected.labels?.severity] || { critica: 'Crítica', advertencia: 'Advertencia' }[selected.labels?.severidad] || selected.labels?.severidad || 'Sin definir')); set('rule-duration', number(finite(selected.duration), 0) + (finite(selected.duration) == null ? '' : ' s')); set('rule-value', frozen ? (selected.state === 'firing' ? 'Superado' : 'En orden') : selected.alerts?.length ? selected.alerts.map(a => number(finite(a.value), 3)).join(' · ') : 'Sin activar'); set('rule-expression', selected.query || 'Sin consulta'); $('rule-expression').title = selected.query || ''; $('rule-link').href = 'evidencias.html#alertas';
    }
  }
  function renderSummary() {
    const events = [...state.logs.map(log => ({ key: 'l' + log.key, ms: log.ms, kind: 'log', title: log.data.evento || 'Error de la API', detail: [log.data.metodo, log.data.ruta, log.data.estado, log.data.detalle].filter(Boolean).join(' · ') })), ...state.mails.map(mail => ({ key: 'm' + (mail.ID || mail.Id || mail.Created + mail.Subject), ms: Date.parse(mail.Created), kind: /FIRING/.test(mail.Subject) ? 'log' : 'mail', title: mail.Subject || 'Correo sin asunto', detail: 'Correo' }))].filter(e => Number.isFinite(e.ms)).sort((a, b) => b.ms - a.ms).slice(0, 12);
    reconcile($('summary-list'), events, e => e.key, () => { const n = element('article', 'event'); n.append(element('time'), element('h3'), element('p')); return n; }, (node, event) => { node.className = 'event ' + event.kind; node.children[0].textContent = date(event.ms); node.children[0].dateTime = new Date(event.ms).toISOString(); node.children[1].textContent = event.title; node.children[2].textContent = event.detail; });
    if (!events.length) $('summary-list').append(element('p', 'empty', state.logsStatus || state.mailsStatus ? [state.logsStatus, state.mailsStatus].filter(Boolean).join(' · ') : 'Sin correos ni errores en este periodo.'));
    set('summary-status', state.mailsStatus || (state.mails.length + ' correos · ' + state.logs.length + ' errores'));
  }
  async function refresh() {
    if (document.hidden) return;
    const seq = ++state.sequence; state.busy = true; const end = frozen ? to : demoNow(); const start = frozen ? from : end - state.minutes * 60000; const range = { start, end, step: Math.max(5, Math.ceil((end - start) / 1000 / 100)) }; state.range = range;
    const chart = state.chart; const keys = Object.keys(Q).filter(k => !['alerts', 'requests'].includes(k));
    const tasks = keys.map(key => ({ key, source: 'Métricas', run: () => instant(Q[key], range).then(firstValue) }));
    tasks.push({ key: 'alertSeries', source: 'Alertas', run: () => instant(Q.alerts, range) }, { key: 'history', source: 'Historial', run: () => rangeQuery(Q.alerts, range) }, { key: 'chartData', source: 'Gráfico', run: async () => (await Promise.all(charts[chart].queries.map(q => rangeQuery(q, range)))).flat() }, { key: 'rules', source: 'Reglas', run: async () => { const data = await request('/mon/rules'); if (!Array.isArray(data.data?.groups)) throw new Error('Reglas inválidas'); return data.data.groups.flatMap(g => g.rules || []).filter(r => r.type === 'alerting' || r.name && r.state); } }, { key: 'logs', source: 'Loki', run: async () => {
      const data = await request('/mon/logs', { query: '{servicio="api"} | json | nivel=`ERROR`', start: (BigInt(Math.floor(start)) * 1000000n).toString(), end: (BigInt(Math.floor(end)) * 1000000n).toString(), limit: 50, direction: 'backward' });
      return result(data).flatMap(s => (s.values || []).map(([stamp, raw]) => { let parsed; try { parsed = JSON.parse(raw); } catch { parsed = { detalle: raw }; } return { key: stamp + raw, ms: Number(BigInt(stamp) / 1000000n), data: parsed, raw }; })).sort((a, b) => b.ms - a.ms);
    } }, { key: 'mails', source: 'Mailpit', run: async () => { const data = await request('/mon/mails'); if (!Array.isArray(data.messages)) throw new Error('Respuesta de correos inválida'); return data.messages.filter(m => { const t = Date.parse(m.Created); return Number.isFinite(t) && t <= end; }); } });
    const responses = await Promise.allSettled(tasks.map(t => t.run())); if (seq !== state.sequence) return;
    state.failures = []; state.metrics = {}; state.rulesStatus = ''; state.logsStatus = ''; state.mailsStatus = ''; state.chartStatus = '';
    responses.forEach((response, i) => {
      const task = tasks[i]; const ok = response.status === 'fulfilled';
      if (!ok) state.failures.push(task.source);
      if (keys.includes(task.key)) state.metrics[task.key] = ok ? response.value : null;
      else { state[task.key] = ok ? response.value : ['alertSeries', 'history'].includes(task.key) ? null : []; }
      if (!ok && task.key === 'rules') state.rulesStatus = 'No se pudieron cargar las reglas.';
      if (!ok && task.key === 'logs') state.logsStatus = 'Loki no disponible';
      if (!ok && task.key === 'mails') state.mailsStatus = 'Mailpit no disponible';
      if (!ok && task.key === 'chartData') state.chartStatus = 'No se pudo consultar el gráfico';
    });
    // A failed scrape can leave stale application samples in Prometheus for minutes.
    if (state.metrics.api === 0) ['db', 'cpu', 'memory', 'latency', 'errors', 'traffic'].forEach(k => { state.metrics[k] = null; });
    renderMetrics(); renderHistory(); renderChart(); renderRules(); renderSummary();
    const failures = [...new Set(state.failures)]; set('connection', failures.length ? 'Sin conexión: ' + failures.join(', ') : frozen ? 'Rango congelado' : 'Demo grabada del 02/12/2026');
    $('connection-dot').className = failures.length ? 'error' : 'live'; set('updated', (frozen ? 'Corte · ' + date(end) : time(demoNow()))); state.busy = false;
  }
  function pressed(group, attribute, value) { group.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset[attribute] === String(value)))); }
  $('range').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; state.minutes = Number(b.dataset.minutes); pressed($('range'), 'minutes', state.minutes); cursor = null; refresh(); });
  $('chart-tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; state.chart = b.dataset.chart; state.chartData = []; state.chartStatus = 'Cargando historial…'; cursor = null; pressed($('chart-tabs'), 'chart', state.chart); if (state.range) renderChart(); refresh(); });
  $('rules-tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; state.view = b.dataset.view; pressed($('rules-tabs'), 'view', state.view); renderRules(); });
  $('refresh').addEventListener('click', refresh);
  if (frozen) { $('range').hidden = true; $('frozen-range').hidden = false; set('frozen-range', 'Rango fijo · ' + date(from) + ' a ' + date(to)); }
  document.addEventListener('visibilitychange', () => { if (document.hidden) { set('connection', 'En pausa · pestaña oculta'); $('connection-dot').className = ''; } else refresh(); });
  refresh(); setInterval(() => { if (!document.hidden && !state.busy && !frozen) refresh(); }, 5000);
})();
