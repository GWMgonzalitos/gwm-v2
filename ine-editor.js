/* GWM Gonzalitos — Ajuste de INE antes de subirla.
 * Detecta sola la credencial (aunque el fondo tenga textura), marca sus 4 esquinas para corregirlas a mano,
 * permite girar la foto y endereza la INE (también si la foto se tomó en ángulo).
 * Uso: const img = await INE_EDIT(file)  →  {bytes, w, h, thumb}   (si se cancela, lanza "Se canceló.")
 * Documentos: await DOC_SCAN(file) → igual, pero con la hoja a su tamaño y con efecto de escaneo. */
(function () {
  const RATIO = 85.6 / 54;          // proporción real de la credencial
  const OUT = 1600;                 // ancho del resultado (px)

  async function bitmap(file) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { return await createImageBitmap(file); }
  }

  /* ---------- detección automática ---------- */
  /* Devuelve 4 esquinas [x,y] en coordenadas de la imagen original, o null si no la encuentra. */
  const d2c = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  function detectar(bmp, doc) {
    const sc = Math.min(1, 480 / Math.max(bmp.width, bmp.height)), w = Math.max(8, Math.round(bmp.width * sc)), h = Math.max(8, Math.round(bmp.height * sc));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true }); x.filter = 'blur(1.5px)'; x.drawImage(bmp, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h).data, N = w * h;
    // dos grupos de color: fondo (orillas) y credencial (centro). Se compara tono más que brillo:
    // la INE es blanca/gris (sin color) y el fondo casi siempre tiene tono (madera, tela, mesa).
    const F = new Float32Array(N * 3);
    for (let p = 0; p < N; p++) { const k = p * 4, r = d[k], g = d[k + 1], bb = d[k + 2]; F[p * 3] = (r + g + bb) / 3 * .8; F[p * 3 + 1] = (r - g) * 2; F[p * 3 + 2] = ((r + g) / 2 - bb) * 2; }
    const bw = Math.max(3, Math.round(Math.min(w, h) * .04));
    const media = sel => { const m = [0, 0, 0]; let n = 0; for (let p = 0; p < N; p++) if (sel(p)) { m[0] += F[p * 3]; m[1] += F[p * 3 + 1]; m[2] += F[p * 3 + 2]; n++; } return n ? m.map(v => v / n) : null; };
    let mb = media(p => { const i = p % w, y = (p / w) | 0; return i < bw || i >= w - bw || y < bw || y >= h - bw; });
    let mf = media(p => { const i = p % w, y = (p / w) | 0; return Math.abs(i - w / 2) < w * .15 && Math.abs(y - h / 2) < h * .15; });
    if (!mb || !mf) return null;
    const d2 = (p, m) => { const a = F[p * 3] - m[0], b2 = F[p * 3 + 1] - m[1], c2 = F[p * 3 + 2] - m[2]; return a * a + b2 * b2 + c2 * c2; };
    let m = new Uint8Array(N);
    for (let it = 0; it < 4; it++) {
      const sf = [0, 0, 0], sb = [0, 0, 0]; let nf = 0, nb = 0;
      for (let p = 0; p < N; p++) { const fg = d2(p, mf) < d2(p, mb); m[p] = fg ? 1 : 0; const t = fg ? sf : sb; t[0] += F[p * 3]; t[1] += F[p * 3 + 1]; t[2] += F[p * 3 + 2]; if (fg) nf++; else nb++; }
      if (!nf || !nb) return null;
      mf = sf.map(v => v / nf); mb = sb.map(v => v / nb);
    }
    // si el fondo y la credencial son casi iguales (INE sobre mesa blanca), no se adivina: se ajusta a mano
    if (Math.sqrt(d2c(mf, mb)) < 40) return null;
    // cerrar huecos (la INE tiene partes que se parecen al fondo) y quitar ruido
    const dil = (src, r) => { const o = new Uint8Array(N); for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) { if (!src[y * w + i]) continue; for (let yy = Math.max(0, y - r); yy <= Math.min(h - 1, y + r); yy++) for (let ii = Math.max(0, i - r); ii <= Math.min(w - 1, i + r); ii++) o[yy * w + ii] = 1; } return o; };
    const ero = (src, r) => { const inv = new Uint8Array(N); for (let p = 0; p < N; p++) inv[p] = src[p] ? 0 : 1; const di = dil(inv, r); const o = new Uint8Array(N); for (let p = 0; p < N; p++) o[p] = di[p] ? 0 : 1; return o; };
    const rr = Math.max(2, Math.round(Math.min(w, h) * .012));
    m = ero(dil(m, rr), rr);          // cierre
    m = dil(ero(m, rr), rr);          // apertura
    // la mancha más grande es la INE
    const lab = new Int32Array(N); let bestId = 0, bestN = 0, id = 0; const st = new Int32Array(N);
    for (let p = 0; p < N; p++) {
      if (!m[p] || lab[p]) continue; id++; let n = 0, sp = 0; st[sp++] = p; lab[p] = id;
      while (sp) { const q = st[--sp]; n++; const qx = q % w, qy = (q / w) | 0;
        if (qx > 0 && m[q - 1] && !lab[q - 1]) { lab[q - 1] = id; st[sp++] = q - 1; }
        if (qx < w - 1 && m[q + 1] && !lab[q + 1]) { lab[q + 1] = id; st[sp++] = q + 1; }
        if (qy > 0 && m[q - w] && !lab[q - w]) { lab[q - w] = id; st[sp++] = q - w; }
        if (qy < h - 1 && m[q + w] && !lab[q + w]) { lab[q + w] = id; st[sp++] = q + w; } }
      if (n > bestN) { bestN = n; bestId = id; }
    }
    if (!bestId || bestN < N * .05 || bestN > N * .97) return null;
    // contorno de la mancha → rectángulo de área mínima (con giro)
    const pts = [];
    for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) { const p = y * w + i; if (lab[p] !== bestId) continue;
      if (i === 0 || i === w - 1 || y === 0 || y === h - 1 || lab[p - 1] !== bestId || lab[p + 1] !== bestId || lab[p - w] !== bestId || lab[p + w] !== bestId) pts.push(i, y); }
    if (doc) {        // hoja: las 4 esquinas reales del contorno (la foto en ángulo deja un trapecio)
      let tl, tr, br, bl, a1 = 1e9, a2 = -1e9, a3 = -1e9, a4 = -1e9;
      for (let k = 0; k < pts.length; k += 2) { const x = pts[k], y = pts[k + 1];
        if (x + y < a1) { a1 = x + y; tl = [x, y]; } if (x - y > a2) { a2 = x - y; tr = [x, y]; } if (x + y > a3) { a3 = x + y; br = [x, y]; } if (y - x > a4) { a4 = y - x; bl = [x, y]; } }
      return [tl, tr, br, bl].map(p => [p[0] / sc, p[1] / sc]);
    }
    let best = null;
    for (let a = -45; a < 45; a += .5) {
      const t = a * Math.PI / 180, co = Math.cos(t), si = Math.sin(t); let x1 = 1e9, x2 = -1e9, y1 = 1e9, y2 = -1e9;
      for (let k = 0; k < pts.length; k += 2) { const u = pts[k] * co + pts[k + 1] * si, v = -pts[k] * si + pts[k + 1] * co; if (u < x1) x1 = u; if (u > x2) x2 = u; if (v < y1) y1 = v; if (v > y2) y2 = v; }
      const ar = (x2 - x1) * (y2 - y1); if (!best || ar < best.ar) best = { ar, co, si, x1, x2, y1, y2 };
    }
    if (!best || best.ar > N * .985) return null;
    const back = (u, v) => [(u * best.co - v * best.si) / sc, (u * best.si + v * best.co) / sc];
    return [back(best.x1, best.y1), back(best.x2, best.y1), back(best.x2, best.y2), back(best.x1, best.y2)];
  }

  /* ---------- geometría ---------- */
  function ordenar(q) {               // arriba-izq, arriba-der, abajo-der, abajo-izq
    const cx = q.reduce((s, p) => s + p[0], 0) / 4, cy = q.reduce((s, p) => s + p[1], 0) / 4;
    const s = q.slice().sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
    let i0 = 0; for (let i = 1; i < 4; i++) if (s[i][0] + s[i][1] < s[i0][0] + s[i0][1]) i0 = i;
    return [0, 1, 2, 3].map(k => s[(i0 + k) % 4]);
  }
  /* homografía que lleva el rectángulo (0,0)-(W,H) a las 4 esquinas */
  function homografia(W, H, q) {
    const src = [[0, 0], [W, 0], [W, H], [0, H]], A = [], b = [];
    for (let i = 0; i < 4; i++) { const [x, y] = src[i], [u, v] = q[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u); A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v); }
    for (let c = 0; c < 8; c++) { let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
      for (let r = 0; r < 8; r++) { if (r === c) continue; const f = A[r][c] / A[c][c]; for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k]; b[r] -= f * b[c]; } }
    return b.map((v, i) => v / A[i][i]);
  }
  /* endereza: recorta las 4 esquinas de la imagen (ya girada) y devuelve un canvas */
  function enderezar(src, q, ancho, libre) {
    q = ordenar(q);
    const L = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), wq = (L(q[0], q[1]) + L(q[3], q[2])) / 2, hq = (L(q[0], q[3]) + L(q[1], q[2])) / 2;
    const horiz = wq >= hq;
    let W = horiz ? ancho : Math.round(ancho / RATIO), H = horiz ? Math.round(ancho / RATIO) : ancho;
    if (libre) { const k = ancho / Math.max(wq, hq, 1); W = Math.max(8, Math.round(wq * k)); H = Math.max(8, Math.round(hq * k)); }
    const sx = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, src.width, src.height), sd = sx.data, SW = src.width, SH = src.height;
    const out = document.createElement('canvas'); out.width = W; out.height = H; const ox = out.getContext('2d'), od = ox.createImageData(W, H), dd = od.data;
    const [a, b, c, d, e, f, g, hh] = homografia(W, H, q);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const z = g * x + hh * y + 1, u = (a * x + b * y + c) / z, v = (d * x + e * y + f) / z, o = (y * W + x) * 4;
      if (u < 0 || v < 0 || u >= SW - 1 || v >= SH - 1) { dd[o] = dd[o + 1] = dd[o + 2] = 255; dd[o + 3] = 255; continue; }
      const x0 = u | 0, y0 = v | 0, fx = u - x0, fy = v - y0, i00 = (y0 * SW + x0) * 4, i10 = i00 + 4, i01 = i00 + SW * 4, i11 = i01 + 4;
      for (let k = 0; k < 3; k++) dd[o + k] = (sd[i00 + k] * (1 - fx) + sd[i10 + k] * fx) * (1 - fy) + (sd[i01 + k] * (1 - fx) + sd[i11 + k] * fx) * fy;
      dd[o + 3] = 255;
    }
    ox.putImageData(od, 0, 0);
    return out;
  }
  /* efecto de escaneo: papel blanco parejo (sin sombras ni tono de la luz) y texto bien negro */
  function escanear(src) {
    const W = src.width, H = src.height, f = Math.max(1, Math.round(Math.max(W, H) / 160)), sw = Math.max(4, Math.round(W / f)), sh = Math.max(4, Math.round(H / f));
    // fondo: imagen chica, se "borra" el texto tomando lo más claro de cada vecindad y luego se suaviza
    const c1 = document.createElement('canvas'); c1.width = sw; c1.height = sh; const x1 = c1.getContext('2d', { willReadFrequently: true }); x1.drawImage(src, 0, 0, sw, sh);
    let a = x1.getImageData(0, 0, sw, sh); const r = 3;
    for (let pase = 0; pase < 2; pase++) {
      const o = new Uint8ClampedArray(a.data.length);
      for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
        let m0 = 0, m1 = 0, m2 = 0;
        for (let yy = Math.max(0, y - r); yy <= Math.min(sh - 1, y + r); yy++) for (let xx = Math.max(0, x - r); xx <= Math.min(sw - 1, x + r); xx++) { const k = (yy * sw + xx) * 4; if (a.data[k] > m0) m0 = a.data[k]; if (a.data[k + 1] > m1) m1 = a.data[k + 1]; if (a.data[k + 2] > m2) m2 = a.data[k + 2]; }
        const k = (y * sw + x) * 4; o[k] = m0; o[k + 1] = m1; o[k + 2] = m2; o[k + 3] = 255;
      }
      a = new ImageData(o, sw, sh);
    }
    x1.putImageData(a, 0, 0);
    const c2 = document.createElement('canvas'); c2.width = W; c2.height = H; const x2 = c2.getContext('2d', { willReadFrequently: true });
    x2.filter = 'blur(' + Math.round(f * 2.5) + 'px)'; x2.imageSmoothingQuality = 'high'; x2.drawImage(c1, 0, 0, W, H); x2.filter = 'none';
    const bg = x2.getImageData(0, 0, W, H).data, sd = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H), d = sd.data;
    const LO = .18, HI = .9, LUT = new Uint8ClampedArray(1101);
    for (let i = 0; i <= 1100; i++) { const t = Math.max(0, Math.min(1, (i / 1000 - LO) / (HI - LO))); LUT[i] = Math.round(255 * Math.pow(t, 1.35)); }
    for (let k = 0; k < d.length; k += 4) {
      for (let c = 0; c < 3; c++) { const n = Math.min(1100, Math.round(d[k + c] / Math.max(24, bg[k + c]) * 1000)); d[k + c] = LUT[n]; }
    }
    const out = document.createElement('canvas'); out.width = W; out.height = H; out.getContext('2d').putImageData(sd, 0, 0);
    return out;
  }

  /* imagen girada 90°·n (trabaja a máximo 2400 px) */
  function girada(bmp, n) {
    const sc = Math.min(1, 2400 / Math.max(bmp.width, bmp.height)), w = Math.round(bmp.width * sc), h = Math.round(bmp.height * sc), rot = n % 2 === 1;
    const c = document.createElement('canvas'); c.width = rot ? h : w; c.height = rot ? w : h; const x = c.getContext('2d');
    x.translate(c.width / 2, c.height / 2); x.rotate(n * Math.PI / 2); x.drawImage(bmp, -w / 2, -h / 2, w, h);
    return { c: c, sc: sc };
  }
  /* pasa un punto de la imagen original a la imagen girada n·90° */
  function aGirada(p, bmp, n, sc) {
    const w = bmp.width * sc, h = bmp.height * sc, x = p[0] * sc, y = p[1] * sc;
    return n === 0 ? [x, y] : n === 1 ? [h - y, x] : n === 2 ? [w - x, h - y] : [y, w - x];
  }

  /* ---------- pantalla de ajuste ---------- */
  const CSS = `
  .inex{position:fixed;inset:0;z-index:100000;background:rgba(6,9,15,.94);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:16px;font:15px/1.4 -apple-system,system-ui,"Segoe UI",Roboto,sans-serif;color:#e8eaee;touch-action:none}
  .inex h3{margin:0;font-size:17px;font-weight:700;letter-spacing:.2px}
  .inex p{margin:-8px 0 0;color:#8b919c;font-size:13px;text-align:center}
  .inex .lienzo{position:relative;max-width:min(92vw,900px);max-height:58vh}
  .inex .lienzo canvas{display:block;max-width:100%;max-height:58vh;border-radius:10px}
  .inex .prev{display:flex;align-items:center;gap:12px}
  .inex .prev canvas{height:74px;border-radius:6px;box-shadow:0 0 0 1px rgba(255,255,255,.15)}
  .inex .bar{display:flex;gap:14px;align-items:center}
  .inex button{width:54px;height:54px;border-radius:50%;border:0;cursor:pointer;display:flex;align-items:center;justify-content:center;background:#1e2229;color:#e8eaee;transition:transform .12s}
  .inex button:active{transform:scale(.93)}
  .inex button.ok{width:64px;height:64px;background:#c8102e;color:#fff}
  .inex button[disabled]{opacity:.5}
  .inex button.on{background:#e8eaee;color:#0b0f17}
  .inex.doc .prev canvas{height:120px}
  .inex.doc .lienzo canvas,.inex.doc .lienzo{max-height:52vh}`;
  const ico = {
    izq: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>',
    der: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>',
    auto: '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/></svg>',
    ok: '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    x: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    scan: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4"/><path d="M4 13h16"/></svg>'
  };

  async function INE_EDIT(file, opc) {
    const DOC = !!(opc && opc.doc);
    const bmp = await bitmap(file);
    const det = detectar(bmp, DOC);                         // esquinas en la imagen original
    if (!document.getElementById('inex-css')) { const s = document.createElement('style'); s.id = 'inex-css'; s.textContent = CSS; document.head.appendChild(s); }

    return new Promise((ok, no) => {
      let n = 0, g = girada(bmp, 0), q, conScan = DOC;                 // q = esquinas en la imagen girada
      const inicial = () => {
        if (det) return det.map(p => aGirada(p, bmp, n, g.sc));
        const W = g.c.width, H = g.c.height, mx = W * .1, my = H * .1;
        return [[mx, my], [W - mx, my], [W - mx, H - my], [mx, H - my]];
      };
      q = inicial();

      const el = document.createElement('div'); el.className = 'inex' + (DOC ? ' doc' : '');
      el.innerHTML = `<h3>${DOC ? 'Ajusta la hoja' : 'Ajusta la INE'}</h3><p>${DOC ? 'Arrastra las esquinas rojas a las orillas del documento y gíralo si quedó de cabeza.' : 'Arrastra las esquinas rojas a las orillas de la credencial y gírala si quedó de cabeza.'}</p>
        <div class="lienzo"><canvas></canvas></div>
        <div class="prev"><canvas></canvas></div>
        <div class="bar">
          <button type="button" data-a="x" title="Cancelar">${ico.x}</button>
          <button type="button" data-a="izq" title="Girar a la izquierda">${ico.izq}</button>
          <button type="button" class="ok" data-a="ok" title="Listo">${ico.ok}</button>
          <button type="button" data-a="der" title="Girar a la derecha">${ico.der}</button>
          <button type="button" data-a="auto" title="Volver a detectar">${ico.auto}</button>${DOC ? `
          <button type="button" data-a="scan" title="Efecto de escaneo (prender / apagar)" class="${conScan ? 'on' : ''}">${ico.scan}</button>` : ''}
        </div>`;
      document.body.appendChild(el);
      const cv = el.querySelector('.lienzo canvas'), pv = el.querySelector('.prev canvas'), cx = cv.getContext('2d');
      let esc = 1, arr = -1, tPrev = 0;

      function pintar() {
        const W = g.c.width, H = g.c.height, maxW = Math.min(innerWidth * .92, 900), maxH = innerHeight * .58;
        esc = Math.min(maxW / W, maxH / H, 1);
        cv.width = Math.round(W * esc); cv.height = Math.round(H * esc);
        cx.drawImage(g.c, 0, 0, cv.width, cv.height);
        const s = q.map(p => [p[0] * esc, p[1] * esc]), o = ordenar(s);
        // oscurece lo que se va a recortar
        cx.save(); cx.fillStyle = 'rgba(0,0,0,.5)'; cx.beginPath(); cx.rect(0, 0, cv.width, cv.height);
        cx.moveTo(o[0][0], o[0][1]); for (let i = 3; i >= 1; i--) cx.lineTo(o[i][0], o[i][1]); cx.closePath(); cx.fill('evenodd'); cx.restore();
        cx.strokeStyle = '#ff2d4b'; cx.lineWidth = 2; cx.beginPath(); o.forEach((p, i) => i ? cx.lineTo(p[0], p[1]) : cx.moveTo(p[0], p[1])); cx.closePath(); cx.stroke();
        s.forEach(p => { cx.beginPath(); cx.arc(p[0], p[1], 11, 0, 7); cx.fillStyle = 'rgba(255,45,75,.25)'; cx.fill(); cx.lineWidth = 3; cx.strokeStyle = '#ff2d4b'; cx.stroke(); cx.beginPath(); cx.arc(p[0], p[1], 3.5, 0, 7); cx.fillStyle = '#fff'; cx.fill(); });
      }
      function vista() {           // vista previa del resultado (ligera)
        let r = enderezar(g.c, q, DOC ? 360 : 420, DOC); if (conScan) r = escanear(r); pv.width = r.width; pv.height = r.height; pv.getContext('2d').drawImage(r, 0, 0);
      }
      const prevLuego = () => { clearTimeout(tPrev); tPrev = setTimeout(vista, 60); };
      pintar(); vista();

      const pos = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * (cv.width / r.width) / esc, (e.clientY - r.top) * (cv.height / r.height) / esc]; };
      cv.addEventListener('pointerdown', e => {
        const p = pos(e), rad = 34 / esc * (cv.width / cv.getBoundingClientRect().width); let bi = -1, bd = 1e9;
        q.forEach((c, i) => { const d = Math.hypot(c[0] - p[0], c[1] - p[1]); if (d < bd) { bd = d; bi = i; } });
        if (bd <= rad * 1.6) { arr = bi; cv.setPointerCapture(e.pointerId); e.preventDefault(); }
      });
      cv.addEventListener('pointermove', e => {
        if (arr < 0) return; const p = pos(e);
        q[arr] = [Math.max(0, Math.min(g.c.width, p[0])), Math.max(0, Math.min(g.c.height, p[1]))]; pintar(); prevLuego();
      });
      const suelta = () => { if (arr >= 0) { arr = -1; vista(); } };
      cv.addEventListener('pointerup', suelta); cv.addEventListener('pointercancel', suelta);

      function girar(d) {
        const W = g.c.width, H = g.c.height;
        q = q.map(p => d > 0 ? [H - p[1], p[0]] : [p[1], W - p[0]]);     // gira las esquinas junto con la foto
        n = (n + (d > 0 ? 1 : 3)) % 4; g = girada(bmp, n); pintar(); vista();
      }
      const cerrar = () => { removeEventListener('resize', pintar); el.remove(); };
      addEventListener('resize', pintar);
      el.addEventListener('click', async e => {
        const b = e.target.closest('button[data-a]'); if (!b) return; const a = b.dataset.a;
        if (a === 'x') { cerrar(); no(new Error('Se canceló.')); }
        else if (a === 'izq') girar(-1);
        else if (a === 'der') girar(1);
        else if (a === 'auto') { q = inicial(); pintar(); vista(); }
        else if (a === 'scan') { conScan = !conScan; b.classList.toggle('on', conScan); vista(); }
        else if (a === 'ok') {
          b.disabled = true;
          try {
            let r = enderezar(g.c, q, DOC ? 2000 : OUT, DOC); if (conScan) r = escanear(r);
            const blob = await new Promise(res => r.toBlob(res, 'image/jpeg', .92));
            cerrar();
            ok({ bytes: new Uint8Array(await blob.arrayBuffer()), w: r.width, h: r.height, thumb: URL.createObjectURL(blob), doc: DOC });
          } catch (x) { b.disabled = false; alert('No se pudo procesar la foto.'); }
        }
      });
    });
  }

  window.INE_EDIT = INE_EDIT;
  window.DOC_SCAN = file => INE_EDIT(file, { doc: true });
  window.INE_DETECT = detectar;   // para pruebas
})();
