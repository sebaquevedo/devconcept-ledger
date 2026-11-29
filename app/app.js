/* devconcept-ledger — render de la ficha desde app/data.json.
   Solo lectura: ninguna función escribe en el registro. Las acciones copian pedidos. */

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const FILE_BASE = '../../'; // el registro vive fuera de este repo; se sirve desde el padre

const state = { data: null, period: null, year: false, filter: 'todas', view: 'crono', bridge: null, queued: 0 };

const BRIDGE = new URLSearchParams(location.search).get('bridge') || 'http://127.0.0.1:8760';

const $ = (id) => document.getElementById(id);
const node = (tag, attrs = {}, children = []) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of [].concat(children)) if (c) el.append(c);
  return el;
};

const brand = (marcas) => (marcas || '').split(',')[0].split('(')[0].trim();
const clp = (n) => (n === null || n === undefined ? 's/d' : '$ ' + n.toLocaleString('es-CL'));
const dayMonth = (iso) => (iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) : '');
const isoToShort = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : 's/d');
const monthKey = (iso) => (iso ? iso.slice(0, 7) : null);
const monthLabel = (key) => {
  const [y, m] = key.split('-');
  return `${MONTHS[Number(m) - 1]} ${y}`;
};
const isVigente = (b) => b.estado.tributario !== 'anulada';
const isAnulada = (b) => b.estado.tributario === 'anulada' || b.estado.comercial === 'anulada';

/* ---------- períodos ---------- */
function periods() {
  const keys = new Set();
  for (const b of state.data.boletas) if (b.fecha) keys.add(monthKey(b.fecha));
  return [...keys].sort();
}

function boletasOf(period) {
  if (state.year) return state.data.boletas;
  return state.data.boletas.filter((b) => monthKey(b.fecha) === period);
}

function summaryOf(list) {
  const vigentes = list.filter(isVigente);
  const facturado = vigentes.reduce((s, b) => s + (b.bruto || 0), 0);
  const cobrado = list.filter((b) => (b.estado.comercial || '').startsWith('pagada')).reduce((s, b) => s + (b.liquido || 0), 0);
  const porCobrar = list.filter((b) => (b.estado.comercial || '').includes('enviada')).reduce((s, b) => s + (b.liquido || 0), 0);
  const sinVerificar = vigentes.filter((b) => !b.estado.tributario);
  return { facturado, cobrado, porCobrar, sinVerificar, vigentes: vigentes.length };
}

/* ---------- acciones: qué puede hacer la app ---------- */
function promptsFor(boleta) {
  const out = [];
  const nombre = state.data.cliente.nombre;
  const folio = String(Number(boleta.folio));
  if (!boleta.estado.tributario && isVigente(boleta)) {
    out.push({
      kind: 'verificar-sii',
      folio,
      humanStep: 'clave-si-no-hay-sesion',
      title: `Verificar la N°${folio} en el SII`,
      meta: `período ${boleta.fecha.slice(5, 7)}/${boleta.fecha.slice(0, 4)} · requiere la Clave, la escribís vos`,
      text: `Verificá en el SII el estado de la boleta N°${folio} (${boleta.fecha}, bruto ${clp(boleta.bruto)}, líquido ${clp(boleta.liquido)}) del emisor en curso, período ${boleta.fecha.slice(5, 7)}/${boleta.fecha.slice(0, 4)}, con el skill sii-boleta-estado: abrí ego-browser en www.sii.cl → Servicios online → Boletas de honorarios electrónicas → Emisor → Consultar boletas emitidas, generá el informe mensual, con handoff humano para la Clave. Consolidá el veredicto en registro/boletas.md y la evidencia en registro/evidencia/.`,
    });
  }
  if ((boleta.estado.comercial || '').includes('enviada')) {
    out.push({
      kind: 'enviar-correo',
      folio,
      humanStep: null,
      title: `Reclamar el pago de la N°${folio}`,
      meta: `líquido ${clp(boleta.liquido)} · ${boleta.correoEnviado ? 'enviada ' + boleta.correoEnviado.fecha.slice(0, 10) : 'sin correo registrado'}`,
      text: `Verificá si ${nombre} pagó la boleta N°${folio} (${boleta.fecha}, líquido ${clp(boleta.liquido)}${boleta.correoEnviado ? ', enviada el ' + boleta.correoEnviado.fecha + (boleta.correoEnviado.messageId ? ', Message ID ' + boleta.correoEnviado.messageId : '') : ''}). Si no hay pago, prepará el correo de recordatorio con _plantillas/correo/ y avisame antes de enviarlo. Al concretarse, consolidá el pago en registro/boletas.md y el envío en registro/correos.md.`,
    });
  }
  return out;
}

