/* WAIRUA 360 Studio — interfaz, visor y taller */
(function () {
'use strict';
const Core = window.Wairua360Core;
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const DEG = Math.PI / 180;

// ---------------------------------------------------------------- estado
const FORMATS = {
  '360':   { label: '360° Mono', sub: 'Equirectangular 2:1', stereo: 0, hfov: 360, vfov: 180 },
  '360tb': { label: '360° 3D', sub: 'Arriba / abajo · 1:1', stereo: 1, hfov: 360, vfov: 180 },
  '360lr': { label: '360° 3D', sub: 'Lado a lado · 4:1', stereo: 2, hfov: 360, vfov: 180 },
  '180':   { label: '180° Mono', sub: 'Media esfera · 1:1', stereo: 0, hfov: 180, vfov: 180 },
  'vr180': { label: 'VR180 3D', sub: 'Lado a lado · 2:1', stereo: 2, hfov: 180, vfov: 180 },
  'custom':{ label: 'Personalizado', sub: 'Campo y estéreo libres', stereo: 0, hfov: 360, vfov: 180 },
};
const S = {
  backend: null, token: window.WAIRUA_TOKEN || null,
  queue: [], cur: -1, src: null, info: null, media: null, mediaKind: null,
  fmt: '360', custom: { stereo: 0, hfov: 360, vfov: 180, voff: 0 },
  init: { yaw: 0, pitch: 0, roll: 0 },
  view: { yaw: 0, pitch: 0, fov: 90, mode: 0, eye: 0, grid: false, planet: 1.1 },
  nadir: { on: false, mode: 'logo', size: 22, rot: 0, color: '#ffffff', custom: null, preset: 'light' },
  mask: { on: false, h: 270, c: 0, top: 90, bot: -90, feather: 3, bg: 'universe', color: '#0a0f18', img: null, mode: 'fill' },
  analysis: null, suggest: null, job: null, busy: false,
};
const curOpts = () => {
  const f = S.fmt === 'custom' ? S.custom : FORMATS[S.fmt];
  return {
    stereo: f.stereo, hfov: f.hfov, vfov: f.vfov, voff: S.fmt === 'custom' ? S.custom.voff : 0,
    yaw: S.init.yaw, pitch: S.init.pitch, roll: S.init.roll,
    v1: $('#oV1').checked, v2: $('#oV2').checked, spatialAudio: $('#oSA').checked,
    faststart: $('#oFast').checked, software: $('#oSw').value.trim() || 'WAIRUA 360 Studio',
  };
};

// ---------------------------------------------------------------- utilidades
const fmtBytes = (n) => { if (!n && n !== 0) return '—'; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1024 && i < 4) { n /= 1024; i++; } return n.toFixed(i ? (n < 10 ? 2 : 1) : 0) + ' ' + u[i]; };
const fmtTime = (s) => { if (!isFinite(s)) s = 0; const m = Math.floor(s / 60); const r = s - m * 60; return String(m).padStart(2, '0') + ':' + r.toFixed(1).padStart(4, '0'); };
const fmtDur = (s) => { if (!s) return '—'; const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = Math.floor(s % 60); return (h ? h + ' h ' : '') + (m ? m + ' min ' : '') + x + ' s'; };
const gcd = (a, b) => b ? gcd(b, a % b) : a;
const ratioStr = (w, h) => { if (!w || !h) return '—'; const r = w / h; const known = [[2, '2:1'], [1, '1:1'], [4, '4:1'], [16 / 9, '16:9'], [4 / 3, '4:3'], [1.5, '3:2']]; for (const [v, n] of known) if (Math.abs(r - v) < 0.004) return n; const g = gcd(w, h); return (w / g) + ':' + (h / g) + ' (' + r.toFixed(3) + ')'; };
const log = (m) => { $('#log').textContent = m; };
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function toast(title, text, kind, actions) {
  const t = document.createElement('div'); t.className = 'toast ' + (kind || '');
  t.innerHTML = '<b>' + esc(title) + '</b>' + (text ? '<p>' + esc(text) + '</p>' : '');
  if (actions && actions.length) {
    const a = document.createElement('div'); a.className = 'act';
    actions.forEach(([l, fn]) => { const b = document.createElement('button'); b.className = 'btn sm'; b.textContent = l; b.onclick = () => { fn(); t.remove(); }; a.appendChild(b); });
    t.appendChild(a);
  }
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), actions ? 14000 : 6000);
}
function b64(u8) { let s = ''; const C = 0x8000; for (let i = 0; i < u8.length; i += C) s += String.fromCharCode.apply(null, u8.subarray(i, i + C)); return btoa(s); }
function setRange(el) { const p = (el.value - el.min) / (el.max - el.min) * 100; el.style.setProperty('--p', p + '%'); }

// ---------------------------------------------------------------- backend (modo escritorio)
async function api(path, body) {
  const o = { headers: { 'X-Wairua': S.token } };
  if (body !== undefined) { o.method = 'POST'; o.body = JSON.stringify(body); o.headers['Content-Type'] = 'application/json'; }
  const r = await fetch(path, o);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || ('HTTP ' + r.status));
  return j;
}
function fillEncoders(b) {
  const enc = b.encoders || [], sel = $('#sEnc');
  while (sel.options.length > 1) sel.remove(1);
  if (enc.some(e => /nvenc/.test(e))) sel.add(new Option('NVIDIA (NVENC)', 'nvenc'));
  if (enc.some(e => /_qsv/.test(e))) sel.add(new Option('Intel (Quick Sync)', 'qsv'));
  if (enc.some(e => /_amf/.test(e))) sel.add(new Option('AMD (AMF)', 'amf'));
  if (sel.options.length > 1) sel.value = sel.options[1].value;
  updateCmd();
}
async function initBackend() {
  if (!S.token) { $('#pEngine span').textContent = 'Modo navegador'; $('#pFfmpeg span').textContent = 'FFmpeg: solo comandos'; return; }
  try {
    S.backend = await api('/api/info');
    $('#pEngine').classList.add('on'); $('#pEngine span').textContent = 'Escritorio';
    $('#ver').textContent = 'WAIRUA 360 Studio ' + (S.backend.version || '');
    if (S.backend.ffmpeg) { $('#pFfmpeg').classList.add('on'); $('#pFfmpeg span').textContent = 'FFmpeg listo'; }
    else { $('#pFfmpeg').classList.add('warn'); $('#pFfmpeg span').textContent = 'FFmpeg no instalado'; }
    fillEncoders(S.backend);
    if (S.backend.ffmpeg && !S.backend.encodersReady) {
      const retry = async () => { try { const i = await api('/api/info'); if (i.encodersReady) { S.backend = i; fillEncoders(i); } else setTimeout(retry, 3000); } catch (e) {} };
      setTimeout(retry, 3000);
    }
    setInterval(() => { fetch('/api/ping', { method: 'POST', headers: { 'X-Wairua': S.token } }).catch(() => {}); }, 4000);
  } catch (e) { S.backend = null; }
  updateShopGate();
}

// ---------------------------------------------------------------- fuentes
function fileSource(file) {
  return { name: file.name, size: file.size, file, url: null,
    read: (s, e) => file.slice(s, e).arrayBuffer().then(b => new Uint8Array(b)),
    mediaUrl() { return this.url || (this.url = URL.createObjectURL(file)); } };
}
function pathSource(meta) {
  const q = 'path=' + encodeURIComponent(meta.path) + '&t=' + encodeURIComponent(S.token);
  return { name: meta.name, size: meta.size, path: meta.path,
    read: async (s, e) => {
      if (e <= s) return new Uint8Array(0);
      const r = await fetch('/api/stream?' + q, { headers: { Range: 'bytes=' + s + '-' + (e - 1) } });
      if (!r.ok) throw new Error('No se pudo leer el archivo (' + r.status + ')');
      return new Uint8Array(await r.arrayBuffer());
    },
    mediaUrl: () => '/api/stream?' + q };
}

// ---------------------------------------------------------------- cola y carga
function addToQueue(srcs) {
  const start = S.queue.length;
  srcs.forEach(s => S.queue.push({ src: s, status: 'pendiente' }));
  renderQueue();
  if (S.cur < 0 || srcs.length) selectItem(start);
}
function renderQueue() {
  const q = $('#queue'); q.innerHTML = '';
  if (S.queue.length < 2) { q.style.display = S.queue.length ? 'flex' : 'none'; }
  else q.style.display = 'flex';
  S.queue.forEach((it, i) => {
    const d = document.createElement('div'); d.className = 'qi' + (i === S.cur ? ' sel' : '');
    d.innerHTML = '<span class="tag ' + (it.status === 'hecho' ? 'g' : '') + '">' + (/\.(jpe?g|insp)$/i.test(it.src.name) ? 'FOTO' : 'VÍDEO') + '</span><span class="nm">' + esc(it.src.name) + '</span><span class="st">' + esc(it.status) + '</span>';
    d.onclick = () => selectItem(i);
    q.appendChild(d);
  });
  $('#bBatch').disabled = S.queue.length < 2 || S.busy;
  $('#bBatch').textContent = S.queue.length > 1 ? 'Procesar cola (' + S.queue.length + ')' : 'Procesar cola';
}
async function selectItem(i) {
  S.cur = i; renderQueue();
  await loadSource(S.queue[i].src);
}

async function loadSource(src) {
  S.src = src; S.info = null; S.analysis = null; S.suggest = null;
  $('#bInject').disabled = true; $('#bStrip').disabled = true;
  log('Analizando ' + src.name + '…');
  try {
    S.info = await Core.analyze(src);
  } catch (e) {
    S.info = { error: e.message };
    log('Error: ' + e.message);
  }
  // valores iniciales desde metadatos existentes
  const info = S.info;
  if (info && !info.error) {
    const pre = presetFromExisting(info);
    if (pre) { applyPreset(pre); }
    else {
      const w = info.video ? info.video.width : info.width, h = info.video ? info.video.height : info.height;
      const r = w / h;
      setFormat(Math.abs(r - 1) < 0.02 ? '180' : Math.abs(r - 4) < 0.05 ? '360lr' : '360', true);
      setInit(0, 0, 0);
    }
    $('#oSA').checked = !!(info.audio && info.audio.sa3d);
  }
  renderInfo(); renderDiag();
  setupMedia(src);
  $('#bInject').disabled = !(info && !info.error && !info.unsupported);
  $('#bStrip').disabled = $('#bInject').disabled || !(info.v1 || info.v2 || info.gpano);
  updateShopGate(); updateCmd();
  if (info && !info.error) log('Analizado: ' + src.name + (info.v1 || info.v2 || info.gpano ? ' · ya contiene metadatos esféricos' : ''));
}

function presetFromExisting(info) {
  const v1 = info.v1, v2 = info.v2, gp = info.gpano;
  if (!v1 && !v2 && !gp) return null;
  let stereo = 0, hfov = 360, vfov = 180, voff = 0, yaw = 0, pitch = 0, roll = 0;
  if (v2) {
    stereo = v2.stereo || 0;
    if (v2.bounds) { hfov = Math.round(360 * (1 - v2.bounds.left - v2.bounds.right)); vfov = Math.round(180 * (1 - v2.bounds.top - v2.bounds.bottom)); voff = Math.round(180 * (v2.bounds.bottom - v2.bounds.top) / 2); }
    if (v2.pose) { yaw = v2.pose.yaw; pitch = v2.pose.pitch; roll = v2.pose.roll; }
  }
  if (v1) {
    if (!v2) { stereo = v1.stereo === 'top-bottom' ? 1 : v1.stereo === 'left-right' ? 2 : 0; }
    if (v1.fullW && v1.cropW && !v2) { hfov = Math.round(360 * v1.cropW / v1.fullW); vfov = Math.round(180 * v1.cropH / v1.fullH); }
    if (v1.heading !== undefined && !v2) { yaw = v1.heading; pitch = v1.pitch || 0; roll = v1.roll || 0; }
  }
  if (gp) { if (gp.fullW && gp.cropW) { hfov = Math.round(360 * gp.cropW / gp.fullW); vfov = Math.round(180 * gp.cropH / gp.fullH); } yaw = gp.heading || 0; }
  return { stereo, hfov, vfov, voff, yaw, pitch, roll };
}
function applyPreset(p) {
  const key = Object.keys(FORMATS).find(k => k !== 'custom' && FORMATS[k].stereo === p.stereo && FORMATS[k].hfov === p.hfov && FORMATS[k].vfov === p.vfov && !p.voff);
  if (key) setFormat(key, true); else { S.custom = { stereo: p.stereo, hfov: p.hfov, vfov: p.vfov, voff: p.voff }; setFormat('custom', true); syncCustomUI(); }
  setInit(p.yaw > 180 ? p.yaw - 360 : p.yaw, p.pitch, p.roll);
}

