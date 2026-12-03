'use strict';

const $ = (selector) => document.querySelector(selector);
const money = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' });
const state = {
  products: [], cart: new Map(), category: 'Todo', query: '',
  pods: new Map(), durations: [], errors: 0, trafficRunning: false, checkingOut: false
};
const podColors = ['#c6f04f', '#7f9fb2', '#ffc145', '#ef5f5a', '#dfe9f6', '#ffffff'];
// Wide screens show the cart as a column; narrower ones move it into the drawer.
const wide = matchMedia('(min-width:1180px)');
let toastTimer;
let metricsFrame;

// Build API-derived content with textContent, never interpolated HTML.
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function round(value) { return Math.round((value + Number.EPSILON) * 100) / 100; }
function finalPrice(product) { return round(product.precio * (1 - product.descuento / 100)); }
function notify(message) {
  $('#toast').textContent = message;
  $('#toast').classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('visible'), 3200);
}
function queueMetrics() {
  if (metricsFrame) return;
  metricsFrame = requestAnimationFrame(() => { metricsFrame = null; renderMetrics(); });
}
async function api(path, options = {}) {
  const started = performance.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120000);
  try {
    const response = await fetch(`/api/${path}`, {
      ...options, cache: 'no-store', signal: controller.signal,
      headers: { 'Accept': 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers }
    });
    const data = await response.json();
    if (typeof data.pod === 'string' && data.pod) {
      if (!state.pods.has(data.pod)) state.pods.set(data.pod, { count: 0, color: podColors[state.pods.size % podColors.length] });
      state.pods.get(data.pod).count++;
      $('#last-pod').textContent = data.pod;
    }
    if (!response.ok) throw new Error('El servidor no pudo completar esta solicitud.');
    $('#connection-status').textContent = 'Conectado'; setHealth(true);
    return data;
  } catch (error) {
    state.errors++;
    $('#connection-status').textContent = 'Error de solicitud'; setHealth(false);
    throw new Error(error.name === 'AbortError'
      ? 'La respuesta está tardando más de lo esperado. Inténtalo nuevamente.'
      : 'No pudimos conectar con la tienda. Inténtalo nuevamente en unos momentos.');
  } finally {
    clearTimeout(timeout);
    state.durations.push(performance.now() - started);
    queueMetrics();
  }
}
function setHealth(ok) { $('.infra-panel').dataset.health = ok ? 'ok' : 'error'; }
function renderMetrics() {
  const responses = [...state.pods.values()].reduce((sum, pod) => sum + pod.count, 0);
  $('#request-total').textContent = responses;
  $('#request-errors').textContent = state.errors;
  const average = state.durations.reduce((sum, duration) => sum + duration, 0) / state.durations.length;
  $('#average-latency').textContent = state.durations.length ? `${Math.round(average)} ms` : '—';
  const bars = $('#pod-bars');
  if (!state.pods.size) return;
  bars.querySelector('.infra-empty')?.remove();
  // Update rows in place so each bar retargets instead of restarting.
  for (const [name, pod] of state.pods) {
    if (!pod.row) {
      pod.row = element('div', 'pod-bar');
      const label = element('div', 'pod-bar-label');
      pod.value = element('strong');
      label.append(element('span', '', name), pod.value);
      const track = element('div', 'bar-track');
      pod.fill = element('div', 'bar-fill');
      pod.fill.style.backgroundColor = pod.color;
      track.append(pod.fill);
      pod.row.append(label, track);
      bars.append(pod.row);
    }
    pod.value.textContent = `${pod.count} · ${Math.round(pod.count / responses * 100)} %`;
    pod.fill.style.transform = `scaleX(${pod.count / responses})`;
  }
}