function pendingPrompts() {
  const out = [];
  for (const b of state.data.boletas) out.push(...promptsFor(b));
  const proximo = state.data.cobros.find((c) => (c.estado || '').includes('pendiente'));
  if (proximo) {
    out.push({
      kind: 'emitir-boleta',
      humanStep: 'clave-si-no-hay-sesion',
      title: `Cobrar ${proximo.proximaVentana || proximo.ventana}`,
      meta: `ventana ${proximo.proximaVentana || proximo.ventana} · el folio lo asigna el SII`,
      text: `Prepará el cobro del período ${proximo.proximaVentana || proximo.ventana} de ${state.data.cliente.nombre} por ${proximo.servicio}. Emití en el SII con ego-browser y la Clave a cargo de la persona, avisame el folio que asigna el SII y consolidá en registro/boletas.md, registro/cobros-programados.md y registro/correos.md.`,
    });
  }
  return out;
}

/* El chip del cliente cuenta pendientes de acción (emisión y verificación); el cobro
   de una boleta enviada es "por cobrar" y vive en su propia tarjeta. */
function pendingCount() {
  return pendingPrompts().filter((p) => p.kind !== 'enviar-correo').length;
}

/* ---------- copiar ---------- */
async function copyText(text, btn, doneLabel = 'Copiado') {
  try {
    await navigator.clipboard.writeText(text);
    if (btn) {
      const prev = btn.dataset.label || btn.textContent;
      btn.dataset.label = prev;
      btn.textContent = doneLabel;
      btn.classList.add('is-done');
      setTimeout(() => { btn.textContent = prev; btn.classList.remove('is-done'); }, 1800);
    }
  } catch {
    if (btn) btn.textContent = 'No se pudo copiar';
  }
}

function consolidateFor(p) {
  if (p.kind === 'verificar-sii') return ['registro/boletas.md', 'registro/evidencia/'];
  if (p.kind === 'emitir-boleta') return ['registro/boletas.md', 'registro/cobros-programados.md', 'registro/correos.md'];
  if (p.kind === 'actualizar-datos') return [state.data.fuente.cliente + '/cliente.md', 'registro/cobros-programados.md'];
  return ['registro/correos.md'];
}

function flash(btn, text) {
  if (!btn) return;
  const prev = btn.dataset.label || btn.textContent;
  btn.dataset.label = prev;
  btn.textContent = text;
  btn.classList.add('is-done');
  setTimeout(() => { btn.textContent = prev; btn.classList.remove('is-done'); }, 1900);
}

async function dispatch(p, btn) {
  const task = {
    kind: p.kind,
    summary: p.title,
    prompt: p.text,
    targets: p.targets || {},
    consolidate: consolidateFor(p),
    humanStep: p.humanStep || null,
  };
  try {
    const res = await fetch(BRIDGE + '/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(task),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.ok) throw new Error(body.error || ('HTTP ' + res.status));
    state.bridge = true;
    state.queued += 1;
    renderQueueChip();
    flash(btn, 'Encolado');
    return true;
  } catch {
    state.bridge = false;
    renderQueueChip();
    await copyText(p.text, btn, 'Copiado (sin puente)');
    return false;
  }
}

async function refreshQueue() {
  try {
    const res = await fetch(BRIDGE + '/health', { cache: 'no-store' });
    if (!res.ok) throw new Error();
    const body = await res.json();
    state.bridge = true;
    state.queued = body.pending || 0;
  } catch {
    state.bridge = false;
  }
  renderQueueChip();
}

function renderQueueChip() {
  const chip = $('queueChip');
  if (!chip) return;
  if (!state.bridge) {
    chip.hidden = true;
    const off = $('bridgeNote');
    if (off) off.textContent = 'Sin puente (python tools/bridge.py): los botones copian el pedido al portapapeles.';
    return;
  }
  chip.hidden = false;
  chip.textContent = state.queued ? `en cola ${state.queued}` : 'agente listo';
  const note = $('bridgeNote');
  if (note) note.textContent = 'Puente activo: los pedidos se encolan en el repo y el agente los ejecuta con tools/run_queue.py.';
}

const DESKTOP = () => window.matchMedia('(min-width: 1080px)').matches;

/* ---------- índice de clientes (escritorio) ---------- */
function renderIndex() {
  const c = state.data.cliente;
  const list = $('indexList');
  if (!list) return;
  const initials = c.nombre.split(' ').filter((w) => w.length > 2).slice(0, 2).map((w) => w[0]).join('');
  const pend = pendingCount();
  const porCobrar = summaryOf(boletasOf(state.period)).porCobrar;

  const row = node('li', {}, [
    node('a', { href: '#', 'aria-current': 'true', 'data-initials': c.nombre.split(' ').filter((w) => w.length > 2).slice(0, 2).map((w) => w[0]).join(''), 'data-search': `${c.nombre} ${c.rut || ''} ${brand(c.marcas) || ''}`.toLowerCase() }, [
      node('span', { class: 'name', text: c.nombre }),
      node('span', { class: 'count-chip', hidden: pend ? null : true, text: String(pend) }),
      node('span', { class: 'meta', html: `<span>${brand(c.marcas) || ''}</span><span><b>${clp(porCobrar || 0)}</b> por cobrar</span>` }),
    ]),
  ]);
  row.querySelector('a').prepend(node('span', { class: 'index__avatar', 'aria-hidden': 'true', text: initials }));
  list.replaceChildren(row);
  row.querySelector('a').addEventListener('click', (e) => e.preventDefault());

  const count = $('indexCount');
  if (count) count.textContent = `1 de 1`;

  const search = $('indexSearch');
  if (search && !search.dataset.wired) {
    search.dataset.wired = '1';
    search.addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase();
      let shown = 0;
      list.querySelectorAll('li').forEach((li) => {
        const hay = (li.querySelector('a').dataset.search || '') + ' ' + li.textContent.toLowerCase();
        const hit = !q || hay.includes(q);
        li.hidden = !hit;
        if (hit) shown++;
      });
      if (count) count.textContent = shown ? `${shown} de 1` : '0 de 1';
    });
  }
}

const copyIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg>';

/* ---------- render: cabecera e identidad ---------- */
function renderClient() {
  const c = state.data.cliente;
  const principal = c.contactos.find((x) => x.email) || c.contactos[0] || {};
  const initials = c.nombre.split(' ').filter((w) => w.length > 2).slice(0, 2).map((w) => w[0]).join('');
  $('clientInitials').textContent = initials;
  $('clientName').textContent = c.nombre;
  $('clientMeta').textContent = [brand(c.marcas) || null, c.rut].filter(Boolean).join(' · ');
  $('pageTitle').textContent = `Ficha de ${c.nombre}`;
  $('clientTitle').textContent = c.nombre;
  $('clientAlias').textContent = [
    brand(c.marcas) || null,
    c.rut ? 'RUT ' + c.rut : null,
    c.rubro ? c.rubro : null,
  ].filter(Boolean).join(' · ');

  const box = $('clientContact');
  box.replaceChildren();
  const editable = DESKTOP();
  const fieldBtn = (field, html, label) => {
    const b = node('button', { class: 'cf', type: 'button', 'data-field': field, 'aria-label': label, html });
    b.addEventListener('click', () => openEdit(field));
    return b;
  };
  if (principal.nombre) {
    box.append(editable
      ? fieldBtn('nombre', `<b>${escapeHtml(principal.nombre)}</b>`, 'Editar el nombre del contacto')
      : node('span', { html: `<b>${escapeHtml(principal.nombre)}</b>` }));
  }
  if (principal.email) box.append(node('a', { href: 'mailto:' + principal.email, text: principal.email }));
  if (principal.telefono) {
    const digits = principal.telefono.replace(/\D/g, '');
    const wa = node('a', {
      class: 'wa',
      href: 'https://wa.me/' + digits,
      target: '_blank',
      rel: 'noopener',
      'aria-label': `Abrir WhatsApp con ${principal.nombre || 'el contacto'} al ${principal.telefono}`,
      html: '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38c1.45.79 3.08 1.21 4.79 1.21 5.46 0 9.91-4.45 9.91-9.91S17.5 2 12.04 2zm4.52 12.15c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.12-.16.25-.64.81-.79.97-.14.16-.29.18-.54.06-.25-.12-1.05-.39-1.99-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.01-.38.11-.5.11-.11.25-.29.37-.43.12-.14.16-.25.25-.41.08-.16.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.4-.42-.56-.43h-.47c-.16 0-.43.06-.65.31-.23.25-.86.84-.86 2.05 0 1.21.88 2.37 1 2.53 1.73 2.64 4.19 3.7.59.25 1.04.4 1.4.51.59.19 1.13.16 1.55.1.47-.07 1.47-.6 1.68-1.18.21-.58.21-1.08.14-1.18-.06-.11-.22-.17-.47-.29z"/></svg>',
    });
    wa.append(node('span', { text: principal.telefono }));
    box.append(wa);
  }
  if (c.domicilio) box.append(node('span', { text: c.comuna ? `${c.domicilio} · ${c.comuna}` : c.domicilio }));
  if (editable) {
    box.append(fieldBtn('rubro', c.rubro ? escapeHtml(c.rubro) : 'rubro s/d', 'Editar el rubro del cliente'));
  }
  if (c.rubroNota && !editable) box.append(node('span', { text: 'rubro s/d (por confirmar)' }));

  $('footline').textContent = `Última actualización del índice: ${new Date(state.data.generadoEl).toLocaleString('es-CL')}. La emisión y el cobro los ejecuta el agente; el folio lo asigna el SII.`;
}