// ---------------------------------------------------------------- panel de propiedades
function renderInfo() {
  const info = S.info, src = S.src;
  $('#infoCard').classList.toggle('hidden', !src);
  if (!src) return;
  $('#fName').textContent = src.name;
  const rows = [];
  const tags = [];
  if (info && !info.error && !info.unsupported) {
    if (info.kind === 'image') {
      rows.push(['Tipo', 'Foto JPEG'], ['Resolución', info.width + ' × ' + info.height], ['Relación', ratioStr(info.width, info.height)], ['Tamaño', fmtBytes(src.size)]);
      rows.push(['Metadatos 360', info.gpano ? 'GPano (' + (info.gpano.projection || '?') + ')' : 'ninguno']);
      tags.push(info.gpano ? '<span class="tag g">360</span>' : '<span class="tag">SIN 360</span>');
    } else {
      const v = info.video || {};
      rows.push(['Contenedor', (info.container || '').toUpperCase() + (info.brand ? ' · ' + info.brand.trim() : '')]);
      rows.push(['Resolución', (v.width || '?') + ' × ' + (v.height || '?')]);
      rows.push(['Relación', ratioStr(v.width, v.height)]);
      rows.push(['Códec', codecName(v.codec) + (v.level ? ' · nivel ' + (+v.level.toFixed(1)) : '')]);
      rows.push(['Fotogramas', v.fps ? (+v.fps.toFixed(3)) + ' fps' + (v.vfr ? ' · variable' : '') : '—']);
      rows.push(['Nº fotogramas', v.samples ? v.samples.toLocaleString('es-ES') : '—']);
      rows.push(['Duración', fmtDur(info.seconds)]);
      rows.push(['Tamaño', fmtBytes(src.size)]);
      rows.push(['Bitrate', info.bitrate ? (info.bitrate / 1e6).toFixed(1) + ' Mbps' : '—']);
      const a = info.audio;
      rows.push(['Audio', a ? codecName(a.codec) + ' · ' + a.channels + ' can.' + (a.sampleRate ? ' · ' + (a.sampleRate / 1000) + ' kHz' : '') + (a.sa3d ? ' · ambisónico' : '') : 'sin audio']);
      rows.push(['Índice moov', info.moovAtStart ? 'al inicio ✓' : 'al final']);
      if (v.rotated) rows.push(['Rotación', v.rotation + '°']);
      let meta = [];
      if (info.v1) meta.push('V1' + (info.v1.stereo ? ' ' + info.v1.stereo : ''));
      if (info.v2) meta.push('V2' + (info.v2.stereo ? ' st3d=' + info.v2.stereo : '') + (info.v2.bounds && (info.v2.bounds.left || info.v2.bounds.top) ? ' recortado' : ''));
      rows.push(['Metadatos 360', meta.length ? meta.join(' · ') : 'ninguno']);
      tags.push(meta.length ? '<span class="tag g">360</span>' : '<span class="tag">SIN 360</span>');
      if (a && a.sa3d) tags.push('<span class="tag g">AMBIX</span>');
    }
  } else if (info && info.unsupported) rows.push(['Contenedor', 'MKV / WebM (no compatible)']);
  else if (info && info.error) rows.push(['Error', info.error]);
  $('#infoTags').innerHTML = tags.join(' ');
  $('#kv').innerHTML = rows.map(([k, v]) => '<dt>' + esc(k) + '</dt><dd title="' + esc(v) + '">' + esc(v) + '</dd>').join('');
}
function codecName(c) {
  return ({ avc1: 'H.264', avc3: 'H.264', hvc1: 'H.265', hev1: 'H.265', av01: 'AV1', vp09: 'VP9', apch: 'ProRes 422 HQ', apcn: 'ProRes 422', apcs: 'ProRes LT', apco: 'ProRes Proxy', ap4h: 'ProRes 4444', ap4x: 'ProRes 4444 XQ', mp4a: 'AAC', Opus: 'Opus', lpcm: 'PCM', sowt: 'PCM', twos: 'PCM', 'ac-3': 'AC-3' })[c] || (c || '—');
}

// ---------------------------------------------------------------- diagnóstico
function expectedRatio(o) { return (o.hfov / o.vfov) * (o.stereo === 2 ? 2 : o.stereo === 1 ? 0.5 : 1); }
function bestFormatFor(w, h) {
  const r = w / h; let best = null, bd = 1e9;
  for (const k of ['360', '360tb', '360lr', 'vr180', '180']) { const d = Math.abs(Math.log(r / expectedRatio(FORMATS[k]))); if (d < bd) { bd = d; best = k; } }
  return best;
}
function renderDiag() {
  const box = $('#diag'); const L = [];
  const add = (level, title, text, actions) => L.push({ level, title, text, actions });
  const info = S.info, src = S.src;
  if (!src) { box.innerHTML = '<div class="empty">Carga un archivo para analizarlo.</div>'; $('#diagCount').textContent = ''; return; }
  const ext = (src.name.split('.').pop() || '').toLowerCase();
  if (ext === 'insv' || ext === 'insp') add('error', 'Archivo Insta360 sin unir', 'Los .' + ext + ' contienen los dos ojos de pez por separado. Expórtalo primero en Insta360 Studio como 360° (equirectangular) y carga el MP4/JPG resultante.');
  if (info && info.error) add('error', 'No se puede leer', info.error);
  if (info && info.unsupported) add('error', 'MKV / WebM', 'Los metadatos esféricos se inyectan en MP4/MOV. Usa el Taller para convertirlo a MP4 sin perder calidad (códec «Copiar»).', [['Ir al Taller', () => { showTab('shop'); $('#sCodec').value = 'copy'; updateCmd(); }]]);
  if (!info || info.error || info.unsupported) return paintDiag(L);
  const o = curOpts();
  const isImg = info.kind === 'image';
  const v = info.video || {}; const W = isImg ? info.width : v.width, H = isImg ? info.height : v.height;
  const A = S.analysis;
  if (A && A.fisheye) add('error', 'Parece doble ojo de pez sin unir', 'Se ven dos círculos con esquinas negras. Une (stitching) el material en el software de la cámara antes de inyectar; si no, se verá deformado.');
  // relación de aspecto
  if (W && H) {
    const exp = expectedRatio(o), r = W / H;
    if (Math.abs(r / exp - 1) > 0.015) {
      const best = bestFormatFor(W, H);
      const acts = [];
      if (best && best !== S.fmt && Math.abs(Math.log(r / expectedRatio(FORMATS[best]))) < 0.02) acts.push(['Usar ' + FORMATS[best].label + ' · ' + FORMATS[best].sub.split('·')[0].trim(), () => setFormat(best)]);
      if (!isImg) acts.push(['Corregir medidas en el Taller', () => { showTab('shop'); $('#sRes').value = 'fix'; onResChange(); }]);
      add('warn', 'La relación ' + ratioStr(W, H) + ' no encaja con ' + (S.fmt === 'custom' ? 'el formato' : FORMATS[S.fmt].label + ' (' + FORMATS[S.fmt].sub + ')'), 'Se esperaba ' + exp.toFixed(2) + ':1. Con medidas incorrectas la imagen aparecerá estirada o descentrada en el visor.', acts);
    } else add('ok', 'Medidas coherentes con el formato', W + ' × ' + H + ' · ' + ratioStr(W, H));
  }
  if (A && A.stereoGuess && !o.stereo && !A.fisheye) {
    const k = A.stereoGuess === 'lr' ? (Math.abs(W / H - 2) < 0.05 ? 'vr180' : '360lr') : (Math.abs(W / H - 1) < 0.05 ? '360tb' : null);
    if (k) add('warn', 'Parece material estereoscópico 3D', 'Las dos mitades del fotograma son casi idénticas (' + (A.stereoGuess === 'lr' ? 'izquierda/derecha' : 'arriba/abajo') + ').', [['Usar ' + FORMATS[k].label + ' ' + FORMATS[k].sub.split('·')[0].trim(), () => setFormat(k)]]);
  }
  if (A && A.stereoGuess === null && o.stereo && A.checked) add('warn', 'No parece estéreo', 'Las dos mitades del fotograma son muy distintas. Si es un 360° mono, elige «360° Mono».', [['Usar 360° Mono', () => setFormat('360')]]);
  if (A && A.bands) add('warn', 'Bandas negras arriba/abajo', 'El fotograma tiene franjas negras: probablemente es un 16:9 o un recorte, no una esfera completa. Usa «Personalizado» para declarar el campo real o recorta las bandas.', [['Personalizado', () => setFormat('custom')]]);
  if (W && H && !isImg) {
    if (W > 8192 || H > 8192) add('warn', 'Resolución por encima de 8K', 'YouTube y la mayoría de visores admiten hasta 8192 px. Reescala en el Taller.', [['Reescalar a 8192 × 4096', () => { showTab('shop'); $('#sRes').value = '8192x4096'; onResChange(); }]]);
    if (W % 2 || H % 2) add('warn', 'Dimensiones impares', 'Muchos codificadores y reproductores fallan con medidas impares.', [['Corregir en el Taller', () => { showTab('shop'); $('#sRes').value = 'fix'; onResChange(); }]]);
    if ((v.codec === 'avc1' || v.codec === 'avc3') && W > 4096) add('warn', 'H.264 por encima de 4096 px', 'Las gafas (Meta Quest) y muchos navegadores no decodifican H.264 tan ancho. Para 5.7K/8K usa H.265.', [['Convertir a H.265', () => { showTab('shop'); $('#sCodec').value = 'hevc'; updateCmd(); }]]);
    if (v.fps > 60.5) add('warn', 'Más de 60 fps (' + Math.round(v.fps) + ')', 'YouTube 360 limita a 60 fps. Conviértelo en el Taller.', [['Pasar a 60 fps', () => { showTab('shop'); $('#sFps').value = '60'; updateCmd(); }]]);
    if (v.vfr) add('warn', 'Fotogramas por segundo variables', 'Típico de móviles o grabaciones de pantalla: causa tirones y desincronía de audio en 360.', [['Forzar fps constantes', () => { showTab('shop'); $('#sFps').value = 'cfr'; updateCmd(); }]]);
    if (v.rotated) add('warn', 'Vídeo con rotación de ' + v.rotation + '°', 'El archivo pide girar la imagen. En 360 eso descoloca el horizonte; recodifícalo en el Taller (se aplica la rotación).');
    if (!info.moovAtStart) add(o.faststart ? 'info' : 'warn', 'Índice al final del archivo', o.faststart ? 'Se moverá al inicio al guardar: el vídeo empezará a reproducirse antes al subirlo.' : 'Activa «Optimizar para streaming» para moverlo al inicio.');
    if (info.fragmented) add('info', 'MP4 fragmentado', 'Se inyecta sin mover el índice.');
    const a = info.audio;
    if (a && [4, 9, 16].includes(a.channels) && !o.spatialAudio) add('info', a.channels + ' canales de audio', '¿Es audio ambisónico (ambiX)? Márcalo para que YouTube lo gire con la vista.', [['Activar audio espacial', () => { $('#oSA').checked = true; renderDiag(); }]]);
    if (o.spatialAudio && (!a || ![4, 9, 16].includes(a.channels))) add('error', 'Audio espacial no aplicable', 'El audio ambisónico necesita 4, 9 o 16 canales; este archivo tiene ' + (a ? a.channels : 0) + '.', [['Desactivar', () => { $('#oSA').checked = false; renderDiag(); }]]);
  }
  if (info.v1 || info.v2 || info.gpano) add('info', 'Ya tiene metadatos esféricos', 'Se han cargado sus valores. Al guardar se reemplazan por los de la derecha.');
  if (o.stereo === 2 && o.hfov === 180 && !o.v2) add('warn', 'VR180 necesita V2', 'Activa los metadatos V2 en Avanzado o YouTube lo mostrará como 360.');
  if (o.hfov >= 360 && !S.nadir.on) add('info', 'Punto ciego del trípode', 'El polo inferior suele mostrar el trípode o el palo. Puedes taparlo con tu logo, un color o desenfoque.', [['Tapar punto ciego', () => { showTab('shop'); $('#nOn').checked = true; onNadir(); lookDown(); }]]);
  if (isImg && o.stereo) add('warn', 'Fotos estéreo', 'GPano solo describe fotos mono; se marcará como 360 mono.');
  if (S.mediaError) add('info', 'El visor no puede decodificar este vídeo', S.mediaError + ' La inyección funciona igual porque no se recodifica nada.');
  if (!L.some(x => x.level === 'warn' || x.level === 'error')) add('ok', 'Listo para inyectar', 'No se han detectado problemas.');
  paintDiag(L);
}
function paintDiag(L) {
  const icon = { ok: '✓', info: 'i', warn: '!', error: '×' };
  const order = { error: 0, warn: 1, info: 2, ok: 3 };
  L.sort((a, b) => order[a.level] - order[b.level]);
  const box = $('#diag'); box.innerHTML = '';
  for (const d of L) {
    const el = document.createElement('div'); el.className = 'dg ' + d.level;
    el.innerHTML = '<span class="ic">' + icon[d.level] + '</span><b>' + esc(d.title) + '</b>' + (d.text ? '<p>' + esc(d.text) + '</p>' : '');
    if (d.actions) { const a = document.createElement('div'); a.className = 'act'; d.actions.forEach(([l, fn]) => { const b = document.createElement('button'); b.className = 'btn sm'; b.textContent = l; b.onclick = fn; a.appendChild(b); }); el.appendChild(a); }
    box.appendChild(el);
  }
  const w = L.filter(x => x.level === 'warn').length, e = L.filter(x => x.level === 'error').length;
  $('#diagCount').innerHTML = e ? '<span class="tag" style="color:var(--err)">' + e + ' error' + (e > 1 ? 'es' : '') + '</span>' : w ? '<span class="tag" style="color:var(--warn)">' + w + ' aviso' + (w > 1 ? 's' : '') + '</span>' : '<span class="tag g">OK</span>';
}