function normalize(text) { return String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(); }
function icon(path) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS(svg.namespaceURI, 'path');
  shape.setAttribute('d', path); svg.append(shape);
  return svg;
}
function renderProducts() {
  const products = state.products.filter(product =>
    (state.category === 'Todo' || normalize(product.categoria) === normalize(state.category)) &&
    normalize(product.nombre + ' ' + product.categoria).includes(normalize(state.query)));
  // The biggest discount leads the grid as the lime card.
  const featured = products.reduce((best, product) => product.descuento > (best?.descuento || 0) ? product : best, null);
  if (featured) products.unshift(...products.splice(products.indexOf(featured), 1));
  $('#product-count').textContent = products.length + (products.length === 1 ? ' producto' : ' productos');
  $('#product-grid').replaceChildren();
  $('#catalog-message').hidden = products.length > 0;
  if (!products.length) $('#catalog-message').textContent = 'No encontramos productos con estos filtros. Prueba otra categoría o búsqueda.';
  for (const product of products) {
    const card = element('article', product === featured ? 'product-card featured' : 'product-card');
    const notch = element('div', 'notch');
    const open = element('button', 'notch-button');
    open.setAttribute('aria-label', 'Ver detalle de ' + product.nombre);
    open.append(icon('M7 17 17 7M8 7h9v9'));
    open.addEventListener('click', () => openProduct(product, open));
    notch.append(open);
    const image = element('button', 'product-image');
    image.tabIndex = -1;
    image.setAttribute('aria-hidden', 'true'); // same action as the notch button
    const emoji = element('span', 'product-emoji', product.icono);
    image.append(emoji);
    if (product.descuento > 0) card.append(element('span', 'discount-badge', '−' + product.descuento + ' %'));
    image.addEventListener('click', () => openProduct(product, open));
    const body = element('div', 'product-body');
    const title = element('h3');
    const titleButton = element('button', 'product-name', product.nombre);
    titleButton.addEventListener('click', () => openProduct(product, titleButton));
    title.append(titleButton);
    body.append(title);
    const prices = element('div', 'product-prices');
    prices.append(element('span', 'final-price', money.format(finalPrice(product))));
    if (product.descuento > 0) prices.append(element('del', 'original-price', money.format(product.precio)));
    const buy = element('div', 'product-buy');
    const add = element('button', 'add-button');
    const label = element('span', 'add-label', product.stock > 0 ? 'Agregar' : 'Agotado');
    add.append(label);
    add.disabled = product.stock <= 0;
    add.setAttribute('aria-label', 'Agregar ' + product.nombre + ' al carrito');
    add.addEventListener('click', () => { if (changeQuantity(product.id, 1)) confirmAdd(add, label); });
    buy.append(prices, add); body.append(buy); card.append(image, body, notch);
    $('#product-grid').append(card);
  }
}
// Feedback on the button itself: a short blur hides the text swap.
function confirmAdd(button, label) {
  clearTimeout(button.resetTimer);
  clearTimeout(button.swapTimer);
  const swap = text => {
    if (label.textContent !== text) label.classList.add('swapping');
    button.swapTimer = setTimeout(() => { label.textContent = text; label.classList.remove('swapping'); }, 120);
  };
  swap('Agregado');
  button.resetTimer = setTimeout(() => swap('Agregar'), 1400);
}
let detailProduct = null;
let detailTrigger = null;
function openProduct(product, trigger) {
  detailProduct = product; detailTrigger = trigger;
  $('#detail-category').textContent = product.categoria;
  $('#detail-name').textContent = product.nombre;
  $('#detail-image').textContent = product.icono;
  $('#detail-price').textContent = money.format(finalPrice(product));
  $('#detail-description').textContent = product.categoria + (product.descuento > 0 ? ' · ' + product.descuento + ' % de descuento por Cyber Nube' : '');
  $('#detail-stock').textContent = product.stock > 0 ? product.stock + ' unidades' : 'Agotado por ahora';
  $('#detail-quantity').value = 1;
  $('#detail-quantity').max = Math.max(1, product.stock);
  $('#detail-quantity').disabled = product.stock <= 0;
  $('#detail-add').disabled = product.stock <= 0;
  updateDetailQuantity(0);
  $('#product-detail').showModal();
}
function updateDetailQuantity(delta) {
  if (!detailProduct) return;
  const input = $('#detail-quantity');
  input.value = Math.max(1, Math.min(Math.max(1, detailProduct.stock), (Math.floor(Number(input.value)) || 1) + delta));
  $('#detail-minus').disabled = Number(input.value) <= 1;
  $('#detail-plus').disabled = Number(input.value) >= detailProduct.stock;
}
async function loadProducts() {
  $('#catalog-message').hidden = false;
  $('#catalog-message').textContent = 'Estamos preparando las ofertas…';
  $('#product-grid').setAttribute('aria-busy', 'true');
  try {
    const data = await api('productos');
    if (!Array.isArray(data.productos)) throw new Error('El catálogo no está disponible en este momento.');
    state.products = data.productos.filter(product => product && product.id != null && Number.isFinite(Number(product.precio))).map(product => ({
      ...product, nombre: String(product.nombre || 'Producto'), categoria: String(product.categoria || 'Otros'),
      precio: Math.max(0, Number(product.precio)), descuento: Math.min(100, Math.max(0, Number(product.descuento) || 0)),
      stock: Math.max(0, Math.floor(Number(product.stock) || 0)), icono: String(product.icono || '')
    }));
    renderProducts();
    $('#stat-products').textContent = state.products.length;
    $('#stat-discount').textContent = Math.max(0, ...state.products.map(product => product.descuento)) + ' %';
    $('#hero-stats').hidden = !state.products.length;
    $('#simulate-traffic').disabled = !state.products.some(product => product.stock > 0);
    $('#traffic-status').textContent = state.products.some(product => product.stock > 0) ? 'Envía hasta 10 pedidos a la vez.' : 'No hay productos disponibles para simular.';
  } catch (error) {
    $('#product-count').textContent = 'Catálogo no disponible';
    $('#catalog-message').replaceChildren(element('span', '', error.message));
    const retry = element('button', '', 'Volver a intentar');
    retry.addEventListener('click', loadProducts);
    $('#catalog-message').append(retry);
  } finally { $('#product-grid').setAttribute('aria-busy', 'false'); }
}