/* ---------- render: resumen ---------- */
function renderSummary() {
  const list = boletasOf(state.period);
  const s = summaryOf(list);
  const cards = [
    { kind: 'done', label: 'Facturado', value: clp(s.facturado), foot: `bruto · ${s.vigentes} vigente${s.vigentes === 1 ? '' : 's'}` },
    { kind: 'done', label: 'Cobrado', value: clp(s.cobrado || 0), foot: 'líquido de boletas pagadas' },
    { kind: 'todo', label: 'Por cobrar', value: clp(s.porCobrar || 0), foot: 'boletas enviadas sin pago' },
    { kind: 'todo', label: 'Pendientes hoy', value: String(pendingCount()), foot: 'acciones que esperan al agente' },
  ];

  const strip = $('summaryStrip');
  strip.replaceChildren(...cards.map((c) =>
    node('span', { class: `kv kv--${c.kind}`, html: `<i aria-hidden="true"></i>${c.label} <b>${c.value}</b>` })));

  const porCobrarPrompts = pendingPrompts().filter((p) => p.kind === 'enviar-correo');
  const pendientes = pendingPrompts().filter((p) => p.kind !== 'enviar-correo');

  const box = $('summaryCards');
  box.replaceChildren(...cards.map((c) => {
    const el = node('div', { class: `card card--${c.kind}` }, [
      node('p', { class: 'card__label', html: `${c.label} <span class="pill pill--${c.kind}">${c.kind === 'done' ? 'hecho' : 'falta'}</span>` }),
      node('p', { class: 'card__value', text: c.value }),
      node('p', { class: 'card__foot', text: c.foot }),
    ]);

    if (c.label === 'Por cobrar' && porCobrarPrompts.length) {
      const p = porCobrarPrompts[0];
      el.append(node('p', { class: 'card__rec', text: `Recomendado: reclamar el pago de la N°${p.folio}.` }));
      const btn = node('button', { class: 'copy', type: 'button', html: copyIcon + ' Copiar pedido' });
      btn.addEventListener('click', () => openPrompt(p));
      el.append(node('div', { class: 'card__actions' }, [btn]));
    }

    if (c.label === 'Pendientes hoy' && pendientes.length) {
      const list = node('ul', { class: 'card__list' });
      for (const p of pendientes) {
        const btn = node('button', { class: 'copy', type: 'button', 'aria-label': `Copiar pedido: ${p.title}`, html: copyIcon });
        btn.addEventListener('click', () => openPrompt(p));
        list.append(node('li', {}, [node('span', { text: p.title }), btn]));
      }
      el.append(list);
    }
    return el;
  }));

  const n = pendingCount();
  $('pendingChip').textContent = `${n} pend.`;
  $('pendingChip').hidden = n === 0;
}

/* ---------- render: boletas ---------- */
function renderBoletasTable(list) {
  const holder = $('boletas');
  const table = node('table', { class: 'boletas-table' });
  table.append(node('caption', { text: 'Boletas del período con estado comercial, tributario, correo, archivos y acción' }));
  const thead = node('thead');
  thead.append(node('tr', {}, [
    'Folio', 'Fecha', 'Servicio', 'Bruto', 'Líquido', 'Comercial', 'Tributario', 'Correo', 'Archivo', 'Acción',
  ].map((h, i) => {
    const name = ['folio', 'fecha', 'svc', 'bruto', 'liquido', 'comercial', 'tributario', 'correo', 'archivo', 'accion'][i];
    const cls = ['col-' + name].concat([3, 4].includes(i) ? ['num'] : []).join(' ');
    return node('th', { scope: 'col', class: cls, 'data-col': name }, [node('span', { text: h })]);
  })));
  const tbody = node('tbody');

  for (const b of list) {
    const anulada = isAnulada(b);
    if (state.filter === 'vigente' && anulada) continue;
    if (state.filter === 'anulada' && !anulada) continue;

    const tributario = b.estado.tributario
      ? node('span', {
          class: 'pill ' + (b.estado.tributario === 'anulada' ? 'pill--bad' : 'pill--ok'),
          text: b.estado.tributario + (b.estado.tributarioVerificadoEl ? ` (${dayMonth(b.estado.tributarioVerificadoEl)})` : ''),
        })
      : node('span', { class: 'pill pill--warn', text: 'sin verificar' });

    const archivo = node('div', { class: 'files' });
    if (b.archivo) archivo.append(node('a', { href: FILE_BASE + b.archivo, target: '_blank', rel: 'noopener', text: 'PDF', title: b.archivo }));
    else archivo.append(node('span', { class: 'is-off', text: b.notaArchivo || 'no archivada' }));

    const accion = node('div');
    for (const p of promptsFor(b)) {
      const label = p.kind === 'verificar-sii' ? 'Verificar' : p.kind === 'enviar-correo' ? 'Pedir pago' : 'Emitir';
      const btn = node('button', { class: 'copy', type: 'button', 'aria-label': p.title, title: p.title, html: copyIcon + ' ' + label });
      btn.addEventListener('click', () => openPrompt(p));
      accion.append(btn);
    }
    if (!accion.childElementCount) accion.append(node('span', { class: 'no-action', text: anulada ? 'sin acción' : '—' }));

    tbody.append(node('tr', { class: anulada ? 'is-anulada' : 'is-vigente', 'data-status': anulada ? 'anulada' : 'vigente' }, [
      node('td', { class: 'folio', text: b.folio }),
      node('td', { class: 'num', text: isoToShort(b.fecha) }),
      node('td', { class: 'svc', html: `${escapeHtml(b.servicio)}${b.cliente ? `<small>${escapeHtml(b.cliente)}</small>` : ''}` }),
      node('td', { class: 'num', text: clp(b.bruto) }),
      node('td', { class: 'num col-liquido', text: clp(b.liquido) }),
      node('td', {}, [node('span', { class: 'pill pill--neutral', text: b.estado.comercial || 's/d' })]),
      node('td', {}, [tributario]),
      node('td', { class: 'col-correo' }, [b.correoEnviado
        ? node('span', { class: 'pill pill--ok', text: 'enviado' })
        : node('span', { class: 'pill pill--info', text: 'recibido SII' })]),
      node('td', { class: 'col-archivo' }, [archivo]),
      node('td', { class: 'accion' }, [accion]),
    ]));
  }

  table.append(thead, tbody);
  const wrap = node('div', {
    class: 'table-wrap', tabindex: '0', role: 'region',
    'aria-label': 'Tabla de boletas, desplazable horizontalmente',
  }, [table]);
  holder.replaceChildren(wrap);
  $('boletasEmpty').hidden = Boolean(tbody.firstChild);
  holder.hidden = false;
}