// Análisis visual de un fotograma: doble ojo de pez, estéreo, bandas negras
function analyzeFrame(el, W, H) {
  try {
    const cw = 256, ch = Math.max(16, Math.min(256, Math.round(256 * H / W)));
    const c = document.createElement('canvas'); c.width = cw; c.height = ch;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(el, 0, 0, cw, ch);
    const d = g.getImageData(0, 0, cw, ch).data;
    const L = (x, y) => { const i = (y * cw + x) * 4; return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; };
    const meanRect = (x0, y0, w, h) => { let s = 0, n = 0; for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { s += L(x, y); n++; } return s / n; };
    const total = meanRect(0, 0, cw, ch);
    // doble ojo de pez: en cada mitad, esquinas negras y centro con imagen
    let fisheye = false;
    if (cw / ch > 1.6 && cw / ch < 2.4) {
      const hw = cw / 2, k = Math.max(3, Math.round(ch * 0.07));
      let ok = 0;
      for (const ox of [0, hw]) {
        const corners = [meanRect(ox + 1, 1, k, k), meanRect(ox + hw - k - 1, 1, k, k), meanRect(ox + 1, ch - k - 1, k, k), meanRect(ox + hw - k - 1, ch - k - 1, k, k)];
        const center = meanRect(ox + hw / 2 - 8, ch / 2 - 8, 16, 16);
        if (Math.max(...corners) < 14 && center > 22) ok++;
      }
      fisheye = ok === 2;
    }
    // estéreo: diferencia media entre mitades
    const diff = (mode) => {
      let s = 0, n = 0, s1 = 0, s2 = 0;
      if (mode === 'lr') { const hw = cw >> 1; for (let y = 0; y < ch; y += 2) for (let x = 0; x < hw; x += 2) { const a = L(x, y), b = L(x + hw, y); s += Math.abs(a - b); s1 += a; s2 += a * a; n++; } }
      else { const hh = ch >> 1; for (let y = 0; y < hh; y += 2) for (let x = 0; x < cw; x += 2) { const a = L(x, y), b = L(x, y + hh); s += Math.abs(a - b); s1 += a; s2 += a * a; n++; } }
      const mean = s1 / n, sd = Math.sqrt(Math.max(0, s2 / n - mean * mean));
      return { mad: s / n, sd };
    };
    let stereoGuess = null;
    const lr = diff('lr'), tb = diff('tb');
    if (lr.sd > 12 && lr.mad < Math.max(9, lr.sd * 0.28) && W / H >= 1.9) stereoGuess = 'lr';
    else if (tb.sd > 12 && tb.mad < Math.max(9, tb.sd * 0.28) && W / H <= 1.1) stereoGuess = 'tb';
    // bandas negras
    const bh = Math.max(2, Math.round(ch * 0.06));
    const bands = total > 25 && meanRect(0, 0, cw, bh) < 5 && meanRect(0, ch - bh, cw, bh) < 5;
    return { fisheye, stereoGuess, bands, checked: true, lr, tb };
  } catch (e) { return null; }
}

// ---------------------------------------------------------------- medios y visor
const vid = $('#vid');
let img = null;
function setupMedia(src) {
  S.mediaError = null; S.media = null; S.analysis = null;
  vid.pause(); vid.removeAttribute('src'); vid.load();
  const info = S.info;
  if (!info || info.error || info.unsupported && !src.file && !src.path) { viewer.setMedia(null); return; }
  $('#splash').style.display = 'none';
  if (info.kind === 'image' || /\.(jpe?g|insp)$/i.test(src.name)) {
    img = new Image(); img.decoding = 'async';
    img.onload = () => { S.media = img; S.mediaKind = 'image'; viewer.setMedia(img); S.analysis = analyzeFrame(img, img.naturalWidth, img.naturalHeight); renderDiag(); };
    img.onerror = () => { S.mediaError = 'No se pudo mostrar la imagen.'; renderDiag(); };
    img.src = src.mediaUrl();
    $('#transport').style.opacity = .35;
    return;
  }
  $('#transport').style.opacity = 1;
  S.mediaKind = 'video'; vid.muted = true; updateMute();
  vid.src = src.mediaUrl();
  vid.onloadeddata = () => {
    S.media = vid; viewer.setMedia(vid);
    const t = Math.min(1.5, (vid.duration || 3) / 3);
    const once = () => { vid.removeEventListener('seeked', once); viewer.dirty = true; S.analysis = analyzeFrame(vid, vid.videoWidth, vid.videoHeight); renderDiag(); };
    vid.addEventListener('seeked', once); vid.currentTime = t;
    $('#tOut').value = (vid.duration || 0).toFixed(1); updateCmd();
  };
  vid.onerror = () => {
    const c = S.info && S.info.video && S.info.video.codec;
    S.mediaError = (/hvc1|hev1/.test(c) ? 'Para ver H.265 instala «Extensiones de vídeo HEVC» de Microsoft Store o usa una GPU con decodificación HEVC.' : 'Códec no soportado por el navegador (' + codecName(c) + ').');
    renderDiag(); viewer.setMedia(null);
  };
}

const VS = `#version 300 es
in vec2 p; out vec2 vUV; void main(){ vUV = p*0.5+0.5; gl_Position = vec4(p,0.,1.); }`;
const FS = `#version 300 es
precision highp float;
in vec2 vUV; out vec4 o;
uniform sampler2D tex; uniform sampler2D logo;
uniform int mode, lay, eye, grid, hasTex, nMode;
uniform vec3 view; uniform float fov, aspect, planet, texAspect;
uniform vec3 cov; uniform float nadir, nRot; uniform vec3 nColor; uniform vec2 initV;
uniform sampler2D bgTex; uniform int mOn, mMode; uniform vec4 mask; uniform float mFeather;
const float PI = 3.14159265359;
float ss(float a, float b, float x){ return a < b ? smoothstep(a, b, x) : 1.0 - smoothstep(b, a, x); }
float visW(float lon, float lat){
  if(mOn==0) return 1.0;
  float f = max(mFeather, 0.002); float w = 1.0;
  if(mask.x < 2.0*PI - 0.001){ float dl = abs(mod(lon - mask.y + PI, 2.0*PI) - PI); w *= ss(mask.x*0.5 + f*0.5, mask.x*0.5 - f*0.5, dl); }
  w *= ss(mask.z + f*0.5, mask.z - f*0.5, lat) * ss(mask.w - f*0.5, mask.w + f*0.5, lat);
  return w;
}
vec3 bgAt(float lon, float lat){
  if(mMode==1){ float s = step(0.5, fract((lon+lat)*10.0/PI)); return mix(vec3(0.035,0.045,0.065), vec3(0.06,0.075,0.1), s); }
  return texture(bgTex, vec2(lon/(2.0*PI)+0.5, 0.5 - lat/PI)).rgb;
}
vec2 eyeUV(vec2 t, int e){
  if(lay==1) t.y = t.y*0.5 + (e==1?0.5:0.0);
  else if(lay==2) t.x = t.x*0.5 + (e==1?0.5:0.0);
  return t;
}
bool lonlatToLocal(float lon, float lat, out vec2 t){
  float u = (lon + cov.x*0.5)/cov.x;
  float v = (cov.y*0.5 + cov.z - lat)/cov.y;
  t = vec2(u, v);
  return u>=0.0 && u<=1.0 && v>=0.0 && v<=1.0;
}
vec3 texAt(float lon, float lat, int e){
  vec2 t; if(!lonlatToLocal(lon, lat, t)){
    float s = step(0.5, fract((lon+lat)*10.0/PI));
    return mix(vec3(0.035,0.045,0.065), vec3(0.06,0.075,0.1), s);
  }
  if(hasTex==0) return vec3(0.05);
  return texture(tex, eyeUV(t,e)).rgb;
}
vec3 overlays(vec3 col, float lon, float lat, int e){
  float vw = visW(lon, lat); if(vw < 1.0) col = mix(bgAt(lon, lat), col, vw);
  if(nadir>0.0){
    float r = (lat + PI*0.5)/nadir;
    if(r<1.0){
      float edge = ss(1.0, 0.94, r);
      vec3 pc;
      if(nMode==0){ vec2 q = vec2(0.5 + sin(lon+nRot)*r*0.5, 0.5 - cos(lon+nRot)*r*0.5); vec4 l = texture(logo, q); pc = mix(nColor, l.rgb, l.a); }
      else if(nMode==1){ pc = nColor; }
      else { vec3 acc = vec3(0.0); float bl = -PI*0.5 + nadir*1.05;
        for(int i=0;i<12;i++){ float a = lon + (float(i)-5.5)*0.09; acc += texAt(a, bl, e); }
        acc/=12.0; vec3 opp = vec3(0.0); for(int i=0;i<12;i++){ opp += texAt(lon+PI+(float(i)-5.5)*0.09, bl, e);} opp/=12.0;
        pc = mix(mix(acc, opp, 0.5), acc, r*r); }
      col = mix(col, pc, edge);
      col = mix(col, vec3(0.12,0.82,0.91), ss(0.012,0.0,abs(r-1.0))*0.0);
    }
  }
  if(grid==1){
    float step30 = PI/6.0;
    vec2 g = vec2(lon, lat)/step30; vec2 f = abs(fract(g+0.5)-0.5)/fwidth(g);
    float line = 1.0 - min(min(f.x, f.y), 1.0);
    col = mix(col, vec3(0.12,0.82,0.91), line*0.45);
    float hz = abs(lat)/fwidth(lat); col = mix(col, vec3(1.0,0.75,0.3), (1.0-min(hz/1.5,1.0))*0.8);
  }
  return col;
}
mat3 rotY(float a){ float c=cos(a), s=sin(a); return mat3(c,0.,-s, 0.,1.,0., s,0.,c); }
mat3 rotX(float a){ float c=cos(a), s=sin(a); return mat3(1.,0.,0., 0.,c,s, 0.,-s,c); }
mat3 rotZ(float a){ float c=cos(a), s=sin(a); return mat3(c,s,0., -s,c,0., 0.,0.,1.); }
vec3 shade(vec3 d, int e){
  float lon = atan(d.x, -d.z); float lat = asin(clamp(d.y,-1.0,1.0));
  return overlays(texAt(lon, lat, e), lon, lat, e);
}
vec3 render(vec2 p, int e){
  if(mode==0){
    float t = tan(fov*0.5);
    vec3 d = normalize(vec3(p.x*aspect*t, p.y*t, -1.0));
    d = rotY(-view.x) * rotX(view.y) * rotZ(view.z) * d;
    return shade(d, e);
  } else if(mode==1){
    vec2 q = vec2(p.x*aspect, p.y)*planet;
    float r = length(q); float lat = 2.0*atan(r) - PI*0.5; float lon = atan(q.x, q.y) + view.x;
    vec3 d = vec3(sin(lon)*cos(lat), sin(lat), -cos(lon)*cos(lat));
    return shade(d, e);
  }
  // plano
  vec2 uv = vUV; float ca = aspect, ta = texAspect; vec2 sc = vec2(1.0);
  if(ca > ta) sc.x = ca/ta; else sc.y = ta/ca;
  vec2 t = (uv-0.5)*sc*1.04+0.5; t.y = 1.0-t.y;
  if(t.x<0.0||t.x>1.0||t.y<0.0||t.y>1.0) return vec3(0.012,0.016,0.024);
  vec3 col = hasTex==1 ? texture(tex, t).rgb : vec3(0.05);
  vec2 lt = t; int ee = 0;
  if(lay==1){ ee = t.y<0.5?0:1; lt.y = fract(t.y*2.0); }
  else if(lay==2){ ee = t.x<0.5?0:1; lt.x = fract(t.x*2.0); }
  float lon = lt.x*cov.x - cov.x*0.5; float lat = cov.y*0.5 + cov.z - lt.y*cov.y;
  col = overlays(col, lon, lat, ee);
  // marcadores: vista actual (cian) e inicial (violeta)
  vec2 dv = vec2(mod(lon - view.x + PI, 2.0*PI) - PI, lat - view.y);
  float rc = length(dv); col = mix(col, vec3(0.12,0.82,0.91), ss(0.012,0.0,abs(rc-0.09))*0.95);
  vec2 di = vec2(mod(lon - initV.x + PI, 2.0*PI) - PI, lat - initV.y);
  float ri = length(di); col = mix(col, vec3(0.25,0.5,1.0), ss(0.012,0.0,abs(ri-0.05))*0.95 + ss(0.02,0.0,ri)*0.9);
  if(lay==1) col = mix(col, vec3(1.0), ss(0.002,0.0,abs(t.y-0.5))*0.5);
  if(lay==2) col = mix(col, vec3(1.0), ss(0.0012,0.0,abs(t.x-0.5))*0.5);
  return col;
}
void main(){
  vec2 p = vUV*2.0-1.0;
  if(eye==2 && lay!=0 && mode!=2){ vec3 a = render(p,0), b = render(p,1); o = vec4(a.r, b.g, b.b, 1.0); }
  else o = vec4(render(p, eye==1?1:0), 1.0);
}`;