function changeQuantity(id, delta) {
  if (state.checkingOut) return false;
  const product = state.products.find(item => item.id === id);
  if (!product) return false;
  const previous = state.cart.get(id) || 0;
  const quantity = previous + delta;
  if (quantity > product.stock) { notify('Ya agregaste todas las unidades disponibles de este producto.'); return false; }
  if (quantity <= 0) state.cart.delete(id); else state.cart.set(id, quantity);
  renderCart();
  return true;
}
function cartTotals() {
  const subtotal = round([...state.cart].reduce((sum, [id, quantity]) => sum + finalPrice(state.products.find(product => product.id === id)) * quantity, 0));
  const tax = round(subtotal * .18);
  return { subtotal, tax, total: round(subtotal + tax) };
}
function renderCart() {
  const count = [...state.cart.values()].reduce((sum, quantity) => sum + quantity, 0);
  $('#cart-count').textContent = count;
  $('#open-cart').setAttribute('aria-label', `${wide.matches ? 'Ir al resumen' : 'Abrir carrito'}, ${count} productos`);
  const items = $('#cart-items');
  items.replaceChildren();
  if (!count) items.append(element('p', 'empty-cart', 'Tu carrito está vacío. Agrega un producto para empezar.'));
  for (const [id, quantity] of state.cart) {
    const product = state.products.find(item => item.id === id);
    const row = element('div', 'cart-item');
    const icon = element('span', 'cart-item-icon', product.icono);
    icon.setAttribute('aria-hidden', 'true');
    const details = element('div');
    details.append(element('h3', '', product.nombre), element('span', 'cart-item-price', money.format(finalPrice(product) * quantity)));
    const controls = element('div', 'quantity-controls');
    for (const [label, delta] of [['−', -1], ['+', 1]]) {
      const button = element('button', '', label);
      button.disabled = state.checkingOut || (delta > 0 && quantity >= product.stock);
      button.setAttribute('aria-label', `${delta > 0 ? 'Aumentar' : 'Disminuir'} cantidad de ${product.nombre}`);
      button.addEventListener('click', () => {
        changeQuantity(id, delta);
        // Keep keyboard focus after rerendering the quantity controls.
        const replacement = [...items.querySelectorAll('button')].find(node => node.getAttribute('aria-label') === button.getAttribute('aria-label'));
        if (replacement && !replacement.disabled) replacement.focus();
      });
      if (delta > 0) controls.append(element('span', '', quantity));
      controls.append(button);
    }
    const remove = element('button', 'remove-item', 'Eliminar');
    remove.setAttribute('aria-label', `Eliminar ${product.nombre}`);
    remove.disabled = state.checkingOut;
    remove.addEventListener('click', () => { state.cart.delete(id); renderCart(); (wide.matches ? $('#summary') : $('#close-cart')).focus(); });
    controls.append(remove);
    details.append(controls);
    row.append(icon, details);
    items.append(row);
  }
  const totals = cartTotals();
  $('#cart-subtotal').textContent = money.format(totals.subtotal);
  $('#cart-tax').textContent = money.format(totals.tax);
  $('#cart-total').textContent = money.format(totals.total);
  $('#checkout-button').disabled = !count || state.checkingOut;
}
async function checkout() {
  if (state.checkingOut || !state.cart.size) return;
  state.checkingOut = true;
  $('#checkout-error').textContent = '';
  $('#checkout-button').textContent = 'Procesando pedido…';
  renderCart();
  try {
    const result = await api('checkout', { method: 'POST', body: JSON.stringify({ items: [...state.cart].map(([id, cantidad]) => ({ id, cantidad })) }) });
    const details = $('#confirmation-details');
    details.replaceChildren();
    for (const [label, value] of [
      ['Código de pedido', result.pedido], ['Total', money.format(result.total)],
      ['Atendido por', result.pod], ['Tiempo de procesamiento', `${result.tiempo_ms} ms`],
      ['Registro en base de datos', result.guardado_en_bd ? 'Guardado' : 'No guardado']
    ]) details.append(element('dt', '', label), element('dd', '', String(value)));
    state.cart.clear();
    $('#cart-drawer').close();
    $('#confirmation').showModal();
  } catch (error) { $('#checkout-error').textContent = `${error.message} Tu carrito sigue disponible. Verifica el estado del pedido antes de volver a pagar si hubo un corte de conexión.`; }
  finally {
    state.checkingOut = false;
    $('#checkout-button').textContent = 'Pagar';
    renderCart();
  }
}