function renderBoletas() {
  const holder = $('boletas');
  const list = boletasOf(state.period);
  if (DESKTOP()) { renderBoletasTable(list); return; }
  holder.replaceChildren();
  holder.hidden = false;
  let shown = 0;

  for (const b of list) {
    const anulada = isAnulada(b);
    if (state.filter === 'vigente' && anulada) continue;
    if (state.filter === 'anulada' && !anulada) continue;
    shown++;

    const states = node('div', { class: 'states' });
    if (b.estado.comercial) states.append(node('span', { class: 'pill pill--neutral', text: b.estado.comercial }));
    if (b.estado.tributario) {
      states.append(node('span', {
        class: 'pill ' + (b.estado.tributario === 'anulada' ? 'pill--bad' : 'pill--ok'),
        text: b.estado.tributario + (b.estado.tributarioVerificadoEl ? ` (SII ${dayMonth(b.estado.tributarioVerificadoEl)})` : ''),
      }));
    } else {
      states.append(node('span', { class: 'pill pill--warn', text: 'sin verificar en el SII' }));
    }
    if (b.correoEnviado) states.append(node('span', { class: 'pill pill--ok', text: 'correo ' + b.correoEnviado.fecha.slice(0, 10) }));
    else if (b.correoRecibidoSii) states.append(node('span', { class: 'pill pill--info', text: 'recibido del SII' }));

    const files = node('div', { class: 'files' });
    if (b.archivo) {
      files.append(node('a', { href: FILE_BASE + b.archivo, target: '_blank', rel: 'noopener', text: 'PDF', title: b.archivo }));
    } else {
      files.append(node('span', { class: 'is-off', text: b.notaArchivo || 'no archivada', title: 'El registro no declara archivo para esta boleta' }));
    }

    const actions = node('div');
    for (const p of promptsFor(b)) {
      const btn = node('button', { class: 'copy', type: 'button', html: copyIcon + ' ' + p.title });
      btn.addEventListener('click', () => dispatch(p, btn));
      actions.append(btn);
    }
    if (!actions.childElementCount && anulada) {
      actions.append(node('p', { class: 'no-action', text: 'sin acción: hueco legítimo' }));
    }

    holder.append(node('article', {
      class: `boleta boleta--${anulada ? 'anulada' : 'vigente'}`,
      'data-status': anulada ? 'anulada' : 'vigente',
    }, [
      node('div', { class: 'boleta__head' }, [
        node('span', { class: 'boleta__folio', text: b.folio }),
        node('span', { class: 'boleta__fecha', text: b.fecha || 's/d' }),
      ]),
      node('p', { class: 'boleta__name', text: b.servicio }),
      node('p', { class: 'boleta__meta', text: `${b.cliente} · retención ${clp(b.retencion)}` }),
      node('dl', { class: 'amounts' }, [
        node('div', {}, [node('dt', { text: 'Bruto' }), node('dd', { class: b.bruto === null ? 'is-missing' : '', text: clp(b.bruto) })]),
        node('div', {}, [node('dt', { text: 'Líquido' }), node('dd', { class: b.liquido === null ? 'is-missing' : '', text: clp(b.liquido) })]),
      ]),
      states,
      files,
      actions,
    ]));
  }

  $('boletasEmpty').hidden = shown > 0;
}