const viewer = {
  init() {
    this.cv = $('#gl');
    const gl = this.gl = this.cv.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false, alpha: false });
    if (!gl) { toast('WebGL2 no disponible', 'El visor necesita WebGL2. La inyección funciona igualmente.', 'err'); return; }
    const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
    const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
    gl.useProgram(pr); this.pr = pr;
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.u = {}; ['tex', 'logo', 'mode', 'lay', 'eye', 'grid', 'hasTex', 'nMode', 'view', 'fov', 'aspect', 'planet', 'texAspect', 'cov', 'nadir', 'nRot', 'nColor', 'initV', 'bgTex', 'mOn', 'mMode', 'mask', 'mFeather'].forEach(n => this.u[n] = gl.getUniformLocation(pr, n));
    this.tex = this.mkTex(0); this.logo = this.mkTex(1); this.bg = this.mkTex(2);
    gl.uniform1i(this.u.tex, 0); gl.uniform1i(this.u.logo, 1); gl.uniform1i(this.u.bgTex, 2);
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    this.dirty = true; this.media = null;
    const ro = new ResizeObserver(() => this.resize()); ro.observe($('#viewer'));
    const loop = () => { this.frame(); requestAnimationFrame(loop); }; requestAnimationFrame(loop);
  },
  mkTex(unit) {
    const gl = this.gl, t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([10, 14, 20, 255]));
    return t;
  },
  resize() { const r = this.cv.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1); this.cv.width = Math.max(1, r.width * dpr | 0); this.cv.height = Math.max(1, r.height * dpr | 0); this.dirty = true; },
  setMedia(m) { this.media = m; this.hasTex = false; this.dirty = true; this.scaled = null; },
  setLogo(canvas) { if (!this.gl) return; const gl = this.gl; gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.logo); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas); this.dirty = true; },
  setBg(canvas) { if (!this.gl) return; const gl = this.gl; gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.bg); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas); this.dirty = true; },
  upload() {
    const gl = this.gl, m = this.media; if (!m) return;
    const w = m.videoWidth || m.naturalWidth, h = m.videoHeight || m.naturalHeight; if (!w) return;
    let srcEl = m;
    if (w > this.maxTex || h > this.maxTex) {
      const k = Math.min(this.maxTex / w, this.maxTex / h);
      if (!this.scaled) { this.scaled = document.createElement('canvas'); this.scaled.width = w * k | 0; this.scaled.height = h * k | 0; }
      this.scaled.getContext('2d').drawImage(m, 0, 0, this.scaled.width, this.scaled.height); srcEl = this.scaled;
    }
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex);
    try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, srcEl); this.hasTex = true; this.texAspect = w / h; } catch (e) { }
  },
  frame() {
    if (!this.gl) return;
    const playing = this.media === vid && !vid.paused && !vid.ended;
    if (!this.dirty && !playing && !S.dragging) return;
    if (this.media && (playing || this.dirty)) this.upload();
    this.dirty = false;
    const gl = this.gl, u = this.u, o = curOpts();
    gl.viewport(0, 0, this.cv.width, this.cv.height);
    gl.uniform1i(u.mode, S.view.mode); gl.uniform1i(u.lay, o.stereo); gl.uniform1i(u.eye, S.view.eye); gl.uniform1i(u.grid, S.view.grid ? 1 : 0);
    gl.uniform1i(u.hasTex, this.hasTex ? 1 : 0);
    gl.uniform3f(u.view, S.view.yaw * DEG, S.view.pitch * DEG, 0);
    gl.uniform1f(u.fov, S.view.fov * DEG); gl.uniform1f(u.aspect, this.cv.width / this.cv.height); gl.uniform1f(u.planet, S.view.planet);
    gl.uniform1f(u.texAspect, this.texAspect || 2);
    const cov = Core.coverage(o);
    gl.uniform3f(u.cov, cov.h * DEG, cov.v * DEG, cov.off * DEG);
    const n = S.nadir; gl.uniform1f(u.nadir, n.on ? n.size * DEG : 0); gl.uniform1f(u.nRot, n.rot * DEG);
    gl.uniform1i(u.nMode, n.mode === 'logo' ? 0 : n.mode === 'color' ? 1 : 2);
    const c = hexRgb(n.color); gl.uniform3f(u.nColor, c[0] / 255, c[1] / 255, c[2] / 255);
    gl.uniform2f(u.initV, S.init.yaw * DEG, S.init.pitch * DEG);
    const m = S.mask; gl.uniform1i(u.mOn, m.on ? 1 : 0); gl.uniform1i(u.mMode, m.mode === 'crop' ? 1 : 0);
    gl.uniform4f(u.mask, m.h * DEG, m.c * DEG, m.top * DEG, m.bot * DEG); gl.uniform1f(u.mFeather, m.feather * DEG);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    updateHud();
  },
};
function hexRgb(h) { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
function updateHud() {
  const v = S.view;
  $('#hud').textContent = ['Esfera', 'Planeta', 'Plano'][v.mode] + ' · yaw ' + Math.round(v.yaw) + '° · pitch ' + Math.round(v.pitch) + '° · FOV ' + Math.round(v.fov) + '°';
  const a = v.yaw * DEG, f = v.fov * DEG * (viewer.cv ? viewer.cv.width / viewer.cv.height : 1.6) / 2;
  const P = (ang, r) => [32 + Math.sin(ang) * r, 32 - Math.cos(ang) * r];
  const p1 = P(a - Math.min(f, 2.6), 26), p2 = P(a + Math.min(f, 2.6), 26);
  $('#cmpFov').setAttribute('d', 'M32 32 L' + p1[0] + ' ' + p1[1] + ' A26 26 0 ' + (f > Math.PI / 2 ? 1 : 0) + ' 1 ' + p2[0] + ' ' + p2[1] + ' Z');
  const pi = P(S.init.yaw * DEG, 22); $('#cmpInit').setAttribute('cx', pi[0]); $('#cmpInit').setAttribute('cy', pi[1]);
}

// interacción del visor
function bindViewer() {
  const cv = $('#gl'); let last = null;
  cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); last = [e.clientX, e.clientY]; S.dragging = true; S.moved = 0; });
  cv.addEventListener('pointermove', (e) => {
    if (!last) return; const dx = e.clientX - last[0], dy = e.clientY - last[1]; last = [e.clientX, e.clientY]; S.moved += Math.abs(dx) + Math.abs(dy);
    const k = S.view.fov / cv.clientHeight;
    if (S.view.mode === 0) { S.view.yaw -= dx * k; S.view.pitch = Math.max(-90, Math.min(90, S.view.pitch + dy * k)); }
    else if (S.view.mode === 1) { S.view.yaw -= dx * 0.3; S.view.planet = Math.max(0.3, Math.min(4, S.view.planet * (1 + dy * 0.003))); }
    S.view.yaw = ((S.view.yaw + 540) % 360) - 180; viewer.dirty = true;
  });
  const up = (e) => {
    if (last && S.view.mode === 2 && S.moved < 4) {
      // clic en vista plana: mirar a ese punto
      const r = cv.getBoundingClientRect(); const ca = r.width / r.height, ta = viewer.texAspect || 2;
      let sx = 1, sy = 1; if (ca > ta) sx = ca / ta; else sy = ta / ca;
      let tx = ((e.clientX - r.left) / r.width - 0.5) * sx * 1.04 + 0.5, ty = ((e.clientY - r.top) / r.height - 0.5) * sy * 1.04 + 0.5;
      const o = curOpts(); if (o.stereo === 1) ty = (ty * 2) % 1; if (o.stereo === 2) tx = (tx * 2) % 1;
      const cov = Core.coverage(o);
      if (tx >= 0 && tx <= 1 && ty >= 0 && ty <= 1) { S.view.yaw = tx * cov.h - cov.h / 2; S.view.pitch = cov.v / 2 + cov.off - ty * cov.v; viewer.dirty = true; }
    }
    last = null; S.dragging = false;
  };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', (e) => { e.preventDefault(); if (S.view.mode === 1) S.view.planet = Math.max(0.3, Math.min(4, S.view.planet * (1 + e.deltaY * 0.001))); else S.view.fov = Math.max(20, Math.min(140, S.view.fov * (1 + e.deltaY * 0.001))); viewer.dirty = true; }, { passive: false });
  cv.addEventListener('dblclick', () => { S.view.yaw = S.init.yaw; S.view.pitch = S.init.pitch; S.view.fov = 90; S.view.planet = 1.1; viewer.dirty = true; });
  $$('#segMode button').forEach(b => b.onclick = () => setMode(+b.dataset.m));
  $$('#segEye button').forEach(b => b.onclick = () => { S.view.eye = +b.dataset.e; $$('#segEye button').forEach(x => x.classList.toggle('on', x === b)); viewer.dirty = true; });
  $('#tGrid').onclick = () => { S.view.grid = !S.view.grid; $('#tGrid').classList.toggle('on', S.view.grid); viewer.dirty = true; };
  $('#tShot').onclick = shot;
  $('#tFull').onclick = () => { const el = $('#viewer'); document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen(); };
  $('#bSetView').onclick = setInitFromView;
  $('#bGoInit').onclick = () => { S.view.yaw = S.init.yaw; S.view.pitch = S.init.pitch; if (S.view.mode !== 0) setMode(0); viewer.dirty = true; };
  $('#bLookDown').onclick = lookDown;
}
function setMode(m) { S.view.mode = m; $$('#segMode button').forEach(x => x.classList.toggle('on', +x.dataset.m === m)); viewer.dirty = true; }
function lookDown() { setMode(0); S.view.pitch = -90; S.view.fov = 100; viewer.dirty = true; }
function setInitFromView() { setInit(Math.round(S.view.yaw), Math.round(S.view.pitch), 0); toast('Vista inicial fijada', 'Yaw ' + Math.round(S.view.yaw) + '° · pitch ' + Math.round(S.view.pitch) + '°', 'ok'); }
function setInit(y, p, r) { S.init = { yaw: y, pitch: p, roll: r }; $('#nYaw').value = y; $('#nPitch').value = p; $('#nRoll').value = r; S.view.yaw = y; S.view.pitch = p; viewer.dirty = true; }
function shot() {
  viewer.dirty = true; viewer.frame();
  $('#gl').toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = (S.src ? S.src.name.replace(/\.[^.]+$/, '') : 'wairua360') + '_vista.png'; a.click(); }, 'image/png');
}

// ---------------------------------------------------------------- transporte
function bindTransport() {
  const seek = $('#seek');
  $('#bPlay').onclick = togglePlay;
  $('#bStepF').onclick = () => step(1); $('#bStepB').onclick = () => step(-1);
  $('#bMute').onclick = () => { vid.muted = !vid.muted; updateMute(); };
  seek.oninput = () => { if (vid.duration) { vid.currentTime = seek.value / 1000 * vid.duration; } setRange(seek); };
  vid.addEventListener('timeupdate', () => { if (!vid.duration) return; seek.value = vid.currentTime / vid.duration * 1000; setRange(seek); $('#time').textContent = fmtTime(vid.currentTime) + ' / ' + fmtTime(vid.duration); });
  vid.addEventListener('seeked', () => { viewer.dirty = true; });
  vid.addEventListener('play', () => $('#icPlay').innerHTML = '<path d="M6 5h4v14H6zM14 5h4v14h-4z"/>');
  vid.addEventListener('pause', () => { $('#icPlay').innerHTML = '<path d="M7 5v14l12-7z"/>'; viewer.dirty = true; });
}
function togglePlay() { if (S.mediaKind !== 'video' || !S.media) return; vid.paused ? vid.play() : vid.pause(); }
function step(d) { if (S.mediaKind !== 'video') return; vid.pause(); const fps = (S.info && S.info.video && S.info.video.fps) || 30; vid.currentTime = Math.max(0, Math.min(vid.duration, vid.currentTime + d / fps)); }
function updateMute() { $('#muteX').style.display = vid.muted ? '' : 'none'; }

