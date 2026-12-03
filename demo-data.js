// Versión pública: responde las consultas del panel y de la tienda con la grabación real de la demo.
(() => {
  'use strict';
  const DATA = fetch('grabacion.json').then(r => r.json());
  const json = d => new Response(JSON.stringify(d), { headers: { 'Content-Type': 'application/json' } });
  const at = s => Date.parse('2026-12-02T' + s + '-05:00');
  const START = at('20:33:20'), END = at('20:39:00');
  let base = START, t0 = performance.now(), paused = false;
  const raw = () => paused ? base : base + performance.now() - t0;
  window.demoNow = () => { let t = raw(); if (t >= END) { base = START; t0 = performance.now(); t = base; } return Math.floor(t); };
  const real = window.fetch.bind(window);
  const params = new URLSearchParams(location.search), frozenTo = Number(params.get('to')) || 0;
  window.fetch = async (input, opt = {}) => {
    const u = new URL(input, location.href), p = u.searchParams;
    if (u.pathname.startsWith('/api/')) return store(u.pathname.slice(5), opt);
    if (!u.pathname.startsWith('/mon/')) return real(input, opt);
    const D = await DATA, now = frozenTo || window.demoNow();
    const ok = (resultType, result) => json({ status: 'success', data: { resultType, result } });
    const series = q => { if (!(q in D.series)) throw new Error('Consulta no grabada: ' + q); return D.series[q]; };
    const last = (s, t) => { for (let i = s.values.length - 1; i >= 0; i--) if (s.values[i][0] <= t) return t - s.values[i][0] < 6 ? s.values[i] : null; return null; };
    switch (u.pathname) {
      case '/mon/query': { const t = Number(p.get('time')) || now / 1000; return ok('vector', series(p.get('query')).map(s => ({ metric: s.metric, value: last(s, t) })).filter(s => s.value)); }
      case '/mon/query_range': { const a = +p.get('start'), b = +p.get('end'); return ok('matrix', series(p.get('query')).map(s => ({ metric: s.metric, values: s.values.filter(v => v[0] >= a && v[0] <= b) })).filter(s => s.values.length)); }
      case '/mon/rules': return json({ status: 'success', data: { groups: D.rules.map(g => ({ ...g, rules: g.rules.map(r => {
        const active = D.series['ALERTS{alertstate=~"firing|pending"}'].filter(s => s.metric.alertname === r.name && last(s, now / 1000));
        const value = (D.values[r.name] || []).map(s => last(s, now / 1000)).find(Boolean);
        return { ...r, state: active.some(s => s.metric.alertstate === 'firing') ? 'firing' : active.length ? 'pending' : 'inactive', alerts: active.map(s => ({ labels: s.metric, state: s.metric.alertstate, value: value ? value[1] : null })) };
      }) })) } });
      case '/mon/logs': { const a = Number(BigInt(p.get('start')) / 1000000n), b = Number(BigInt(p.get('end')) / 1000000n); return ok('streams', D.logs.map(s => ({ ...s, values: s.values.filter(v => { const t = Number(BigInt(v[0]) / 1000000n); return t >= a && t <= b; }) }))); }
      case '/mon/mails': return json({ messages: D.mails });
    }
    return json({ status: 'error', error: 'No disponible' });
  };
  // Tienda: catálogo real; los pedidos se calculan en el navegador y no se guardan.
  const orders = { n: 0, total: 0 }, POD = 'navegador (demo)';
  async function store(path, opt) {
    const D = await DATA, t = performance.now();
    if (path === 'productos') return json({ pod: POD, origen: 'grabación', productos: D.productos });
    if (path === 'info') return json({ pod: POD });
    if (path === 'pedidos/resumen') return json({ pod: POD, por_pod: orders.n ? [{ pod: POD, pedidos: orders.n, monto: orders.total }] : [] });
    if (path === 'checkout') {
      await new Promise(r => setTimeout(r, 250 + Math.random() * 250));
      const r2 = v => Math.round((v + Number.EPSILON) * 100) / 100;
      const sub = r2(JSON.parse(opt.body).items.reduce((s, i) => { const x = D.productos.find(q => q.id === i.id); return s + r2(x.precio * (1 - x.descuento / 100)) * i.cantidad; }, 0));
      const total = r2(sub + r2(sub * .18)); orders.n++; orders.total = r2(orders.total + total);
      return json({ pod: POD, pedido: 'DEMO-' + String(orders.n).padStart(4, '0'), total, tiempo_ms: Math.round(performance.now() - t), guardado_en_bd: false });
    }
    return new Response('{}', { status: 404 });
  }
  addEventListener('DOMContentLoaded', () => {
    const box = document.getElementById('range'); if (!box || frozenTo) return;
    const phases = [['Normal', '20:33:20'], ['Pico', '20:35:10'], ['Caída de BD', '20:36:30'], ['Caída de API', '20:37:12'], ['Recuperación', '20:38:00']].map(([n, s]) => [n, at(s)]);
    const bar = document.createElement('div'); bar.className = 'range demo-phases'; bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Fase de la demostración grabada');
    const refresh = () => document.getElementById('refresh').click();
    const buttons = phases.map(([n, ms]) => { const b = document.createElement('button'); b.textContent = n; b.onclick = () => { base = ms; t0 = performance.now(); mark(); refresh(); }; bar.append(b); return b; });
    const pause = document.createElement('button'); pause.textContent = 'Pausar';
    pause.onclick = () => { const t = window.demoNow(); base = t; t0 = performance.now(); paused = !paused; pause.textContent = paused ? 'Continuar' : 'Pausar'; refresh(); };
    bar.append(pause); box.hidden = true; box.after(bar);
    const mark = () => { const t = window.demoNow(); let k = 0; phases.forEach(([, ms], i) => { if (t >= ms) k = i; }); buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === k))); };
    mark(); setInterval(mark, 1000);
  });
})();