/* ---------- render: historial ---------- */
function renderTimeline() {
  const items = [];
  for (const c of state.data.correos) {
    const m = c.fecha.match(/(\d{4}-\d{2}-\d{2})/);
    const esSii = (c.estado || '').includes('recibido');
    items.push({
      date: m ? m[1] : null,
      month: m ? m[1].slice(0, 7) : null,
      kind: esSii ? 'doc' : 'money',
      title: c.asunto,
      pill: esSii
        ? { cls: 'pill--info', text: 'recibido SII' }
        : (c.estado.includes('borrador')
            ? { cls: 'pill--warn', text: c.estado }
            : { cls: 'pill--ok', text: c.estado }),
      meta: [c.fecha.slice(11), c.messageId, c.archivo && c.archivo.includes('.eml') ? '.eml archivado' : null].filter(Boolean).join(' · '),
    });
  }
  for (const b of state.data.boletas) {
    if (!b.fecha) continue;
    items.push({
      date: b.fecha,
      month: monthKey(b.fecha),
      kind: 'doc',
      title: `Boleta N°${Number(b.folio)} emitida — ${clp(b.bruto)}`,
      pill: isAnulada(b) ? { cls: 'pill--bad', text: 'anulada' } : { cls: 'pill--ok', text: 'vigente' },
      meta: [b.estado.comercial, b.archivo ? 'archivo en el registro' : (b.notaArchivo || 'sin archivo')].filter(Boolean).join(' · '),
    });
  }
  items.sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  const visibles = state.year ? items : items.filter((it) => !it.month || it.month === state.period);
  const ol = $('timeline');
  ol.replaceChildren(...visibles.map((it) =>
    node('li', { class: `event event--${it.kind}`, 'data-month': it.month || null }, [
      node('time', { datetime: it.date || '', text: dayMonth(it.date) }),
      node('span', { class: 'event__dot', 'aria-hidden': 'true' }),
      node('div', {}, [
        node('p', { class: 'event__title', html: `${escapeHtml(it.title)} <span class="pill ${it.pill.cls}">${escapeHtml(it.pill.text)}</span>` }),
        node('p', { class: 'event__meta', text: it.meta }),
      ]),
    ])));
}

function renderCobros() {
  const holder = $('cobros');
  holder.replaceChildren(...state.data.cobros.map((c) =>
    node('div', { class: 'cobro' }, [
      node('p', { class: 'cobro__name', text: c.servicio }),
      node('p', { class: 'cobro__meta', text: [c.periodicidad, c.ultimaEmision, c.cliente].filter(Boolean).join(' · ') }),
      node('div', { class: 'cobro__row' }, [node('span', { text: 'Cuándo cobrar' }), node('b', { text: c.proximaVentana || c.ventana || 's/d' })]),
      node('div', { class: 'cobro__row' }, [node('span', { text: 'Estado' }), node('b', { text: c.estado || 's/d' })]),
    ])));
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
}

/* ---------- período ---------- */
function renderPeriod() {
  const keys = periods();
  const idx = keys.indexOf(state.period);
  $('periodLabel').textContent = state.year ? 'Año ' + keys[keys.length - 1].slice(0, 4) : monthLabel(state.period);
  $('prevMonth').disabled = state.year || idx <= 0;
  $('nextMonth').disabled = state.year || idx >= keys.length - 1;
  $('yearToggle').setAttribute('aria-pressed', String(state.year));
  $('yearToggle').textContent = 'Año ' + keys[keys.length - 1].slice(0, 4);
  const count = boletasOf(state.period).length;
  $('periodStatus').textContent = `Mostrando ${state.year ? 'el año' : monthLabel(state.period)} · ${count} boleta${count === 1 ? '' : 's'}`;
}

/* ---------- vista previa del pedido ---------- */
let pendingAction = null;

function openPrompt(p) {
  pendingAction = p;
  $('promptTitle').textContent = p.title || 'Pedido para el agente';
  $('promptBody').textContent = p.text;
  $('promptSheet').hidden = false;
  $('promptBody').focus();
}

function closePrompt() {
  $('promptSheet').hidden = true;
  if (lastPromptTrigger) lastPromptTrigger.focus();
}
let lastPromptTrigger = null;

/* ---------- actualización de datos ---------- */
const editState = { base: null, ret: 'cliente' };

function editFields() {
  return {
    nombre: $('fNombre'), email: $('fEmail'), fono: $('fFono'), rubro: $('fRubro'), nota: $('fNota'),
  };
}

function editPrompt() {
  const f = editFields();
  const v = (k) => (f[k] && f[k].value ? f[k].value.trim() : '');
  const c = state.data.cliente;
  const slug = state.data.fuente.cliente;
  const lines = [`Actualizá los datos de ${c.nombre} en ${slug}/cliente.md.`, ''];
  if (v('nombre')) lines.push(`Contacto principal: ${v('nombre')}`);
  if (v('email')) lines.push(`Email: ${v('email')}`);
  if (v('fono')) lines.push(`Teléfono / WhatsApp: ${v('fono')}`);
  if (v('rubro')) lines.push(`Rubro: ${v('rubro')}`);
  if (v('nota')) lines.push(`Otro cambio: ${v('nota')}`);
  lines.push('');
  lines.push('Respetá la estructura del archivo: filas de la tabla en su sección y nada de reescrituras.');
  lines.push('Si falta un valor, preguntame antes de escribirlo: no completes por estimación.');
  lines.push('Cuando termines, avisame qué campos quedaron actualizados y consolidá lo que corresponda en registro/cobros-programados.md.');
  return lines.join(String.fromCharCode(10));
}