// ---------------------------------------------------------------- formato
const fmtSvg = {
  '360': '<rect x="14" y="3" width="56" height="28" rx="3" fill="none" stroke="currentColor"/><path d="M14 17h56M42 3v28" stroke="currentColor" opacity=".35"/>',
  '360tb': '<rect x="25" y="1" width="34" height="16" rx="2" fill="none" stroke="currentColor"/><rect x="25" y="17" width="34" height="16" rx="2" fill="none" stroke="currentColor" opacity=".55"/><text x="42" y="12" font-size="8" fill="currentColor" text-anchor="middle">I</text><text x="42" y="28" font-size="8" fill="currentColor" text-anchor="middle" opacity=".6">D</text>',
  '360lr': '<rect x="4" y="8" width="38" height="18" rx="2" fill="none" stroke="currentColor"/><rect x="42" y="8" width="38" height="18" rx="2" fill="none" stroke="currentColor" opacity=".55"/><text x="23" y="20" font-size="8" fill="currentColor" text-anchor="middle">I</text><text x="61" y="20" font-size="8" fill="currentColor" text-anchor="middle" opacity=".6">D</text>',
  '180': '<path d="M26 31V3h32v28" fill="none" stroke="currentColor"/><path d="M26 31a16 14 0 0 1 32 0" fill="none" stroke="currentColor" opacity=".35"/><rect x="26" y="3" width="32" height="28" rx="3" fill="none" stroke="currentColor"/>',
  'vr180': '<rect x="12" y="3" width="30" height="28" rx="3" fill="none" stroke="currentColor"/><rect x="42" y="3" width="30" height="28" rx="3" fill="none" stroke="currentColor" opacity=".55"/><circle cx="27" cy="17" r="9" fill="none" stroke="currentColor" opacity=".4"/><circle cx="57" cy="17" r="9" fill="none" stroke="currentColor" opacity=".3"/>',
  'custom': '<rect x="14" y="3" width="56" height="28" rx="3" fill="none" stroke="currentColor" stroke-dasharray="3 3" opacity=".5"/><rect x="26" y="9" width="32" height="16" rx="2" fill="none" stroke="currentColor"/>',
};
function buildFormats() {
  const box = $('#formats');
  for (const k of ['360', '360tb', '360lr', '180', 'vr180', 'custom']) {
    const f = FORMATS[k];
    const b = document.createElement('button'); b.className = 'fmt'; b.dataset.k = k;
    b.innerHTML = '<span class="sug">SUGERIDO</span><svg viewBox="0 0 84 34" style="color:' + (k === 'custom' ? 'var(--muted)' : 'var(--a1)') + '">' + fmtSvg[k] + '</svg><b>' + f.label + '</b><small>' + f.sub + '</small>';
    b.onclick = () => setFormat(k);
    box.appendChild(b);
  }
}
function setFormat(k, silent) {
  S.fmt = k;
  $$('.fmt').forEach(b => b.classList.toggle('on', b.dataset.k === k));
  $('#customBox').classList.toggle('hidden', k !== 'custom');
  const o = curOpts();
  const segEye = $('#segEye'); segEye.style.opacity = o.stereo ? 1 : .35; segEye.style.pointerEvents = o.stereo ? '' : 'none';
  const notes = {
    '360': 'Esfera completa. Lo más habitual en Insta360, GoPro Max, Ricoh Theta…',
    '360tb': 'Ojo izquierdo arriba, derecho abajo. Usado por Insta360 Pro, Kandao, Vuze.',
    '360lr': 'Ojo izquierdo a la izquierda. Poco habitual; algunos renders 3D.',
    '180': 'Media esfera frontal, sin 3D. Se declara como 180° × 180° recortado.',
    'vr180': 'Formato VR180 de YouTube / Meta: dos ojos de 180° lado a lado (Canon Dual Fisheye, Insta360 EVO, Calf…).',
    'custom': 'Declara que tu vídeo YA cubre solo ese campo (panorámicas parciales, cúpulas): no recorta nada, por eso un 360 completo se ve comprimido. Para ocultar una parte de un 360 usa el Taller.',
  };
  $('#fmtNote').textContent = notes[k];
  $('#bGoMask').classList.toggle('hidden', k !== 'custom');
  // sugerido
  const info = S.info; let sug = null;
  if (info && !info.error) { const w = info.video ? info.video.width : info.width, h = info.video ? info.video.height : info.height; if (w && h) sug = bestFormatFor(w, h); if (S.analysis && S.analysis.stereoGuess === 'lr' && Math.abs(w / h - 2) < 0.05) sug = 'vr180'; if (S.analysis && S.analysis.stereoGuess === 'tb') sug = '360tb'; }
  $$('.fmt').forEach(b => b.classList.toggle('suggest', b.dataset.k === sug && sug !== k));
  viewer.dirty = true;
  if (!silent) renderDiag();
  updateCmd();
}
function syncCustomUI() {
  const c = S.custom;
  $('#rH').value = c.hfov; $('#rV').value = c.vfov; $('#rO').value = c.voff;
  $('#oH').textContent = c.hfov + '°'; $('#oV').textContent = c.vfov + '°'; $('#oO').textContent = c.voff + '°';
  $$('#stereoChips .chip').forEach(x => x.classList.toggle('on', +x.dataset.s === c.stereo));
  ['#rH', '#rV', '#rO'].forEach(s => setRange($(s)));
}
function bindMeta() {
  buildFormats();
  ['rH', 'rV', 'rO'].forEach(id => $('#' + id).addEventListener('input', () => {
    S.custom.hfov = +$('#rH').value; S.custom.vfov = +$('#rV').value; S.custom.voff = +$('#rO').value; syncCustomUI(); viewer.dirty = true; renderDiag();
  }));
  $$('#stereoChips .chip').forEach(b => b.onclick = () => { S.custom.stereo = +b.dataset.s; syncCustomUI(); setFormat('custom'); });
  ['nYaw', 'nPitch', 'nRoll'].forEach(id => $('#' + id).addEventListener('change', () => { S.init = { yaw: +$('#nYaw').value || 0, pitch: Math.max(-90, Math.min(90, +$('#nPitch').value || 0)), roll: +$('#nRoll').value || 0 }; S.view.yaw = S.init.yaw; S.view.pitch = S.init.pitch; viewer.dirty = true; }));
  ['oSA', 'oFast', 'oV1', 'oV2'].forEach(id => $('#' + id).addEventListener('change', () => { renderDiag(); }));
  $('#bInject').onclick = () => injectCurrent(false);
  $('#bStrip').onclick = () => injectCurrent(true);
  $('#bBatch').onclick = runBatch;
}

// ---------------------------------------------------------------- inyección y guardado
function outName(name, strip) {
  const base = name.replace(/\.[^.]+$/, ''), ext = (name.match(/\.[^.]+$/) || ['.mp4'])[0].replace(/\.(insv|m4v)$/i, '.mp4');
  let suf = $('#oSuffix').value.trim();
  if (strip) suf = '_plano';
  else if (!suf || suf === 'auto') suf = { '360': '_360', '360tb': '_360_3D_TB', '360lr': '_360_3D_LR', '180': '_180', 'vr180': '_VR180', 'custom': '_360custom' }[S.fmt];
  return base.replace(/_(360|180|VR180|360_3D_TB|360_3D_LR|360custom|plano)$/, '') + suf + ext;
}
function setProg(id, p) { const el = $(id); el.classList.toggle('on', p !== null); el.firstElementChild.style.width = ((p || 0) * 100).toFixed(1) + '%'; }

async function writePlan(src, plan, name, dirHandle) {
  // Escritorio + ruta: el servidor ensambla
  if (src.path && S.backend) {
    let dst;
    if (dirHandle && dirHandle.dir) dst = dirHandle.dir + (dirHandle.dir.endsWith('\\') ? '' : '\\') + name;
    else { const r = await api('/api/save', { name, ext: name.split('.').pop() }); if (!r.path) return null; dst = r.path; }
    if (dst.toLowerCase() === src.path.toLowerCase()) throw new Error('Elige un nombre distinto del original.');
    const parts = plan.parts.map(p => p.data ? { d: b64(p.data) } : { s: p.src[0], e: p.src[1] });
    const j = await api('/api/write', { src: src.path, dst, parts });
    await pollJob(j.id, (st) => setProg('#prog', st.total ? st.done / st.total : 0));
    return { path: j.dst, name: j.dst.split(/[\\/]/).pop() };
  }
  // Navegador: File System Access o descarga
  if (window.showSaveFilePicker || dirHandle) {
    let h;
    if (dirHandle) h = await dirHandle.getFileHandle(name, { create: true });
    else {
      try { h = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: 'Vídeo / imagen', accept: name.endsWith('.jpg') || name.endsWith('.jpeg') ? { 'image/jpeg': ['.jpg', '.jpeg'] } : { 'video/mp4': ['.mp4', '.mov', '.m4v'] } }] }); }
      catch (e) { if (e.name === 'AbortError') return null; throw e; }
    }
    const w = await h.createWritable(); let done = 0; const total = plan.size;
    for (const p of plan.parts) {
      if (p.data) { await w.write(p.data); done += p.data.length; setProg('#prog', done / total); continue; }
      const CH = 64 * 1024 * 1024;
      for (let a = p.src[0]; a < p.src[1]; a += CH) { const b = Math.min(p.src[1], a + CH); await w.write(src.file.slice(a, b)); done += b - a; setProg('#prog', done / total); }
    }
    await w.close();
    return { handle: h, name: h.name };
  }
  const blob = new Blob(plan.parts.map(p => p.data ? p.data : src.file.slice(p.src[0], p.src[1])));
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return { name, download: true };
}

async function verifyOutput(res) {
  try {
    let src;
    if (res.path) { const st = await api('/api/stat', { path: res.path }); src = pathSource(st); }
    else if (res.handle) src = fileSource(await res.handle.getFile());
    else return null;
    const info = await Core.analyze(src);
    return { src, info, ok: !!(info.v1 || info.v2 || info.gpano) };
  } catch (e) { return null; }
}

async function injectCurrent(strip) {
  if (!S.src || !S.info || S.busy) return;
  S.busy = true; $('#bInject').disabled = true; setProg('#prog', 0);
  const t0 = performance.now();
  try {
    const opts = Object.assign(curOpts(), { strip });
    const plan = await Core.plan(S.src, S.info, opts);
    const res = await writePlan(S.src, plan, outName(S.src.name, strip));
    if (!res) { log('Guardado cancelado.'); return; }
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    const item = S.queue[S.cur]; if (item) { item.status = 'hecho'; renderQueue(); }
    const ver = await verifyOutput(res);
    const okTxt = strip ? 'Metadatos eliminados.' : (ver ? (ver.ok ? 'Verificado: el archivo de salida contiene los metadatos.' : 'Atención: no se pudieron verificar los metadatos.') : 'Descarga iniciada.');
    log('Guardado ' + res.name + ' en ' + secs + ' s' + (plan.report.length ? ' · ' + plan.report.join(' · ') : ''));
    const acts = [];
    if (res.path) acts.push(['Mostrar en carpeta', () => api('/api/reveal', { path: res.path }).catch(() => {})]);
    if (ver) acts.push(['Abrir resultado', () => addToQueue([ver.src])]);
    toast('✓ ' + res.name, okTxt + ' ' + (plan.report.length ? plan.report.join('. ') + '.' : ''), 'ok', acts);
  } catch (e) {
    console.error(e); toast('No se pudo guardar', e.message, 'err'); log('Error: ' + e.message);
  } finally { S.busy = false; $('#bInject').disabled = false; setTimeout(() => setProg('#prog', null), 800); }
}

