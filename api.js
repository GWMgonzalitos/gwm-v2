/* GWM Gonzalitos v2 — Puente entre la página (Index) y Supabase.
 * La página llama a las mismas funciones que antes (apiLogin, apiBundle, ...).
 * Aquí cada una se manda a Supabase. Si una sección todavía no está conectada, avisa. */
(function () {
  const DOMINIO = '@gwm-gonzalitos.app';
  /* Safari (iPad/iPhone) a veces se queda esperando el candado de la sesión cuando hay varias pestañas
     abiertas o la pestaña estuvo dormida, y las consultas no salen. Usamos un candado solo de esta pestaña. */
  const candado = async (nombre, espera, fn) => await fn();
  const db = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { lock: candado } });
  window.GWM_DB = db;

  const correo = u => String(u || '').trim().toLowerCase().replace(/\s+/g, '') + DOMINIO;
  const err = m => new Error(String(m || 'Error').replace(/^.*?ERROR:\s*/, ''));

  /* Una sola sesión por navegador: si en otra pestaña se entró con otro usuario, esta pestaña ya no es válida. */
  async function checa() {
    const u = sessionStorage.getItem('gwm_uid'); if (!u) return;
    const { data } = await db.auth.getSession();
    if (!data.session || data.session.user.id !== u) throw new Error('Tu sesión venció. Inicia sesión nuevamente (se entró con otro usuario en este navegador).');
  }
  window.GWM_SALIR = async function () {
    const u = sessionStorage.getItem('gwm_uid'); sessionStorage.removeItem('gwm_uid');
    try { const { data } = await db.auth.getSession(); if (data.session && (!u || data.session.user.id === u)) await db.auth.signOut({ scope: 'local' }); } catch (e) {}
  };

  async function rpc(fn, args) {
    await checa();
    const { data, error } = await db.rpc(fn, args || {});
    if (error) throw err(error.message);
    return data;
  }

  /* Cliente aparte para revisar usuario y contraseña sin tocar la sesión abierta en este navegador. */
  function cliTemp() {
    return supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'gwm_tmp_' + Math.random() }
    });
  }
  async function entrarTemp(usuario, pass) {
    const c = cliTemp();
    const { error } = await c.auth.signInWithPassword({ email: correo(usuario), password: String(pass || '') });
    if (error) throw new Error(/rate|too many/i.test(error.message) ? 'Demasiados intentos. Espera 10 minutos.' : 'Usuario o contraseña incorrectos.');
    return c;
  }

  /* ---------- archivos del expediente (Supabase Storage, carpeta = id de la solicitud) ---------- */
  const EXP = () => db.storage.from('expedientes');
  const mimeDe = n => /\.pdf$/i.test(n) ? 'application/pdf' : /\.png$/i.test(n) ? 'image/png' : /\.webp$/i.test(n) ? 'image/webp' : 'image/jpeg';
  const b64De = blob => new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = mal; r.readAsDataURL(blob); });
  const blobDe = (b64, mime) => { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new Blob([u], { type: mime }); };
  /* Supabase no acepta acentos ni Ñ en el nombre del archivo: García → Garcia, Treviño → Trevino */
  const limpiaNom = n => String(n || 'archivo').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, '').replace(/[\\/:*?"<>|#%{}^~\[\]`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'archivo';
  async function listar(id) {
    await checa();
    const { data, error } = await EXP().list(String(id), { limit: 200, sortBy: { column: 'created_at', order: 'asc' } });
    if (error) throw new Error('No se pudieron leer los documentos.');
    return (data || []).filter(x => x.id).map(x => ({ id: id + '/' + x.name, name: x.name, m: (x.metadata && x.metadata.mimetype) || mimeDe(x.name) }));
  }
  /* Sube un archivo. Si ya existe uno con ese nombre: reemplaza (PDF de BBVA) o le agrega (2), (3)… */
  async function subir(id, nombre, mime, b64, reemplazar) {
    let n = limpiaNom(nombre);
    if (!/\.[a-z0-9]{2,5}$/i.test(n)) n += mime === 'application/pdf' ? '.pdf' : mime === 'image/png' ? '.png' : '.jpg';
    await checa();
    const blob = blobDe(b64, mime);
    for (let k = 1; k < 30; k++) {
      const nm = k === 1 ? n : n.replace(/(\.[^.]+)$/, ' (' + k + ')$1');
      const { error } = await EXP().upload(id + '/' + nm, blob, { contentType: mime, upsert: !!reemplazar });
      if (!error) return id + '/' + nm;
      if (reemplazar || !/exist|duplicate|409/i.test(error.message + (error.statusCode || ''))) throw new Error('No se pudo guardar el archivo: ' + error.message);
    }
    throw new Error('No se pudo guardar el archivo.');
  }

  /* Etiquetas del formulario de clientes, en el orden en que se muestran en el expediente */
  const ETIQ = [['nombre', 'NOMBRE COMPLETO'], ['telefono', 'TELEFONO'], ['rfc', 'RFC'], ['correo', 'CORREO ELECTRONICO'], ['estadoCivil', 'ESTADO CIVIL'],
    ['calle', 'CALLE Y NUMERO'], ['colonia', 'COLONIA'], ['ciudad', 'CIUDAD'], ['estado', 'ESTADO'], ['cp', 'CODIGO POSTAL'], ['antRes', 'ANTIGÜEDAD DE RESIDENCIA (AÑOS)'],
    ['empresa', 'NOMBRE DE EMPRESA'], ['giro', 'ACTIVIDAD O GIRO DE LA EMPRESA'], ['tipoEmpresa', 'TIPO DE EMPRESA'], ['ingreso', 'INGRESO MENSUAL'], ['origen', 'ORIGEN DE LOS RECURSOS'],
    ['puesto', 'PROFESIÓN / PUESTO'], ['eCalle', 'CALLE Y NUMERO DE LA EMPRESA'], ['eColonia', 'COLONIA DE LA EMPRESA'], ['eCiudad', 'CIUDAD DE LA EMPRESA'], ['eEstado', 'ESTADO DE LA EMPRESA'],
    ['eCp', 'CODIGO POSTAL DE LA EMPRESA'], ['antEmp', 'ANTIGÜEDAD EN EL EMPLEO (AÑOS)'], ['eTel', 'TELEFONO DE LA EMPRESA'],
    ['ref1', 'REFERENCIA 1 FAMILIAR'], ['tel1', 'TELEFONO 1 FAMILIAR'], ['ref2', 'REFERENCIA 2 CONOCIDO'], ['tel2', 'TELEFONO 2 CONOCIDO'], ['buro', 'AUTORIZA BURÓ DE CRÉDITO'], ['__ts', 'FECHA DEL FORMULARIO']];

  /* Igual que Emitir.gs: convierte la respuesta del formulario en los campos de la solicitud BBVA */
  const norm = s => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
  function partes(full) {
    const P = ['DE', 'DEL', 'LA', 'LAS', 'LOS', 'Y'], t = []; let pre = [];
    String(full).trim().split(/\s+/).filter(Boolean).forEach(w => { if (P.includes(norm(w))) pre.push(w); else { t.push(pre.concat(w).join(' ')); pre = []; } });
    if (pre.length) t.push(pre.join(' '));
    const n = t.length;
    if (n <= 1) return [t[0] || '', '', '', '']; if (n === 2) return [t[0], '', t[1], '']; if (n === 3) return [t[0], '', t[1], t[2]];
    return [t[0], t.slice(1, n - 2).join(' '), t[n - 2], t[n - 1]];
  }
  function nacDe(rfc) {
    const m = /^[A-ZÑ&]{4}(\d{2})(\d{2})(\d{2})/.exec(rfc); if (!m) return '';
    const cy = new Date().getFullYear() % 100, y = +m[1];
    return m[3] + '/' + m[2] + '/' + ((y <= cy - 18 ? 2000 : 1900) + y);
  }
  const dinero = s => { const n = parseFloat(String(s).replace(/[^\d.]/g, '')); return isNaN(n) ? String(s) : n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ','); };
  const num = s => { const m = String(s).match(/\d+/); return m ? m[0] : String(s || ''); };
  function emiFields(d) {
    const rfc = String(d.rfc || '').toUpperCase().replace(/\s/g, ''), nm = partes(d.nombre || ''), ec = norm(d.estadoCivil), tp = norm(d.tipoEmpresa), og = norm(d.origen);
    return {
      rfc: rfc, nombre: nm[0], nombre2: nm[1], apellido1: nm[2], apellido2: nm[3], nac: nacDe(rfc),
      telefono: String(d.telefono || '').replace(/\D/g, ''), correo: d.correo || '', genero: '',
      estadocivil: /SOLTER/.test(ec) ? 'SOL' : /UNION/.test(ec) ? 'UL' : /SEPARAD/.test(ec) ? 'CASBS' : /MANCOMUN/.test(ec) ? 'CASBM' : '',
      calle: d.calle || '', colonia: d.colonia || '', cp: d.cp || '', ciudad: d.ciudad || '', estado: d.estado || '', antres: num(d.antRes),
      empresa: d.empresa || '', giro: d.giro || '', tipo: /PUBLIC/.test(tp) ? 'PUB' : /PRIV/.test(tp) ? 'PRIV' : '',
      origen: /ASALAR|NOMINA|FIJO/.test(og) ? 'AS' : /INDEP/.test(og) ? 'IND' : /JUBIL|PENSION/.test(og) ? 'JUB' : '',
      puesto: d.puesto || '', ingreso: dinero(d.ingreso),
      ecalle: d.eCalle || '', ecolonia: d.eColonia || '', ecp: d.eCp || '', eciudad: d.eCiudad || '', eestado: d.eEstado || '',
      eant: num(d.antEmp), etel: String(d.eTel || '').replace(/\D/g, ''),
      ref1: d.ref1 || '', tel1: String(d.tel1 || '').replace(/\D/g, ''), ref2: d.ref2 || '', tel2: String(d.tel2 || '').replace(/\D/g, '')
    };
  }

  /* ---------- archivos del Facturador (Supabase Storage) ----------
   * plantillas/ · f/<folio>/ (RECIBOS/, POST-VENTA/) · sueltos/ · apartados/ */
  const FAC = () => db.storage.from('facturador');
  const PLANT = { amdaPF: 'AMDA_PF.pdf', amdaPM: 'AMDA_PM.pdf', pedido: 'PED_COT_Y_SOL.pdf', bono: 'BONO.pdf' };
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => (Math.random() * 16 | 0).toString(16)));
  async function subirF(ruta, blob, reemplazar) {
    await checa();
    const { error } = await FAC().upload(ruta, blob, { contentType: blob.type || 'application/octet-stream', upsert: !!reemplazar });
    if (error) throw new Error(/row-level|policy|403|Unauthorized/i.test(error.message + (error.statusCode || '')) ? 'No tienes permiso para guardar ese archivo.' : 'No se pudo guardar el archivo: ' + error.message);
    return ruta;
  }
  async function bajarF(ruta, siNoHay) {
    await checa();
    const { data, error } = await FAC().download(ruta);
    if (error) { if (siNoHay) return null; throw new Error('No se pudo abrir el archivo.'); }
    return { name: ruta.split('/').pop(), mime: data.type || mimeDe(ruta), b64: await b64De(data) };
  }
  async function listarF(dir) {
    await checa();
    /* Rápido: Supabase revisa el permiso solo de los archivos de esta carpeta (sql/15). */
    try {
      const r = await db.rpc('api_listar', { p_dir: dir });
      if (!r.error && Array.isArray(r.data)) return r.data.map(x => ({ id: dir + '/' + x.name, name: x.name, mime: x.mime || mimeDe(x.name) }));
    } catch (e) {}
    const { data, error } = await FAC().list(dir, { limit: 500, sortBy: { column: 'name', order: 'asc' } });
    if (error) return [];
    return (data || []).filter(x => x.id).map(x => ({ id: dir + '/' + x.name, name: x.name, mime: (x.metadata && x.metadata.mimetype) || mimeDe(x.name) }));
  }
  function borrarF(rutas) { rutas = (rutas || []).filter(Boolean); if (rutas.length) FAC().remove(rutas).catch(() => {}); }
  const sinImgs = ab => { const o = Object.assign({}, ab || {}); delete o.imgRec; delete o.imgFac; return o; };
  /* Sube el PDF del recibo y, si vienen, las fotos del recibo y de la factura. Devuelve dónde quedaron. */
  async function subirRecibo(dir, id, ab, pdf64) {
    if (String(pdf64 || '').length < 100 || String(pdf64).length > 14e6) throw new Error('El PDF del recibo no es válido o es muy pesado.');
    const base = limpiaNom((ab && ab.fechaIso || '') + ' ' + (ab && ab.cliente || '')).slice(0, 70) + ' ' + String(id).slice(0, 6), out = { pdf: '', imgRec: '', imgFac: '' };
    try {
      out.pdf = await subirF(dir + 'APLICACION RECIBO ' + base + '.pdf', blobDe(pdf64, 'application/pdf'), true);
      for (const [k, t] of [['imgRec', 'IMAGEN RECIBO '], ['imgFac', 'IMAGEN FACTURA ']]) {
        const b = String(ab && ab[k] || ''); if (!b) continue;
        if (b.length > 9e6) throw new Error('Una de las imágenes del recibo es muy pesada.');
        out[k] = await subirF(dir + t + base + '.jpg', blobDe(b, 'image/jpeg'), true);
      }
    } catch (e) { borrarF(Object.values(out)); throw e; }
    return out;
  }
  /* Inventario pegado desde el sistema de la agencia (con o sin renglón de encabezados). Igual que Facturador.gs. */
  function invParse(texto) {
    const N = s => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
    /* Excel pone entre comillas las celdas que traen un salto de renglón adentro (por ejemplo el nombre del vendedor
       en dos renglones). Hay que leerlas como una sola celda, si no esa unidad se pierde. */
    const tsv = t => { const R = []; let f = [], c = '', q = false; t = String(t || '').replace(/\r\n?/g, '\n');
      for (let i = 0; i < t.length; i++) { const ch = t[i];
        if (q) { if (ch === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch === '\n' ? ' ' : ch; }
        else if (ch === '"' && c === '') q = true;
        else if (ch === '\t') { f.push(c); c = ''; }
        else if (ch === '\n') { f.push(c); R.push(f); f = []; c = ''; }
        else c += ch; }
      f.push(c); R.push(f); return R; };
    const filas = tsv(texto).map(l => l.map(x => String(x).replace(/\s+/g, ' ').trim())).filter(c => c.some(x => x));
    if (!filas.length) throw new Error('No hay nada que importar.');
    let hi = -1, H = [], col;
    for (let i = 0; i < Math.min(filas.length, 15); i++) { const h = filas[i].map(N); if (h.some(x => /^inv(entario)?\.?$|^no\.? ?inv/.test(x)) && h.some(x => /^serie|^vin/.test(x))) { hi = i; H = h; break; } }
    if (hi >= 0) {
      const g = (re, desde) => { for (let i = desde || 0; i < H.length; i++) if (re.test(H[i])) return i; return -1; };
      const iDias = g(/^dias sep/), iFsep = g(/^fecha sep/);
      col = { clase: g(/^clase/), inv: g(/^inv(entario)?\.?$|^no\.? ?inv/), modelo: g(/^modelo$/), version: g(/^version/), unidad: g(/^(unidad|descripcion)/), anio: g(/^ano/), color: g(/^color( ext\w*)?$/),
        interior: g(/^(color )?int\w*/), serie: g(/^serie|^vin/), ubic: g(/^ubicacion/), vendedor: g(/^vendedor/, iDias >= 0 ? iDias : 0), gerente: g(/^gerente/, iFsep >= 0 ? iFsep : 0), fsep: iFsep, dias: iDias, diasInv: g(/^dias inv/) };
      if (col.unidad < 0 && col.modelo < 0) throw new Error('No encontré la columna de la unidad (Modelo). Copia también el renglón de encabezados.');
    } else col = { clase: -1, inv: 0, unidad: 1, serie: 2, color: 3, anio: 4, interior: -1, vendedor: -1, gerente: -1, fsep: -1, dias: -1, diasInv: -1, modelo: -1, version: -1, ubic: -1 };
    const cel = (c, k) => col[k] >= 0 && col[k] < c.length ? String(c[col[k]] || '').trim() : '';
    const out = [], vistos = {}; let ign = 0;
    filas.slice(hi >= 0 ? hi + 1 : 0).forEach(c => {
      const inv = cel(c, 'inv').replace(/\D/g, '') || cel(c, 'inv'), serie = cel(c, 'serie').toUpperCase().replace(/\s/g, '');
      if (!inv || serie.length < 10) { ign++; return; }
      let uni = cel(c, 'unidad'); if (!uni) { const m = cel(c, 'modelo'), v = cel(c, 'version'); uni = v && m.toUpperCase().indexOf(v.toUpperCase()) < 0 ? m + ' ' + v : (m || v); }
      let clase = cel(c, 'clase').toUpperCase(); if (/^NUEV/.test(clase)) clase = 'NU'; else if (/^DEM/.test(clase)) clase = 'DEMO';
      const dias = cel(c, 'dias').replace(/\D/g, '');
      const fila = [inv, uni.toUpperCase(), serie, cel(c, 'color').toUpperCase(), cel(c, 'anio').replace(/\D/g, '').slice(0, 4), clase, cel(c, 'interior').toUpperCase(),
        cel(c, 'vendedor').toUpperCase(), cel(c, 'gerente').toUpperCase(), cel(c, 'fsep'), dias === '0' ? '' : dias, cel(c, 'diasInv').replace(/\D/g, ''), cel(c, 'ubic').toUpperCase()];
      if (vistos[inv] !== undefined) out[vistos[inv]] = fila; else { vistos[inv] = out.length; out.push(fila); }
    });
    return { filas: out, ign: ign, enc: hi >= 0 };
  }

  const API = {
    /* ---------- sesión ---------- */
    async apiLogin(usuario, pass) {
      const { error } = await db.auth.signInWithPassword({ email: correo(usuario), password: String(pass || '') });
      if (error) throw new Error(/rate|too many/i.test(error.message) ? 'Demasiados intentos. Espera 10 minutos.' : 'Usuario o contraseña incorrectos.');
      try { const { data } = await db.auth.getSession(); sessionStorage.setItem('gwm_uid', data.session.user.id); } catch (e) {}
      try { return await rpc('api_login'); }
      catch (e) { await db.auth.signOut({ scope: 'local' }); throw new Error('Tu usuario no tiene rol asignado. Pídele al gerente que lo active.'); }
    },
    apiBundle: (t, vr, va, all) => rpc('api_bundle', { vr: vr || '', va: va || '', p_all: !!all }),
    async apiCambiarClave(usuario, actual, nueva) {
      nueva = String(nueva || '');
      if (nueva.length < 6) throw new Error('La contraseña nueva debe tener al menos 6 caracteres.');
      if (nueva.length > 64) throw new Error('La contraseña es demasiado larga.');
      if (nueva === String(actual)) throw new Error('La contraseña nueva debe ser distinta a la actual.');
      const c = await entrarTemp(usuario, actual);
      const { error } = await c.auth.updateUser({ password: nueva });
      await c.auth.signOut({ scope: 'local' });
      if (error) throw new Error('No se pudo cambiar la contraseña: ' + error.message);
      return { ok: true };
    },

    /* ---------- público ---------- */
    apiGetPublicConfig: () => rpc('api_boot').then(b => b.cfg),
    apiCreateRecord: (d, tok, vr) => rpc('api_crear_registro', { d: d || {}, vr: vr || '' }),
    apiGetRol: fecha => rpc('api_get_rol', { p_fecha: String(fecha || '') }),

    /* ---------- asistencia con QR ---------- */
    async apiAsistencia(usuario, pass, scan) {
      if (!scan) throw new Error('Escanea el QR de hoy en la agencia para registrar tu asistencia.');
      const c = await entrarTemp(usuario, pass);
      const { data, error } = await c.rpc('api_asistencia', { p_scan: scan });
      await c.auth.signOut({ scope: 'local' });
      if (error) throw err(error.message);
      return data;
    },
    async apiQrUrl() {
      const tok = await rpc('api_qr');
      return location.origin + location.pathname + '?a=' + encodeURIComponent(tok);
    },

    /* ---------- clientes de piso ---------- */
    apiUpdateRecord: (t, id, ch, vr) => rpc('api_update_record', { p_id: id, ch: ch || {}, vr: vr || '' }),
    apiSetSubido: (t, id, val, vr) => rpc('api_set_subido', { p_id: id, val: !!val, vr: vr || '' }),
    apiAddComment: (t, id, texto, vr) => rpc('api_add_comment', { p_id: id, texto: String(texto || ''), vr: vr || '' }),
    apiDeleteRecord: (t, id) => rpc('api_delete_record', { p_id: id }),
    apiReasignar: (t, ids, nuevo) => rpc('api_reasignar', { ids: (ids || []).map(String), nuevo: String(nuevo || '') }),

    /* ---------- configuración y rol de piso ---------- */
    apiSaveConfig: (t, conf) => rpc('api_save_config', { conf: conf || {} }),
    apiSaveRol: (t, fecha, items) => rpc('api_save_rol', { p_fecha: String(fecha || ''), items: items || [] }),

    /* ---------- solicitudes ---------- */
    apiSolList: (t, v) => rpc('api_sol_list', { p_ver: v || '' }),
    apiSolBanco: (t, id, b, e) => rpc('api_sol_banco', { p_id: id, banco: String(b || ''), estatus: String(e || '') }),
    apiSolBancoLote: (t, id, c) => rpc('api_sol_banco_lote', { p_id: id, cambios: c || [] }),
    apiSolBancos: (t, l) => rpc('api_sol_bancos', { lista: l || [] }),
    apiSolComment: (t, id, x) => rpc('api_sol_comment', { p_id: id, texto: String(x || '') }),
    apiSolReasignar: (t, id, n) => rpc('api_sol_reasignar', { p_id: id, nuevo: String(n || '') }),
    async apiSolBorrar(t, id) {
      const r = await rpc('api_sol_borrar', { p_id: id });
      try { const l = await listar(id); if (l.length) await EXP().remove(l.map(f => f.id)); } catch (e) {}
      return r;
    },
    async apiSolDetail(t, id) {
      const [d, files] = await Promise.all([rpc('api_sol_detalle', { p_id: id }), listar(id)]);
      let datos = [];
      if (d.resp && d.resp.__ts) d.resp.__ts = new Date(d.resp.__ts).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });
      if (d.resp) datos = ETIQ.map(e => [e[1], String(d.resp[e[0]] || '').trim()]).filter(p => p[1]);
      if (!datos.length && Array.isArray(d.datos)) datos = d.datos;
      return { datos: datos, files: files };
    },
    async apiSolFile(t, id, fid) {
      await checa();
      const { data, error } = await EXP().download(fid);
      if (error) throw new Error('No se pudo abrir el archivo.');
      return { name: fid.split('/').pop(), mime: data.type || mimeDe(fid), b64: await b64De(data) };
    },
    async apiSolUpload(t, id, nombre, mime, b64) {
      if (!/^(image\/|application\/pdf)/.test(String(mime))) throw new Error('Solo imágenes o PDF.');
      if (String(b64).length > 12e6) throw new Error('Archivo muy pesado (máximo ~9 MB).');
      await subir(id, nombre, mime, b64, false);
      return { ok: true };
    },
    apiVinculos: () => rpc('api_vinculos'),

    /* ---------- emitir solicitud BBVA ---------- */
    apiEmitList: () => rpc('api_emit_list'),
    async apiEmitPrev(t, i) { return emiFields(await rpc('api_emit_prev', { p_i: +i })); },
    async apiEmitFondo() {
      const [a, b] = await Promise.all(['bbva/fondo-a.jpg', 'bbva/fondo-b.jpg'].map(u => fetch(u).then(r => { if (!r.ok) throw new Error('Falta la plantilla de BBVA.'); return r.blob(); }).then(b64De)));
      return JSON.stringify({ a: a, b: b });
    },
    async apiEmitir(t, i, f, asesor, prep, p64) {
      if (!p64) throw new Error('No se pudo generar el PDF. Revisa tu internet e inténtalo de nuevo.');
      const sol = await rpc('api_emitir', { p_i: +i, f: f || {}, p_asesor: String(asesor || '') });
      const nombre = ('SOLICITUD BBVA - ' + sol.nombre).replace(/[\\/:*?"<>|]/g, ' ') + '.pdf';
      const id = await subir(sol.id, nombre, 'application/pdf', p64, true);
      return { sol: sol, pdf: { id: id, name: nombre, mime: 'application/pdf', b64: p64 } };
    },

    /* ---------- bitácora de entregas ---------- */
    apiBitEstado: (t, fecha) => rpc('api_bit_estado', { p_fecha: String(fecha || '') }),
    apiBitSolicitar: (t, d) => rpc('api_bit_solicitar', { d: d || {} }),
    apiBitAgregar: (t, d) => rpc('api_bit_agregar', { d: d || {} }),
    apiBitDecidir: (t, id, ok) => rpc('api_bit_decidir', { p_id: String(id), p_ok: !!ok }),
    apiBitGuardar: (t, id, d) => rpc('api_bit_guardar', { p_id: String(id), d: d || {} }),
    apiBitBorrar: (t, id) => rpc('api_bit_borrar', { p_id: String(id) }),
    apiBitOrden: (t, fecha, ids) => rpc('api_bit_orden', { p_fecha: String(fecha || ''), ids: ids || [] }),

    /* ---------- placas (prueba de manejo) ---------- */
    apiPlacasEstado: () => rpc('api_placas_estado'),
    apiPlacasIniciar: (placa, d) => rpc('api_placas_iniciar', { p_placa: String(placa || ''), d: d || {} }),
    apiPlacasDetener: placa => rpc('api_placas_detener', { p_placa: String(placa || '') }),
    apiPlacasCancelar: (t, placa) => rpc('api_placas_cancelar', { p_placa: String(placa || '') }),
    apiPlacasHistorial: () => rpc('api_placas_historial'),
    apiPlacasMarcar: (t, id, v) => rpc('api_placas_marcar', { p_id: String(id), valor: !!v }),
    apiPlacasFolio: (t, id, folio) => rpc('api_placas_folio', { p_id: String(id), folio: String(folio || '') }),
    apiPlacasBorrar: (t, id) => rpc('api_placas_borrar', { p_id: String(id) }),
    apiPlacasCfg: (t, c) => rpc('api_placas_cfg', { c: c || {} }),

    /* ---------- KPI's ---------- */
    apiKpi: (t, mes) => rpc('api_kpi', { p_mes: String(mes || '') }),
    apiKpiSet: (t, mes, asesor, campo, valor) => rpc('api_kpi_set', { p_mes: String(mes || ''), p_asesor: String(asesor || ''), campo: String(campo || ''), valor: valor == null ? '' : String(valor) }),
    apiKpiOrden: (t, lista) => rpc('api_kpi_orden', { lista: lista || [] }),
    apiKpiCopiar: (t, mes) => rpc('api_kpi_copiar', { p_mes: String(mes || '') }),
    apiKpiDiaGet: (t, fecha) => rpc('api_kpi_dia_get', { p_fecha: String(fecha || '') }),
    apiKpiDia: (t, fecha, tipo, mapa) => rpc('api_kpi_dia', { p_fecha: String(fecha || ''), tipo: String(tipo || ''), mapa: mapa || {} }),

    /* ---------- facturador ---------- */
    apiFactBoot: () => rpc('api_fact_boot'),
    async apiFactCatalogos() {
      const f = await rpc('api_mis_flags');
      if (!f.fact) throw new Error('Tu acceso a Facturador no está activo. Pídeselo al administrador de accesos.');
      const r = await fetch('catalogos.json'); if (!r.ok) throw new Error('Faltan los catálogos del Facturador.'); return r.json();
    },
    apiFactLista: () => rpc('api_fact_lista'),
    async apiFactGet(t, ref) {
      const r = await rpc('api_fact_get', { ref: String(ref || '') });
      r.files = await listarF('f/' + r.item.folio);
      return r;
    },
    apiFactGuardar: (t, d) => rpc('api_fact_guardar', { d: d || {} }),
    async apiFactSubir(t, folio, nombre, mime, b64) {
      if (String(b64).length > 14e6) throw new Error('Archivo muy pesado.');
      const nm = limpiaNom(nombre), ruta = 'f/' + folio + '/' + nm, blob = blobDe(b64, mime || 'application/octet-stream');
      await subirF(ruta, blob, true);
      await rpc('api_fact_subido', { p_folio: String(folio), nombre: nm, ruta: ruta, tam: blob.size });
      return { id: ruta, url: '' };
    },
    async apiFactArchivo(t, folio, nombre) {
      const f = await bajarF('f/' + folio + '/' + limpiaNom(nombre), true);
      return f ? { mime: f.mime, b64: f.b64 } : null;
    },
    apiFactCancelar: (t, folio, o) => rpc('api_fact_cancelar', { p_folio: String(folio), o: o || {} }),
    apiFactNoFactura: (t, folio, nf, qid) => rpc('api_fact_no_factura', { p_folio: String(folio), nf: String(nf || ''), p_qid: qid == null ? null : String(qid) }),
    apiFactPlacasGuardar: (t, folio, nf, p) => rpc('api_fact_placas_guardar', { p_folio: String(folio), nf: String(nf || ''), pl: p || {} }),
    apiFactBorrar: (t, folio) => rpc('api_fact_borrar', { p_folio: String(folio) }),
    apiFactMapa: (t, mp) => rpc('api_fact_mapa', { mp: mp || {} }),
    apiFactAsesores: (t, l) => rpc('api_fact_asesores', { lista: l || [] }),
    async apiFactPlantilla(t, clave) {
      const nm = PLANT[clave]; if (!nm) throw new Error('Plantilla desconocida.');
      const f = await bajarF('plantillas/' + nm, true);
      if (!f) throw new Error('Falta subir una plantilla (' + clave + '): entra a Facturador > Ajustes y súbela.');
      return { nombre: nm, b64: f.b64 };
    },
    async apiFactPlantillasEstado() {
      const l = await listarF('plantillas'), o = {};
      Object.keys(PLANT).forEach(k => { o[k] = l.some(x => x.name === PLANT[k]) ? PLANT[k] : ''; });
      return o;
    },
    async apiFactPlantillaSubir(t, clave, b64) {
      const nm = PLANT[clave]; if (!nm) throw new Error('Plantilla desconocida.');
      if (String(b64).length > 14e6) throw new Error('El archivo es muy pesado.');
      const blob = blobDe(b64, 'application/pdf');
      if (blob.size < 1000 || atob(String(b64).slice(0, 8)).slice(0, 4) !== '%PDF') throw new Error('Ese archivo no es un PDF.');
      await subirF('plantillas/' + nm, blob, true);
      return { ok: true, nombre: nm };
    },
    async apiReciboHeader() {
      const f = await rpc('api_mis_flags');
      if (!f.rec) throw new Error('Tu acceso a Aplicación de recibo no está activo. Pídeselo al administrador de accesos.');
      return b64De(await (await fetch('recibo-header.jpg')).blob());
    },

    /* ---------- cuentas (recibos aplicados) ---------- */
    apiFactCuentas: () => rpc('api_fact_cuentas'),
    apiFactCuenta: (t, folio) => rpc('api_fact_cuenta', { p_folio: String(folio) }),
    async apiFactAbonar(t, folio, ab, pdf64) {
      const id = uuid(), arch = await subirRecibo('f/' + folio + '/RECIBOS/', id, ab, pdf64);
      try { return await rpc('api_fact_abonar', { p_folio: String(folio), ab: sinImgs(ab), p_id: id, archivos: arch }); }
      catch (e) { borrarF(Object.values(arch)); throw e; }
    },
    async apiFactReciboSuelto(t, ab, pdf64) {
      const id = uuid(), arch = await subirRecibo('sueltos/', id, ab, pdf64);
      try { return await rpc('api_fact_recibo_suelto', { ab: sinImgs(ab), p_id: id, archivos: arch }); }
      catch (e) { borrarF(Object.values(arch)); throw e; }
    },
    async apiFactAbono(t, folio, id) {
      const r = await rpc('api_fact_abono', { p_folio: String(folio), p_id: id });
      const [a, b] = await Promise.all([r.imgRecRuta, r.imgFacRuta].map(x => x ? bajarF(x, true).then(f => f ? f.b64 : '') : Promise.resolve('')));
      r.imgRec = a; r.imgFac = b; delete r.imgRecRuta; delete r.imgFacRuta; delete r.ts; delete r.por; delete r.tienePdf;
      return r;
    },
    async apiFactAbonoEditar(t, folio, id, ab, pdf64) {
      const arch = await subirRecibo('f/' + folio + '/RECIBOS/', id + '-' + Date.now().toString(36), ab, pdf64);
      let r; try { r = await rpc('api_fact_abono_editar', { p_folio: String(folio), p_id: id, ab: sinImgs(ab), archivos: arch }); }
      catch (e) { borrarF(Object.values(arch)); throw e; }
      borrarF((r.__viejos || []).filter(x => x && !Object.values(arch).includes(x))); delete r.__viejos;
      return r;
    },
    apiFactAbonoVincular: (t, folio, id) => rpc('api_fact_abono_vincular', { p_folio: String(folio), p_id: id }),
    async apiFactAbonoArchivo(t, folio, id) {
      const ruta = await rpc('api_fact_abono_ruta', { p_folio: String(folio), p_id: id }), f = await bajarF(ruta);
      return { name: f.name, b64: f.b64 };
    },
    async apiFactAbonoBorrar(t, folio, id) {
      const r = await rpc('api_fact_abono_borrar', { p_folio: String(folio), p_id: id });
      borrarF(r.__viejos || []); delete r.__viejos; return r;
    },
    async apiFactCfdiSubir(t, folio, nombre, b64, det) {
      if (String(b64 || '').length > 14e6) throw new Error('El archivo es muy pesado.');
      const blob = blobDe(b64, 'application/pdf');
      if (blob.size < 1000 || atob(String(b64).slice(0, 8)).slice(0, 4) !== '%PDF') throw new Error('Ese archivo no es un PDF.');
      const ruta = 'f/' + folio + '/' + limpiaNom('FACTURA ' + (String(det || '').trim().toUpperCase() || folio) + '.pdf');
      await subirF(ruta, blob, true);
      const r = await rpc('api_fact_cfdi_set', { p_folio: String(folio), ruta: ruta, det: String(det || '') });
      if (r.__viejo) borrarF([r.__viejo]); delete r.__viejo;
      return r;
    },
    async apiFactCfdiArchivo(t, folio) {
      const f = await bajarF(await rpc('api_fact_cfdi_ruta', { p_folio: String(folio) }));
      return { name: f.name, b64: f.b64 };
    },

    /* ---------- inventario y apartados ---------- */
    apiInvVer: () => rpc('api_inv_ver'),
    async apiInvPegar(t, texto, reemplazar) {
      const x = invParse(texto);
      return rpc('api_inv_guardar', { filas: x.filas, reemplazar: !!reemplazar, ign: x.ign, encabezados: x.enc });
    },
    apiInvBorrar: (t, inv) => rpc('api_inv_borrar', { p_inv: String(inv) }),
    async apiInvApartar(t, inv, cliente, mime, b64, asesor) {
      b64 = String(b64 || ''); mime = String(mime || 'image/jpeg');
      if (String(cliente || '').trim().length < 3) throw new Error('Escribe el nombre del cliente.');
      if (b64.length < 200) throw new Error('Sube o toma la foto del recibo de apartado.');
      if (b64.length > 12e6) throw new Error('La foto pesa demasiado.');
      if (!/^image\/(jpeg|png|webp)$/.test(mime)) throw new Error('El recibo debe ser una foto.');
      const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
      const ruta = 'apartados/' + limpiaNom('APARTADO ' + inv + ' ' + new Date().toISOString().slice(0, 10) + ' ' + String(cliente).slice(0, 40) + ' ' + uuid().slice(0, 6)) + '.' + ext;
      await subirF(ruta, blobDe(b64, mime), false);
      try { return await rpc('api_inv_apartar', { p_inv: String(inv), cliente: String(cliente), ruta: ruta, mime: mime, p_asesor: String(asesor || '') }); }
      catch (e) { borrarF([ruta]); throw e; }
    },
    apiInvLiberar: (t, inv) => rpc('api_inv_liberar', { p_inv: String(inv) }),
    async apiInvRecibo(t, id) {
      const r = await rpc('api_inv_recibo', { p_id: String(id) }); if (!r || !r.ruta) return null;
      const f = await bajarF(r.ruta, true); return f ? { mime: r.mime || f.mime, b64: f.b64 } : null;
    },

    /* ---------- post-venta ---------- */
    apiPvLista: () => rpc('api_pv_lista'),
    apiPvEntregar: (t, folio) => rpc('api_pv_entregar', { p_folio: String(folio) }),
    apiPvDeshacer: (t, folio) => rpc('api_pv_deshacer', { p_folio: String(folio) }),
    apiPvSeg: (t, folio, n, on) => rpc('api_pv_seg', { p_folio: String(folio), n: +n, p_on: on === true || on === 'true' }),
    apiPvTipo: (t, folio, tipo) => rpc('api_pv_tipo', { p_folio: String(folio), p_tipo: String(tipo || '') }),
    async apiPvDoc(t, folio, k, nombre, b64) {
      if (!b64 || String(b64).length > 14e6) throw new Error('Archivo vacío o muy pesado.');
      const nm = limpiaNom(nombre).replace(/(\.pdf)?$/i, '.pdf'), ruta = 'f/' + folio + '/POST-VENTA/' + nm, blob = blobDe(b64, 'application/pdf');
      await subirF(ruta, blob, true);
      const r = await rpc('api_pv_doc_set', { p_folio: String(folio), k: String(k), info: { id: ruta, name: nm, size: blob.size } });
      if (r.__viejo && r.__viejo !== ruta) borrarF([r.__viejo]); delete r.__viejo;
      return r;
    },
    async apiPvDocGet(t, folio, k) {
      const r = await rpc('api_pv_doc_ruta', { p_folio: String(folio), k: String(k) }), f = await bajarF(r.ruta);
      return { name: r.name || f.name, b64: f.b64 };
    },
    async apiPvDocDel(t, folio, k) {
      const r = await rpc('api_pv_doc_del', { p_folio: String(folio), k: String(k) });
      if (r.__viejo) borrarF([r.__viejo]); return { ok: true };
    },
    apiPvRecibos: (t, folio) => rpc('api_pv_recibos', { p_folio: String(folio) }),
    async apiPvReciboPdf(t, folio, id) {
      const f = await bajarF(await rpc('api_pv_recibo_ruta', { p_folio: String(folio), p_id: id }));
      return { name: f.name, b64: f.b64 };
    },

    /* ---------- accesos de asesores (solo Ivan) ---------- */
    apiAccLista: () => rpc('api_acc_lista'),
    apiAccPlan: (t, asesor, plan) => rpc('api_acc_plan', { p_asesor: String(asesor || ''), p_plan: String(plan || '') }),
    apiAccSet: (t, asesor, mod, on) => rpc('api_acc_set', { p_asesor: String(asesor || ''), modulo: String(mod || ''), p_on: on === true || on === 'true' }),

    /* ---------- bitácora: facturas pagadas para llenar la solicitud ---------- */
    apiBitFacturas: () => rpc('api_bit_facturas'),
    /* Alta de cliente: se guarda con sus documentos y el Facturador la reusa por nombre */
    /* Usuarios (gerente) */
    apiUsrLista: () => rpc('api_usr_lista'),
    apiUsrAlta: (t, u, c, r, a) => rpc('api_usr_alta', { p_usuario: u, p_clave: c, p_rol: r, p_asesor: a || '' }),
    apiUsrEditar: (t, u, r, a, act) => rpc('api_usr_editar', { p_usuario: u, p_rol: r, p_asesor: a || '', p_activo: !!act }),
    apiUsrClave: (t, u, c) => rpc('api_usr_clave', { p_usuario: u, p_clave: c }),
    /* Contratos por banco (F&I) */
    apiContratos: (t, banco, mes) => rpc('api_contratos', { p_banco: banco || '', p_mes: mes || '' }),
    apiContratosMeta: (t, banco, mes, n) => rpc('api_contratos_meta', { p_banco: banco || '', p_mes: mes, p_meta: n }),
    apiAltaPiso: () => rpc('api_alta_piso'),
    /* Pantalla de inicio: números de las tarjetas según el rol */
    apiInicio: () => rpc('api_inicio'),
    apiAltaBuscar: (t, nombre) => rpc('api_alta_buscar', { p_nombre: String(nombre || '') }),
    async apiAltaGuardar(t, d, archivos) {
      const r = await rpc('api_alta_guardar', { d: d }), id = r.id, ok = [];
      try {
        for (const f of (archivos || [])) { await subirF('altas/' + id + '/' + f.name, blobDe(f.b64, f.mime), true); ok.push(f.name); }
      } finally { await rpc('api_alta_archivos', { p_id: id, lista: ok }); }
      return { id: id, archivos: ok };
    },
    apiAltaArchivo: (t, id, nombre) => bajarF('altas/' + id + '/' + nombre, true),
    /* Alta de cliente → Administración (sql/16) */
    apiAltaMias: () => rpc('api_alta_mias'),
    apiAltaRevLista: (t, est) => rpc('api_alta_rev_lista', { p_est: est || 'pend' }),
    apiAltaRev: (t, id, no, nota) => rpc('api_alta_rev', { p_id: id, p_no: no || '', p_nota: nota || '' }),

    /* ---------- diagnóstico ---------- */
    apiDiag: async () => ({ total: 0, pasos: [{ n: 'Servidor Supabase', ms: 0, e: '', sz: 0 }] })
  };

  /* Lo que la página usa en lugar de google.script.run */
  window.GWM_CALL = function (name, args) {
    const f = API[name];
    if (!f) return Promise.reject(new Error('Esta sección todavía no está conectada al servidor nuevo.'));
    return Promise.resolve().then(() => f.apply(null, args));
  };

  /* Arranque: listas, fecha, rol de hoy y, si se abrió desde el QR, el escaneo. */
  window.GWM_BOOT = (async function () {
    const a = new URLSearchParams(location.search).get('a') || '';
    const [boot, qr] = await Promise.all([
      rpc('api_boot'),
      a ? rpc('qr_escanear', { a: a }).catch(() => ({ state: 'bad', scan: '' })) : Promise.resolve({ state: '', scan: '' })
    ]);
    return { boot: boot, qrState: qr.state || '', scan: qr.scan || '' };
  })();
})();