function editDirty() {
  const f = editFields();
  return Object.entries(f).some(([k, el]) => el && editState.base && el.value.trim() !== (editState.base[k] || '').trim());
}

function editRefresh() {
  const preview = $('editPreview');
  if (preview) preview.textContent = editPrompt();
  const dirty = editDirty();
  ['editSend', 'editCopy'].forEach((id) => { const b = $(id); if (b) b.disabled = !dirty; });

  const f = editFields();
  const changed = Object.keys(f).filter((k) => f[k] && editState.base && f[k].value.trim() !== (editState.base[k] || '').trim()).length;
  const bar = $('editBtn');
  if (bar) {
    bar.textContent = changed ? `Actualizar datos (${changed})` : 'Actualizar datos';
    bar.dataset.changes = String(changed);
  }
}

function openEdit(field) {
  const c = state.data.cliente;
  const p = c.contactos.find((x) => x.email) || c.contactos[0] || {};
  const f = editFields();
  if (!f.nombre) return;
  f.nombre.value = p.nombre || '';
  f.email.value = p.email || '';
  f.fono.value = p.telefono || '';
  f.rubro.value = c.rubro || '';
  f.nota.value = '';
  editState.base = { nombre: f.nombre.value, email: f.email.value, fono: f.fono.value, rubro: f.rubro.value, nota: '' };
  editRefresh();
  const sheet = $('editSheet');
  sheet.hidden = false;
  $('editBtn').setAttribute('aria-expanded', 'true');
  const target = f[field] || f.nombre;
  if (target) { target.focus(); target.select && target.select(); }
}

function closeEdit() {
  $('editSheet').hidden = true;
  $('editBtn').setAttribute('aria-expanded', 'false');
  $('editBtn').focus();
}

/* ---------- hojas ---------- */
function sheet(id, openId) {
  const el = $(id);
  const opener = $(openId);
  const hide = () => { el.hidden = true; opener.setAttribute('aria-expanded', 'false'); opener.focus(); };
  opener.addEventListener('click', () => {
    el.hidden = false;
    opener.setAttribute('aria-expanded', 'true');
    const focusable = el.querySelector('input, a, button');
    if (focusable) focusable.focus();
  });
  el.addEventListener('click', (e) => { if (e.target === el) hide(); });
  el.querySelectorAll('[aria-label^="Cerrar"]').forEach((b) => b.addEventListener('click', hide));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !el.hidden) hide(); });
}

function renderClientSheet() {
  const list = $('clientList');
  const c = state.data.cliente;
  const item = node('li', {}, [
    node('a', {
      href: '#', 'aria-current': 'true',
      'data-search': `${c.nombre} ${c.rut || ''} ${c.marcas || ''}`.toLowerCase(),
    }, [
      node('span', { class: 'avatar', 'aria-hidden': 'true', text: c.nombre.split(' ').slice(0, 2).map((w) => w[0]).join('') }),
      node('span', { html: `<b>${escapeHtml(c.nombre)}</b><br><span class="clientbar__meta" style="color:var(--ink-muted)">${escapeHtml([c.marcas, c.rut].filter(Boolean).join(' · '))}</span>` }),
    ]),
  ]);
  list.replaceChildren(item);
  item.querySelector('a').addEventListener('click', (e) => e.preventDefault());

  $('clientSearch').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    let shown = 0;
    list.querySelectorAll('li').forEach((li) => {
      const hit = !q || li.textContent.toLowerCase().includes(q) || (li.querySelector('a').dataset.search || '').includes(q);
      li.hidden = !hit;
      if (hit) shown++;
    });
    $('clientEmpty').hidden = shown > 0;
  });
}

function renderPendingSheet() {
  const list = $('pendList');
  const items = pendingPrompts();
  list.replaceChildren(...items.map((p) =>
    node('li', {}, [
      node('button', {
        class: 'btn', type: 'button',
        html: `<span style="text-align:left"><b>${escapeHtml(p.title)}</b><br><span style="font-weight:400;font-size:11px;color:var(--ink-muted)">${escapeHtml(p.meta)}</span></span>`,
      }),
    ])));
  [...list.querySelectorAll('button')].forEach((btn, i) => {
    btn.addEventListener('click', () => openPrompt(items[i]));
  });
}

/* ---------- arranque ---------- */
function renderAll() {
  renderIndex();
  renderPeriod();
  renderSummary();
  renderBoletas();
  renderTimeline();
  renderCobros();
}