async function runBatch() {
  if (S.queue.length < 2 || S.busy) return;
  const opts = curOpts();
  let dir = null;
  const usePath = S.queue.every(q => q.src.path) && S.backend;
  try {
    if (usePath) { const r = await api('/api/folder', {}); if (!r.path) return; dir = { dir: r.path }; }
    else if (window.showDirectoryPicker) dir = await window.showDirectoryPicker({ mode: 'readwrite' });
  } catch (e) { return; }
  S.busy = true; renderQueue();
  let ok = 0, fail = 0;
  for (let i = 0; i < S.queue.length; i++) {
    const it = S.queue[i]; it.status = 'procesando…'; renderQueue();
    try {
      const info = await Core.analyze(it.src);
      if (info.unsupported) throw new Error('formato no compatible');
      const plan = await Core.plan(it.src, info, opts);
      await writePlan(it.src, plan, outName(it.src.name, false), dir);
      it.status = 'hecho'; ok++;
    } catch (e) { it.status = 'error'; fail++; console.error(e); }
    renderQueue();
  }
  S.busy = false; renderQueue(); setProg('#prog', null);
  toast('Cola terminada', ok + ' archivo(s) correctos' + (fail ? ', ' + fail + ' con error' : '') + '. Se aplicó el formato ' + (S.fmt === 'custom' ? 'personalizado' : FORMATS[S.fmt].label + ' ' + FORMATS[S.fmt].sub) + ' a todos.', fail ? 'err' : 'ok');
}

async function pollJob(id, onProg) {
  for (;;) {
    const st = await api('/api/job?id=' + id);
    if (onProg) onProg(st);
    if (st.state === 'done') return st;
    if (st.state === 'error') throw new Error(st.error || 'Error en el proceso');
    if (st.state === 'cancelled') throw new Error('Cancelado');
    await new Promise(r => setTimeout(r, 400));
  }
}

