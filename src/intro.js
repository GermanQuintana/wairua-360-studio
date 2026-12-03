/* Pantalla de inicio WAIRUA 360 Studio */
(function () {
  const el = document.getElementById('intro'); if (!el) return;
  const cv = document.getElementById('introStars'), g = cv.getContext('2d');
  const stars = []; for (let i = 0; i < 900; i++) { const z = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, r = Math.sqrt(1 - z * z); stars.push([r * Math.cos(a), z, r * Math.sin(a), Math.random()]); }
  let alive = true; const t0 = performance.now();
  function frame(t) {
    if (!alive) return;
    const w = cv.width = cv.clientWidth * devicePixelRatio, h = cv.height = cv.clientHeight * devicePixelRatio;
    const yaw = (t - t0) * 0.00006 + 0.4, f = h * 0.9, cy = Math.cos(yaw), sy = Math.sin(yaw);
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    const grd = g.createRadialGradient(w / 2, h * 0.45, 0, w / 2, h * 0.45, h * 0.7); grd.addColorStop(0, 'rgba(0,90,170,.22)'); grd.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = grd; g.fillRect(0, 0, w, h);
    for (const [x, y, z, b] of stars) {
      const X = x * cy - z * sy, Z = x * sy + z * cy; if (Z <= 0.05) continue;
      const px = w / 2 + X / Z * f, py = h / 2 - y / Z * f; if (px < 0 || px > w || py < 0 || py > h) continue;
      const s = (0.6 + b * 1.6) * devicePixelRatio * Math.min(1.6, 0.6 / Z + 0.4);
      g.fillStyle = 'rgba(220,232,255,' + (0.25 + b * 0.7) + ')'; g.fillRect(px, py, s, s);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  const steps = ['Cargando visor esférico…', 'Preparando analizador MP4 / MOV…', 'Conectando con el motor de escritorio…', 'Detectando FFmpeg y GPU…', 'Calibrando la brújula 360°…', 'Listo'];
  const bar = el.querySelector('.i-bar i'), st = el.querySelector('.i-status');
  let k = 0;
  const tick = setInterval(() => { if (k < steps.length - 1) { st.textContent = steps[k]; bar.style.width = ((k + 1) / steps.length * 100) + '%'; k++; } }, 330);
  const MIN = matchMedia('(prefers-reduced-motion: reduce)').matches ? 600 : 3900;
  let ready = !!window.WAIRUA_READY; window.addEventListener('wairua-ready', () => { ready = true; });
  setTimeout(() => { ready = true; }, 7000);
  function close() {
    if (!alive) return; alive = false; clearInterval(tick);
    st.textContent = steps[steps.length - 1]; bar.style.width = '100%';
    el.classList.add('out'); setTimeout(() => el.remove(), 650);
  }
  const wait = () => { if (performance.now() - t0 >= MIN && (ready || window.WAIRUA_READY)) close(); else setTimeout(wait, 120); };
  setTimeout(wait, 400);
  el.addEventListener('click', close); window.addEventListener('keydown', function h() { close(); window.removeEventListener('keydown', h); });
})();