async function boot() {
  const res = await fetch('data.json', { cache: 'no-store' });
  if (!res.ok) throw new Error('No pude leer data.json (' + res.status + '). Serví el repo padre y abrí /devconcept-ledger/app/.');
  state.data = await res.json();
  state.period = periods().slice(-1)[0];

  renderClient();
  renderAll();
  renderClientSheet();
  renderPendingSheet();
  $('indexToggle').addEventListener('click', () => {
    const shell = document.querySelector('.shell');
    const collapsed = shell.classList.toggle('is-collapsed');
    $('indexToggle').setAttribute('aria-expanded', String(!collapsed));
    const label = collapsed ? 'Expandir el panel de clientes' : 'Minimizar el panel de clientes';
    $('indexToggle').setAttribute('aria-label', label);
    $('indexToggle').setAttribute('title', label);
  });

  refreshQueue();
  setInterval(refreshQueue, 15000);
  window.addEventListener('resize', () => {
    const now = DESKTOP();
    if (now !== state.desktop) { state.desktop = now; renderBoletas(); }
  });
  state.desktop = DESKTOP();

  $('prevMonth').addEventListener('click', () => {
    const keys = periods();
    const i = keys.indexOf(state.period);
    if (i > 0) { state.period = keys[i - 1]; renderAll(); }
  });
  $('nextMonth').addEventListener('click', () => {
    const keys = periods();
    const i = keys.indexOf(state.period);
    if (i < keys.length - 1) { state.period = keys[i + 1]; renderAll(); }
  });
  $('yearToggle').addEventListener('click', () => { state.year = !state.year; renderAll(); });

  $('summaryBtn').addEventListener('click', () => {
    const open = $('summaryBtn').getAttribute('aria-expanded') !== 'true';
    $('summaryBtn').setAttribute('aria-expanded', String(open));
    $('summaryBody').setAttribute('data-collapsed', String(!open));
    $('summaryBody').inert = !open;
  });

  $('filters').addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    state.filter = btn.dataset.filter;
    [...$('filters').children].forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    renderBoletas();
  });

  $('histViews').addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    state.view = btn.dataset.view;
    [...$('histViews').children].forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    $('viewCrono').hidden = state.view !== 'crono';
    $('viewCobros').hidden = state.view !== 'cobros';
  });

  $('copySummary').addEventListener('click', () => {
    const s = summaryOf(boletasOf(state.period));
    const p = pendingPrompts();
    const text = [
      `Resumen de ${state.data.cliente.nombre} — ${state.year ? 'año' : monthLabel(state.period)}.`,
      `Facturado ${clp(s.facturado)} bruto · cobrado ${clp(s.cobrado || 0)} líquido · por cobrar ${clp(s.porCobrar || 0)}.`,
      p.length ? 'Pendientes:\n' + p.map((x) => '- ' + x.title).join('\n') : 'Sin pendientes.',
      'Registro: registro/boletas.md, registro/cobros-programados.md, registro/correos.md.',
    ].join('\n');
    copyText(text, $('copySummary'), 'Resumen copiado');
  });

  $('editBtn').addEventListener('click', () => openEdit());
  ['editClose'].forEach((id) => $(id).addEventListener('click', closeEdit));
  Object.values(editFields()).forEach((el) => el && el.addEventListener('input', editRefresh));
  $('editCopy').addEventListener('click', () => copyText(editPrompt(), $('editCopy'), 'Prompt copiado'));
  $('editSend').addEventListener('click', () => dispatch({
    kind: 'actualizar-datos',
    title: 'Actualizar datos del cliente',
    text: editPrompt(),
    humanStep: null,
  }, $('editSend')));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('editSheet').hidden) closeEdit();
  });

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.copy, .card__actions button, .card__list button');
    if (btn) lastPromptTrigger = btn;
  }, true);

  $('promptClose').addEventListener('click', closePrompt);
  $('promptSheet').addEventListener('click', (e) => { if (e.target === $('promptSheet')) closePrompt(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('promptSheet').hidden) closePrompt(); });
  $('promptSend').addEventListener('click', () => {
    if (!pendingAction) return;
    dispatch(pendingAction, $('promptSend'));
    closePrompt();
  });
  $('promptCopy').addEventListener('click', () => {
    if (pendingAction) copyText(pendingAction.text, $('promptCopy'), 'Prompt copiado');
  });

  $('pendAll').addEventListener('click', () => {
    const all = pendingPrompts().map((p) => p.title + ':' + String.fromCharCode(10) + p.text).join(String.fromCharCode(10, 10, 45, 45, 45, 10, 10));
    copyText(all, $('pendAll'), 'Todos los pedidos copiados');
  });

  sheet('clientSheet', 'clientBtn');
  sheet('pendSheet', 'pendBtn');
}

boot().catch((err) => {
  document.querySelector('main').prepend(
    Object.assign(document.createElement('p'), {
      textContent: err.message,
      style: 'padding:12px;border:1px solid #F2CFD6;border-radius:6px;background:#FFF7F9;color:#A81E36;font-size:12px',
    }));
});