// ---------------------------------------------------------------- Taller (FFmpeg)
function showTab(t) {
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  $('#tabMeta').classList.toggle('hidden', t !== 'meta'); $('#tabShop').classList.toggle('hidden', t !== 'shop');
  if (t === 'shop') updateCmd();
}
function updateShopGate() {
  const msg = $('#shopGateMsg'); let m;
  const can = canRun(); const noFf = S.backend && !S.backend.ffmpeg;
  if (!S.backend) m = 'Estás en modo navegador: el Taller genera el comando FFmpeg y la capa PNG para que lo ejecutes tú. Abre <b>WAIRUA 360 Studio.exe</b> para procesarlo con un clic.';
  else if (noFf) m = S.installing ? '<b>Instalando FFmpeg…</b> Sigue la ventana negra de Windows. El programa lo detectará solo al terminar, sin reiniciar.' : 'Para recodificar hace falta <b>FFmpeg</b> (gratuito). Pulsa <b>Instalar FFmpeg</b>: se instala con el gestor de Windows (winget) y el programa lo detecta solo.';
  else m = 'Recodifica con FFmpeg para ocultar zonas, tapar el punto ciego, corregir medidas, fotogramas o recortar. Al terminar se inyectan los metadatos automáticamente.';
  msg.innerHTML = m;
  const run = $('#bRun');
  run.querySelector('span').textContent = noFf ? (S.installing ? 'Esperando a FFmpeg…' : 'Instalar FFmpeg') : 'Procesar con FFmpeg';
  run.disabled = noFf ? !!S.installing : (!can || S.busy);
  $('#bLocate').classList.toggle('hidden', !noFf);
  $('#bPatchPng').disabled = !(S.info && !S.info.error);
}
async function installFf() {
  try { await api('/api/install-ffmpeg', {}); } catch (e) { return toast('No se pudo lanzar el instalador', e.message + ' · Puedes descargar ffmpeg.exe y usar «Localizar ffmpeg.exe».', 'err'); }
  S.installing = true; updateShopGate();
  toast('Instalando FFmpeg', 'Se ha abierto una ventana de Windows con el instalador. No cierres WAIRUA 360 Studio.');
  const t0 = Date.now();
  const tick = async () => {
    try { const i = await api('/api/info'); if (i.ffmpeg) { S.backend = i; S.installing = false; onFfReady(); return; } } catch (e) {}
    if (Date.now() - t0 < 15 * 60e3) setTimeout(tick, 4000); else { S.installing = false; updateShopGate(); }
  };
  setTimeout(tick, 4000);
}
function onFfReady() {
  $('#pFfmpeg').classList.remove('warn'); $('#pFfmpeg').classList.add('on'); $('#pFfmpeg span').textContent = 'FFmpeg listo';
  toast('✓ FFmpeg detectado', S.backend.ffmpeg, 'ok');
  updateShopGate(); fillEncoders(S.backend);
  const retry = async () => { try { const i = await api('/api/info'); if (i.encodersReady) { S.backend = i; fillEncoders(i); } else setTimeout(retry, 3000); } catch (e) {} };
  setTimeout(retry, 3000);
}
function canRun() { return !!(S.backend && S.backend.ffmpeg && S.src && S.info && !S.info.error && S.info.kind !== 'image'); }
function targetSize() {
  const v = S.info && S.info.video; if (!v) return null;
  const sel = $('#sRes').value; const ev = (x) => Math.max(2, Math.round(x / 2) * 2);
  if (sel === 'keep') return null;
  if (sel === 'custom') return [ev(+$('#nW').value), ev(+$('#nH').value)];
  if (sel === 'fix') { const exp = expectedRatio(curOpts()); let W = ev(v.width), H = ev(W / exp); if (W > 8192) { W = 8192; H = ev(W / exp); } return [W, H]; }
  let [W, H] = sel.split('x').map(Number);
  const exp = expectedRatio(curOpts()); if (Math.abs(W / H - exp) > 0.01) H = ev(W / exp);
  return [W, H];
}
const cropOn = () => S.mask.on && S.mask.mode === 'crop' && cropAllowed();
function buildFfmpeg() {
  const info = S.info; if (!info || info.error || info.kind === 'image') return null;
  const v = info.video || {};
  const inName = S.src ? (S.src.path || S.src.name) : 'entrada.mp4';
  const args = ['-y', '-hide_banner'];
  const tIn = +$('#tIn').value || 0, tOut = +$('#tOut').value || 0;
  if (tIn > 0) args.push('-ss', tIn.toFixed(3));
  if (tOut > 0 && tOut < (info.seconds || 1e9) - 0.05) args.push('-to', tOut.toFixed(3));
  args.push('-i', inName);
  let codec = $('#sCodec').value;
  const size = targetSize() || [v.width, v.height];
  const fpsSel = $('#sFps').value; const n = S.nadir, m = S.mask, o = curOpts();
  const needOverlay = (n.on && n.mode !== 'blur') || (m.on && m.mode === 'fill');
  const blur = n.on && n.mode === 'blur';
  const crop = cropOn();
  const filtering = needOverlay || blur || crop || targetSize() || (fpsSel !== 'keep' && fpsSel !== 'cfr');
  if (codec === 'copy' && filtering) codec = 'hevc';
  if (needOverlay) args.push('-i', '{CAPA}');
  let fc = null;
  if (codec !== 'copy') {
    const pre = [];
    if (fpsSel !== 'keep' && fpsSel !== 'cfr') pre.push('fps=' + ({ '23.976': '24000/1001', '29.97': '30000/1001' }[fpsSel] || fpsSel));
    if (targetSize()) pre.push('scale=' + size[0] + ':' + size[1] + ':flags=lanczos');
    const parts = ['[0:v]' + (pre.length ? pre.join(',') : 'null') + '[s0]'];
    let cur = '[s0]';
    if (blur) {
      const frac = (n.size / o.vfov) / (o.stereo === 1 ? 2 : 1);
      if (o.stereo === 1) parts.push(cur + 'split=3[m][t][u]', '[t]crop=iw:ih*' + frac.toFixed(4) + ':0:ih/2-ih*' + frac.toFixed(4) + ',boxblur=30:4[tb]', '[u]crop=iw:ih*' + frac.toFixed(4) + ':0:ih-ih*' + frac.toFixed(4) + ',boxblur=30:4[ub]', '[m][tb]overlay=0:H/2-h[m2]', '[m2][ub]overlay=0:H-h[s1]');
      else parts.push(cur + 'split=2[m][t]', '[t]crop=iw:ih*' + frac.toFixed(4) + ':0:ih-ih*' + frac.toFixed(4) + ',boxblur=30:4[tb]', '[m][tb]overlay=0:H-h[s1]');
      cur = '[s1]';
    }
    if (needOverlay) { parts.push(cur + '[1:v]overlay=0:0:format=auto[s2]'); cur = '[s2]'; }
    const post = [];
    if (crop) {
      if (m.c) post.push('v360=e:e:yaw=' + m.c + ':interp=cubic');
      post.push('crop=w=floor(iw*' + (m.h / 360).toFixed(5) + '/2)*2:h=floor(ih*' + ((m.top - m.bot) / 180).toFixed(5) + '/2)*2:x=floor((iw-ow)/4)*2:y=floor(ih*' + ((90 - m.top) / 180).toFixed(5) + '/2)*2');
    }
    parts.push(cur + (post.length ? post.join(',') : 'null') + '[v]');
    fc = parts.join(';');
    args.push('-filter_complex', fc, '-map', '[v]', '-map', '0:a?');
    const q = +$('#rQ').value, enc = $('#sEnc').value, hevc = codec === 'hevc';
    if (enc === 'nvenc') args.push('-c:v', hevc ? 'hevc_nvenc' : 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', String(q + 1), '-b:v', '0');
    else if (enc === 'qsv') args.push('-c:v', hevc ? 'hevc_qsv' : 'h264_qsv', '-global_quality', String(q + 2));
    else if (enc === 'amf') args.push('-c:v', hevc ? 'hevc_amf' : 'h264_amf', '-rc', 'cqp', '-qp_i', String(q), '-qp_p', String(q + 2));
    else args.push('-c:v', hevc ? 'libx265' : 'libx264', '-preset', 'medium', '-crf', String(q));
    if (hevc) args.push('-tag:v', 'hvc1');
    args.push('-pix_fmt', 'yuv420p');
    if (fpsSel === 'cfr') args.push('-fps_mode', 'cfr');
    args.push('-c:a', 'copy');
  } else args.push('-map', '0:v:0', '-map', '0:a?', '-c', 'copy');
  args.push('-map_metadata', '0', '-movflags', '+faststart', '{SALIDA}');
  return { args, size, needOverlay, fc, forcedCodec: codec !== $('#sCodec').value };
}
// Metadatos a inyectar tras el Taller
function postOpts() {
  const o = curOpts(), m = S.mask;
  if (cropOn()) return Object.assign({}, o, { hfov: m.h, vfov: m.top - m.bot, voff: (m.top + m.bot) / 2, yaw: 0, pitch: 0, roll: 0 });
  if (m.on && !o.yaw && m.c) return Object.assign({}, o, { yaw: m.c });
  return o;
}
function quote(a) { return /[\s"'();|&<>]/.test(a) ? '"' + a.replace(/"/g, '\\"') + '"' : a; }
function updateCmd() {
  const b = buildFfmpeg();
  $('#cmd').textContent = b ? 'ffmpeg ' + b.args.map(quote).join(' ') : '—';
  updateShopGate();
  const q = +$('#rQ').value; $('#oQ').textContent = (q <= 16 ? 'Máxima' : q <= 20 ? 'Alta' : q <= 25 ? 'Media' : 'Ligera') + ' · ' + q;
}
function onResChange() { $('#resCustom').classList.toggle('hidden', $('#sRes').value !== 'custom'); updateCmd(); }

// parche del nadir: logo por defecto y generación del PNG equirectangular
// ---------- logos de marca y fondos ----------
const ASSETS = {};
function loadImg(src) { return new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; }); }
async function loadAssets() {
  const A = window.WAIRUA_ASSETS || {};
  [ASSETS.full, ASSETS.dark, ASSETS.mark] = await Promise.all([loadImg(A.full), loadImg(A.dark), loadImg(A.mark)]);
  try { const d = localStorage.getItem('wairua360.logo'); if (d) S.nadir.custom = await loadImg(d); } catch (e) {}
}
function logoForPreset() {
  const n = S.nadir;
  if (n.preset === 'custom' && n.custom) return n.custom;
  if (n.preset === 'dark') return ASSETS.dark;
  if (n.preset === 'mark') return ASSETS.mark;
  return ASSETS.full;
}
let logoCanvas = null;
function refreshLogo() {
  const c = document.createElement('canvas'); c.width = c.height = 1024; const g = c.getContext('2d');
  g.fillStyle = S.nadir.color; g.beginPath(); g.arc(512, 512, 512, 0, Math.PI * 2); g.fill();
  const im = logoForPreset();
  if (im) {
    g.save(); g.beginPath(); g.arc(512, 512, 506, 0, Math.PI * 2); g.clip();
    const box = S.nadir.preset === 'custom' ? 780 : 660;
    const k = Math.min(box / im.width, box / im.height); const w = im.width * k, h = im.height * k;
    g.drawImage(im, 512 - w / 2, 512 - h / 2, w, h); g.restore();
  }
  logoCanvas = c; viewer.setLogo(c);
  $('#logoPrev').style.backgroundImage = 'url(' + c.toDataURL('image/png') + ')';
}
function onNadir() {
  S.nadir.on = $('#nOn').checked; S.nadir.size = +$('#rNs').value; S.nadir.rot = +$('#rNr').value;
  $('#oNs').textContent = S.nadir.size + '°'; $('#oNr').textContent = S.nadir.rot + '°';
  setRange($('#rNs')); setRange($('#rNr'));
  viewer.dirty = true; updateCmd(); renderDiag();
}

// PRNG con semilla: el fondo de la vista previa y el exportado son idénticos
function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function makeBackground(W, H) {
  const m = S.mask; const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  const k = W / 2048;
  if (m.bg === 'black') { g.fillStyle = '#000'; g.fillRect(0, 0, W, H); return c; }
  if (m.bg === 'color') { g.fillStyle = m.color; g.fillRect(0, 0, W, H); return c; }
  if (m.bg === 'image' && m.img) { g.drawImage(m.img, 0, 0, W, H); return c; }
  if (m.bg === 'logos') {
    g.fillStyle = m.color; g.fillRect(0, 0, W, H);
    const im = ASSETS.mark; if (!im) return c;
    const rows = 14; g.globalAlpha = 0.5;
    for (let r = 0; r < rows; r++) {
      const lat = 90 - (r + 0.5) * 180 / rows; const cl = Math.cos(lat * DEG); if (cl < 0.12) continue;
      const n = Math.max(3, Math.round(28 * cl)); const lw = W / 28 * 0.55, lh = lw * im.height / im.width;
      const y = (r + 0.5) * H / rows;
      for (let i = 0; i < n; i++) { const x = ((i + (r % 2) * 0.5) / n) * W; const sw = lw / cl; g.drawImage(im, x - sw / 2, y - lh / 2, sw, lh); }
    }
    g.globalAlpha = 1; return c;
  }
  // universo
  const R = rng(20251203);
  const sky = g.createLinearGradient(0, 0, 0, H); sky.addColorStop(0, '#02030a'); sky.addColorStop(.5, '#050a1c'); sky.addColorStop(1, '#02030a');
  g.fillStyle = sky; g.fillRect(0, 0, W, H);
  const neb = [['rgba(47,111,214,', .22], ['rgba(0,163,224,', .16], ['rgba(120,60,200,', .16], ['rgba(31,209,232,', .10], ['rgba(200,70,160,', .08]];
  for (let i = 0; i < 9; i++) {
    const [col, a] = neb[i % neb.length]; const x = R() * W, y = H * (0.25 + R() * 0.5), r = (180 + R() * 380) * k;
    for (const dx of [-W, 0, W]) { const gr = g.createRadialGradient(x + dx, y, 0, x + dx, y, r); gr.addColorStop(0, col + a + ')'); gr.addColorStop(1, col + '0)'); g.fillStyle = gr; g.save(); g.translate(x + dx, y); g.scale(1.8, 1); g.translate(-(x + dx), -y); g.fillRect(x + dx - r, y - r, 2 * r, 2 * r); g.restore(); }
  }
  // banda de la Vía Láctea
  for (let i = 0; i < 9000 * k * k; i++) {
    const lon = R() * Math.PI * 2 - Math.PI; const lat = 0.45 * Math.sin(lon + 0.6) + (R() + R() + R() - 1.5) * 0.12;
    const x = (lon / (Math.PI * 2) + 0.5) * W, y = (0.5 - lat / Math.PI) * H;
    g.fillStyle = 'rgba(200,215,255,' + (0.08 + R() * 0.25) + ')'; g.fillRect(x, y, 1.1 * k / Math.max(.2, Math.cos(lat)), 1.1 * k);
  }
  const N = 7000 * k * k;
  for (let i = 0; i < N; i++) {
    const lat = Math.asin(2 * R() - 1), lon = R() * 2 * Math.PI - Math.PI;
    const x = (lon / (2 * Math.PI) + 0.5) * W, y = (0.5 - lat / Math.PI) * H;
    const b = Math.pow(R(), 3); const rad = (0.32 + b * 1.05) * k; const cl = Math.max(0.15, Math.cos(lat));
    const tint = R(); const col = tint < .15 ? '255,210,170' : tint < .3 ? '170,200,255' : '235,240,255';
    if (b > 0.78) { const gr = g.createRadialGradient(x, y, 0, x, y, rad * 4); gr.addColorStop(0, 'rgba(' + col + ',0.3)'); gr.addColorStop(1, 'rgba(' + col + ',0)'); g.fillStyle = gr; g.beginPath(); g.ellipse(x, y, rad * 4 / cl, rad * 4, 0, 0, Math.PI * 2); g.fill(); }
    g.fillStyle = 'rgba(' + col + ',' + (0.45 + b * 0.55) + ')'; g.beginPath(); g.ellipse(x, y, rad / cl, rad, 0, 0, Math.PI * 2); g.fill();
  }
  return c;
}
function refreshBg() { const w = Math.min(4096, viewer.maxTex || 4096); viewer.setBg(makeBackground(w, w / 2)); }

function cropAllowed() { const o = curOpts(); return o.stereo === 0 && o.hfov >= 360 && o.vfov >= 180; }
function onMask() {
  const m = S.mask;
  m.on = $('#mOn').checked; m.h = +$('#rMH').value; m.c = +$('#rMC').value; m.top = +$('#rMT').value; m.bot = +$('#rMB').value; m.feather = +$('#rMF').value;
  if (m.top - m.bot < 20) { m.bot = m.top - 20; $('#rMB').value = m.bot; }
  $('#oMH').textContent = m.h + '°'; $('#oMC').textContent = m.c + '°'; $('#oMT').textContent = m.top + '°'; $('#oMB').textContent = m.bot + '°'; $('#oMF').textContent = m.feather + '°';
  ['#rMH', '#rMC', '#rMT', '#rMB', '#rMF'].forEach(x => setRange($(x)));
  if (m.mode === 'crop' && !cropAllowed()) { m.mode = 'fill'; $$('#mModes .chip').forEach(x => x.classList.toggle('on', x.dataset.m === 'fill')); toast('Recorte real solo en 360° mono', 'Para material 3D o ya recortado se usa «Rellenar con fondo».'); }
  $('#mBgBox').style.opacity = m.mode === 'crop' ? .35 : 1;
  $('#mModeNote').textContent = m.mode === 'crop'
    ? 'Se elimina la zona oculta del archivo (más ligero) y se declara como panorámica de ' + m.h + '° × ' + (m.top - m.bot) + '°. Los visores muestran esa zona vacía.'
    : 'El vídeo sigue siendo 360°: la zona oculta se sustituye por el fondo elegido.';
  viewer.dirty = true; updateCmd(); renderDiag();
}

const sstep = (a, b, x) => { if (a > b) return 1 - sstep(b, a, x); const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// Capa RGBA a tamaño de salida: zona oculta con fondo + parche del nadir
function buildLayer(W, H, withNadir) {
  const o = curOpts(); const cov = Core.coverage(o); const n = S.nadir, m = S.mask;
  const useMask = m.on && m.mode === 'fill';
  const useNadir = withNadir && n.on && n.mode !== 'blur';
  const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  const out = g.createImageData(W, H); const d = out.data;
  const eyes = o.stereo === 1 ? [[0, 0, W, H / 2]] .concat([[0, H / 2, W, H / 2]]) : o.stereo === 2 ? [[0, 0, W / 2, H], [W / 2, 0, W / 2, H]] : [[0, 0, W, H]];
  let bgD = null, bW = 0, bH = 0;
  if (useMask) { bW = Math.min(8192, Math.round((eyes[0][2]) * 360 / cov.h / 2) * 2); bH = bW / 2; bgD = makeBackground(bW, bH).getContext('2d').getImageData(0, 0, bW, bH).data; }
  const L = useNadir ? logoCanvas.getContext('2d').getImageData(0, 0, 1024, 1024).data : null;
  const col = hexRgb(n.color); const R = n.size * DEG, rot = n.rot * DEG;
  const f = Math.max(m.feather, 0.1) * DEG, mh = m.h * DEG, mc = m.c * DEG, mt = m.top * DEG, mb = m.bot * DEG;
  for (const [ex, ey, ew, eh] of eyes) {
    const lons = new Float64Array(ew), colVis = new Float64Array(ew), bx = new Int32Array(ew);
    for (let x = 0; x < ew; x++) {
      const lon = ((x + 0.5) / ew * cov.h - cov.h / 2) * DEG; lons[x] = lon;
      let v = 1; if (useMask && m.h < 360) { const dl = Math.abs(((lon - mc + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI); v = sstep(mh / 2 + f / 2, mh / 2 - f / 2, dl); }
      colVis[x] = v; bx[x] = Math.min(bW - 1, Math.max(0, ((lon / (2 * Math.PI) + 0.5) * bW) | 0));
    }
    for (let y = 0; y < eh; y++) {
      const lat = (cov.v / 2 + cov.off - (y + 0.5) / eh * cov.v) * DEG;
      const rowVis = useMask ? sstep(mt + f / 2, mt - f / 2, lat) * sstep(mb - f / 2, mb + f / 2, lat) : 1;
      const rr = (lat + Math.PI / 2) / R; const inNadir = useNadir && rr < 1;
      if (!inNadir && rowVis >= 1 && (!useMask || m.h >= 360)) continue;
      const by = Math.min(bH - 1, Math.max(0, ((0.5 - lat / Math.PI) * bH) | 0));
      const edge = inNadir ? Math.min(1, (1 - rr) / 0.06) : 0;
      for (let x = 0; x < ew; x++) {
        let a = 0, r = 0, gg = 0, b = 0;
        if (useMask) { const vis = colVis[x] * rowVis; if (vis < 1) { const bi = (by * bW + bx[x]) * 4; r = bgD[bi]; gg = bgD[bi + 1]; b = bgD[bi + 2]; a = 1 - vis; } }
        if (inNadir) {
          const lon = lons[x]; let pr = col[0], pg = col[1], pb = col[2];
          if (n.mode === 'logo') {
            const u = Math.sin(lon + rot) * rr * 0.5 + 0.5, v = 0.5 - Math.cos(lon + rot) * rr * 0.5;
            const li = ((Math.min(1023, v * 1024 | 0)) * 1024 + Math.min(1023, u * 1024 | 0)) * 4; const la = L[li + 3] / 255;
            pr = L[li] * la + col[0] * (1 - la); pg = L[li + 1] * la + col[1] * (1 - la); pb = L[li + 2] * la + col[2] * (1 - la);
          }
          const na = edge + a * (1 - edge);
          if (na > 0) { r = (pr * edge + r * a * (1 - edge)) / na; gg = (pg * edge + gg * a * (1 - edge)) / na; b = (pb * edge + b * a * (1 - edge)) / na; }
          a = na;
        }
        if (a <= 0) continue;
        const i = (((ey + y) | 0) * W + ((ex + x) | 0)) * 4;
        d[i] = r; d[i + 1] = gg; d[i + 2] = b; d[i + 3] = a * 255;
      }
    }
  }
  g.putImageData(out, 0, 0);
  return c;
}
async function layerB64(W, H, withNadir) { const c = buildLayer(W, H, withNadir); const blob = await new Promise(r => c.toBlob(r, 'image/png')); return b64(new Uint8Array(await blob.arrayBuffer())); }

// Un archivo arrastrado no trae ruta: se localiza en disco (nombre + tamaño) o se pide al usuario.
async function ensurePath() {
  const src = S.src; log('Localizando ' + src.name + ' en tu equipo…');
  let meta = null;
  try { const r = await api('/api/resolve', { name: src.name, size: src.size }); if (r.path) meta = r; } catch (e) {}
  if (!meta) {
    toast('Indica dónde está el vídeo', 'Al arrastrarlo, Windows no da su ubicación. Selecciona «' + src.name + '» en la ventana que se abre.');
    try { const r = await api('/api/open', { kind: 'video' }); const f = (r.files || [])[0]; if (f) meta = f; } catch (e) {}
    if (!meta) { log('Cancelado.'); return false; }
    if (meta.size !== src.size) toast('Archivo distinto', 'Has elegido otro archivo; se procesará ese.', '');
  }
  const ps = pathSource(meta); ps.url = null;
  const it = S.queue[S.cur]; if (it) it.src = ps;
  S.src = ps; if (meta.size !== src.size) { await loadSource(ps); } 
  log('Archivo localizado: ' + meta.path);
  return true;
}
async function runFfmpeg() {
  if (S.backend && !S.backend.ffmpeg) return installFf();
  if (!canRun() || S.busy) return;
  if (!S.src.path && !(await ensurePath())) return;
  const b = buildFfmpeg(); if (!b) return;
  const name = S.src.name.replace(/\.[^.]+$/, '') + '_taller.mp4';
  let dst;
  try { const r = await api('/api/save', { name, ext: 'mp4' }); if (!r.path) return; dst = r.path; } catch (e) { return toast('Error', e.message, 'err'); }
  if (dst.toLowerCase() === S.src.path.toLowerCase()) return toast('Elige otro nombre', 'No se puede sobrescribir el archivo de entrada.', 'err');
  S.busy = true; $('#bRun').disabled = true; $('#bCancel').disabled = false; setProg('#prog2', 0);
  try {
    log('Preparando capa…');
    const overlay = b.needOverlay ? await layerB64(b.size[0], b.size[1], true) : null;
    const tIn = +$('#tIn').value || 0, tOut = +$('#tOut').value || 0;
    const dur = (tOut > 0 ? tOut : (S.info.seconds || 0)) - tIn;
    const j = await api('/api/ffmpeg', { args: b.args, output: dst, input: S.src.path, overlay });
    S.job = j.id; log('FFmpeg trabajando…');
    await pollJob(j.id, (s) => { if (dur > 0 && s.outTime) { setProg('#prog2', Math.min(1, s.outTime / dur)); log('FFmpeg ' + Math.round(Math.min(1, s.outTime / dur) * 100) + ' % · ' + (s.speed || '') + ' · ' + (s.fps ? s.fps + ' fps' : '')); } });
    setProg('#prog2', 1);
    const meta = await api('/api/stat', { path: dst });
    const nsrc = pathSource(meta);
    if ($('#oAuto').checked) {
      const info = await Core.analyze(nsrc);
      const plan = await Core.plan(nsrc, info, postOpts());
      const suf = cropOn() ? '_' + S.mask.h + 'grados' : outName('x.mp4', false).replace(/^x/, '').replace(/\.mp4$/, '');
      const final = dst.replace(/\.[^.\\/]+$/i, '') + suf + '.mp4';
      const parts = plan.parts.map(p => p.data ? { d: b64(p.data) } : { s: p.src[0], e: p.src[1] });
      const w = await api('/api/write', { src: dst, dst: final, parts, removeSrc: true });
      await pollJob(w.id);
      const fm = await api('/api/stat', { path: w.dst });
      toast('✓ Taller terminado', 'Recodificado e inyectado: ' + fm.name, 'ok', [['Mostrar en carpeta', () => api('/api/reveal', { path: w.dst })], ['Abrir resultado', () => addToQueue([pathSource(fm)])]]);
    } else toast('✓ Taller terminado', meta.name, 'ok', [['Mostrar en carpeta', () => api('/api/reveal', { path: dst })], ['Abrir resultado', () => addToQueue([nsrc])]]);
    log('Taller terminado.');
  } catch (e) { toast('FFmpeg falló', e.message.slice(-400), 'err'); log('Error FFmpeg: ' + e.message.slice(-200)); }
  finally { S.busy = false; S.job = null; $('#bCancel').disabled = true; updateShopGate(); setTimeout(() => setProg('#prog2', null), 1000); }
}

function bindShop() {
  $$('#tabs button').forEach(b => b.onclick = () => showTab(b.dataset.t));
  $('#nOn').onchange = onNadir; $('#rNs').oninput = onNadir; $('#rNr').oninput = onNadir;
  $$('#nModes .chip').forEach(b => b.onclick = () => { S.nadir.mode = b.dataset.n; $$('#nModes .chip').forEach(x => x.classList.toggle('on', x === b)); if (!$('#nOn').checked) $('#nOn').checked = true; onNadir(); });
  const setPreset = (p) => {
    if (p === 'custom' && !S.nadir.custom) return $('#logoIn').click();
    S.nadir.preset = p; $$('#nLogos .chip').forEach(x => x.classList.toggle('on', x.dataset.l === p));
    if (p === 'dark') { S.nadir.color = '#0a0f18'; } else if (p === 'light' || p === 'mark') { S.nadir.color = '#ffffff'; }
    $('#nColor').value = S.nadir.color; refreshLogo();
    if (!$('#nOn').checked) { $('#nOn').checked = true; onNadir(); }
  };
  $$('#nLogos .chip').forEach(b => b.onclick = () => setPreset(b.dataset.l));
  $('#nColor').oninput = () => { S.nadir.color = $('#nColor').value; refreshLogo(); };
  $('#bLogo').onclick = () => $('#logoIn').click();
  $('#logoIn').onchange = () => {
    const f = $('#logoIn').files[0]; if (!f) return; const im = new Image();
    im.onload = () => {
      S.nadir.custom = im; setPreset('custom');
      try { const c = document.createElement('canvas'); const k = Math.min(1, 1024 / Math.max(im.width, im.height)); c.width = im.width * k; c.height = im.height * k; c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); localStorage.setItem('wairua360.logo', c.toDataURL('image/png')); } catch (e) {}
    };
    im.src = URL.createObjectURL(f); $('#logoIn').value = '';
  };
  // ocultar zona
  ['mOn'].forEach(id => $('#' + id).onchange = onMask);
  ['rMH', 'rMC', 'rMT', 'rMB', 'rMF'].forEach(id => $('#' + id).oninput = () => { if (!$('#mOn').checked) $('#mOn').checked = true; onMask(); });
  $$('#tabShop .chip[data-h]').forEach(b => b.onclick = () => { $('#rMH').value = b.dataset.h; $('#mOn').checked = true; onMask(); });
  $$('#mModes .chip').forEach(b => b.onclick = () => { S.mask.mode = b.dataset.m; $$('#mModes .chip').forEach(x => x.classList.toggle('on', x === b)); $('#mOn').checked = true; onMask(); });
  $('#bMCview').onclick = () => { $('#rMC').value = Math.round(S.view.yaw); $('#mOn').checked = true; onMask(); };
  $$('#mBgs .chip').forEach(b => b.onclick = () => {
    if (b.dataset.b === 'image' && !S.mask.img) return $('#bgIn').click();
    S.mask.bg = b.dataset.b; $$('#mBgs .chip').forEach(x => x.classList.toggle('on', x === b)); refreshBg(); if (!$('#mOn').checked) { $('#mOn').checked = true; onMask(); }
  });
  $('#mColor').oninput = () => { S.mask.color = $('#mColor').value; if (S.mask.bg !== 'color' && S.mask.bg !== 'logos') { S.mask.bg = 'color'; $$('#mBgs .chip').forEach(x => x.classList.toggle('on', x.dataset.b === 'color')); } refreshBg(); };
  $('#bBgImg').onclick = () => $('#bgIn').click();
  $('#bgIn').onchange = () => { const f = $('#bgIn').files[0]; if (!f) return; const im = new Image(); im.onload = () => { S.mask.img = im; S.mask.bg = 'image'; $$('#mBgs .chip').forEach(x => x.classList.toggle('on', x.dataset.b === 'image')); refreshBg(); $('#mOn').checked = true; onMask(); if (Math.abs(im.width / im.height - 2) > 0.05) toast('Imagen de fondo', 'No es 2:1 (equirectangular): se estirará para envolver la esfera. Una foto 360 o un panorama 2:1 queda mejor.'); }; im.src = URL.createObjectURL(f); $('#bgIn').value = ''; };
  ['sCodec', 'sEnc', 'sFps', 'tIn', 'tOut', 'nW', 'nH'].forEach(id => $('#' + id).addEventListener('input', updateCmd));
  $('#sRes').onchange = onResChange;
  $('#rQ').oninput = () => { setRange($('#rQ')); updateCmd(); };
  $('#bMarkIn').onclick = () => { $('#tIn').value = vid.currentTime.toFixed(1); updateCmd(); };
  $('#bMarkOut').onclick = () => { $('#tOut').value = vid.currentTime.toFixed(1); updateCmd(); };
  $('#bCopyCmd').onclick = () => { navigator.clipboard.writeText($('#cmd').textContent); toast('Comando copiado', 'Sustituye {SALIDA} por el archivo de salida' + (buildFfmpeg() && buildFfmpeg().needOverlay ? ' y {CAPA} por el PNG descargado' : '') + '. Después inyecta los metadatos con este programa.'); };
  $('#bPatchPng').onclick = async () => {
    const v = S.info && (S.info.video || S.info); const sz = targetSize() || [v.width, v.height];
    if (!sz[0]) return;
    const c = buildLayer(sz[0], sz[1], true);
    c.toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'capa_wairua360_' + sz[0] + 'x' + sz[1] + '.png'; a.click(); }, 'image/png');
  };
  $('#bRun').onclick = runFfmpeg;
  $('#bLocate').onclick = async () => { try { const r = await api('/api/locate-ffmpeg', {}); if (r.ffmpeg) { S.backend = await api('/api/info'); onFfReady(); } } catch (e) { toast('No válido', e.message, 'err'); } };
  $('#bCancel').onclick = () => { if (S.job) api('/api/cancel', { id: S.job }).catch(() => {}); };
}

// ---------------------------------------------------------------- apertura de archivos
function bindFiles() {
  const open = async (kind) => {
    if (S.backend) {
      try { const r = await api('/api/open', { kind }); if (r.files && r.files.length) addToQueue(r.files.map(pathSource)); }
      catch (e) { toast('Error', e.message, 'err'); }
    } else (kind === 'image' ? $('#imgIn') : $('#fileIn')).click();
  };
  $('#bOpen').onclick = (e) => { e.stopPropagation(); open('video'); };
  $('#bOpenImg').onclick = (e) => { e.stopPropagation(); open('image'); };
  $('#drop').onclick = () => open('video');
  $('#fileIn').onchange = () => { addToQueue(Array.from($('#fileIn').files).map(fileSource)); $('#fileIn').value = ''; };
  $('#imgIn').onchange = () => { addToQueue(Array.from($('#imgIn').files).map(fileSource)); $('#imgIn').value = ''; };
  let depth = 0;
  window.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; $('#dropall').classList.add('on'); });
  window.addEventListener('dragleave', (e) => { e.preventDefault(); if (--depth <= 0) { depth = 0; $('#dropall').classList.remove('on'); } });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => { e.preventDefault(); depth = 0; $('#dropall').classList.remove('on'); const fs = Array.from(e.dataTransfer.files || []); if (fs.length) addToQueue(fs.map(fileSource)); });
}