async function simulateTraffic() {
  if (state.trafficRunning) return;
  const available = state.products.filter(product => product.stock > 0);
  if (!available.length) { notify('Espera a que el catálogo tenga productos disponibles.'); return; }
  state.trafficRunning = true;
  const total = Number($('#traffic-count').value);
  let next = 0, completed = 0, succeeded = 0, failed = 0;
  const progress = $('#traffic-progress');
  progress.max = total; progress.value = 0; progress.hidden = false;
  $('#simulate-traffic').disabled = true;
  $('#traffic-count').disabled = true;
  $('#simulate-traffic').textContent = 'Enviando…';
  const update = () => {
    progress.value = completed;
    $('#traffic-status').textContent = `${completed} de ${total} completados`;
  };
  update();
  async function worker() {
    while (next < total) {
      const index = next++;
      const product = available[index % available.length];
      try {
        await api('checkout', { method: 'POST', body: JSON.stringify({ items: [{ id: product.id, cantidad: 1 }] }) });
        succeeded++;
      } catch { failed++; }
      completed++;
      update();
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(10, total) }, () => worker()));
    $('#traffic-status').textContent = `Correctos: ${succeeded} · Fallidos: ${failed}`;
  } finally {
    state.trafficRunning = false;
    $('#simulate-traffic').disabled = false;
    $('#traffic-count').disabled = false;
    $('#simulate-traffic').textContent = 'Iniciar';
  }
}
async function viewOrders() {
  const button = $('#view-orders');
  const target = $('#orders-summary');
  button.disabled = true;
  target.textContent = 'Consultando pedidos…';
  try {
    const result = await api('pedidos/resumen');
    if (!Array.isArray(result.por_pod)) throw new Error('El resumen no está disponible en este momento.');
    target.replaceChildren();
    if (!result.por_pod.length) { target.textContent = 'Todavía no hay pedidos registrados.'; return; }
    const table = element('table');
    table.append(element('caption', '', 'Pedidos por contenedor'));
    const head = element('thead');
    const heading = element('tr');
    for (const label of ['Contenedor', 'Pedidos', 'Monto']) {
      const cell = element('th', '', label); cell.scope = 'col'; heading.append(cell);
    }
    head.append(heading);
    const body = element('tbody');
    for (const entry of result.por_pod) {
      const row = element('tr');
      row.append(element('td', '', entry.pod), element('td', '', entry.pedidos), element('td', '', money.format(entry.monto)));
      body.append(row);
    }
    table.append(head, body);
    target.append(table);
  } catch (error) { target.textContent = error.message; }
  finally { button.disabled = false; }
}