function bindKeys() {
  window.addEventListener('keydown', (e) => {
    if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    const k = e.key;
    if (k === ' ') { e.preventDefault(); togglePlay(); }
    else if (k === ',') step(-1); else if (k === '.') step(1);
    else if (k === 'ArrowLeft') { S.view.yaw -= 5; viewer.dirty = true; } else if (k === 'ArrowRight') { S.view.yaw += 5; viewer.dirty = true; }
    else if (k === 'ArrowUp') { S.view.pitch = Math.min(90, S.view.pitch + 5); viewer.dirty = true; } else if (k === 'ArrowDown') { S.view.pitch = Math.max(-90, S.view.pitch - 5); viewer.dirty = true; }
    else if (k === '+') { S.view.fov = Math.max(20, S.view.fov - 5); viewer.dirty = true; } else if (k === '-') { S.view.fov = Math.min(140, S.view.fov + 5); viewer.dirty = true; }
    else if (k === '1') setMode(0); else if (k === '2') setMode(2); else if (k === '3') setMode(1);
    else if (k === 'f' || k === 'F') $('#tFull').click();
    else if (k === 'i' || k === 'I') setInitFromView();
  });
}

// ---------------------------------------------------------------- arranque
function boot() {
  try { viewer.init(); } catch (e) { console.error(e); toast('Visor no disponible', e.message, 'err'); }
  bindViewer(); bindTransport(); bindMeta(); bindShop(); bindFiles(); bindKeys();
  $$('input[type=range]').forEach(setRange);
  setFormat('360', true); updateHud();
  const loadAssetsP = loadAssets().then(() => { refreshLogo(); refreshBg(); });
  $('#bGoMask').onclick = () => { showTab('shop'); $('#mOn').checked = true; setFormat('360'); onMask(); };
  $('#pFfmpeg').onclick = () => showTab('shop');
  $('#bHelp').onclick = () => $('#help').classList.add('on');
  $('#bHelpClose').onclick = () => $('#help').classList.remove('on');
  $('#help').onclick = (e) => { if (e.target.id === 'help') $('#help').classList.remove('on'); };
  Promise.all([initBackend(), loadAssetsP]).then(() => { updateShopGate(); window.WAIRUA_READY = true; window.dispatchEvent(new Event('wairua-ready')); });
  renderQueue(); updateMute();
}
boot();
})();