$('#search-form').addEventListener('submit', event => { event.preventDefault(); $('#productos').scrollIntoView(); });
$('#search-input').addEventListener('input', event => { state.query = event.target.value; renderProducts(); });
const tabs = $('#categories');
// Colour crossfade between tabs: a clipped "active" copy slides over the list.
function moveTab(animate) {
  const active = tabs.querySelector('[aria-pressed="true"]');
  const overlay = $('.tabs-active');
  const right = tabs.offsetWidth - active.offsetLeft - active.offsetWidth;
  overlay.style.transitionDuration = animate ? '' : '0ms';
  overlay.style.clipPath = `inset(0 ${right}px 0 ${active.offsetLeft}px round 99px)`;
}
tabs.addEventListener('click', event => {
  const button = event.target.closest('button[data-category]');
  if (!button) return;
  state.category = button.dataset.category;
  for (const category of tabs.querySelectorAll('button')) category.setAttribute('aria-pressed', String(category === button));
  moveTab(event.detail > 0); // no motion when triggered from the keyboard
  renderProducts();
});
moveTab(false);
document.fonts?.ready.then(() => moveTab(false));
addEventListener('load', () => moveTab(false));
addEventListener('resize', () => moveTab(false));
$('#open-cart').addEventListener('click', () => { $('#toast').classList.remove('visible'); renderCart(); if (wide.matches) $('#summary').focus(); else $('#cart-drawer').showModal(); });
$('#close-cart').addEventListener('click', () => $('#cart-drawer').close());
$('#checkout-button').addEventListener('click', checkout);
for (const selector of ['#close-confirmation', '#continue-shopping']) $(selector).addEventListener('click', () => { $('#confirmation').close(); $('#open-cart').focus(); });
function setPanel(open) {
  $('#infra-toggle').setAttribute('aria-expanded', String(open));
  $('#infra-body').inert = !open;
}
$('#infra-toggle').addEventListener('click', () => setPanel($('#infra-toggle').getAttribute('aria-expanded') !== 'true'));
addEventListener('keydown', event => {
  if (event.key === 'Escape' && !document.querySelector('dialog[open]') && !$('#infra-body').inert) { setPanel(false); $('#infra-toggle').focus(); }
});
// Clicking the backdrop closes any dialog.
for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('click', event => {
  const box = dialog.getBoundingClientRect();
  if (event.target === dialog && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)) dialog.close();
});
$('#simulate-traffic').addEventListener('click', simulateTraffic);
$('#view-orders').addEventListener('click', viewOrders);
function placeCart() {
  if (wide.matches) $('#cart-drawer').close();
  (wide.matches ? $('#summary') : $('#cart-drawer')).append($('#cart-content'));
  renderCart();
}
wide.addEventListener('change', placeCart);
placeCart();
loadProducts();
// An initial info request exposes the serving pod even if the catalog is unavailable.
api('info').catch(() => {});

$('#close-detail').addEventListener('click', () => $('#product-detail').close());
$('#product-detail').addEventListener('close', () => { if (detailTrigger?.isConnected) detailTrigger.focus({ preventScroll: true }); });
$('#detail-minus').addEventListener('click', () => updateDetailQuantity(-1));
$('#detail-plus').addEventListener('click', () => updateDetailQuantity(1));
$('#detail-quantity').addEventListener('change', () => updateDetailQuantity(0));
$('#detail-add').addEventListener('click', () => { if (detailProduct) { updateDetailQuantity(0); if (changeQuantity(detailProduct.id, Number($('#detail-quantity').value))) { $('#product-detail').close(); notify(`${detailProduct.nombre} se agregó al carrito.`); } } });
