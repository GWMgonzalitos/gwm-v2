/* GWM Gonzalitos v2 — Puente entre la página (Index) y Supabase.
 * La página llama a las mismas funciones que antes (apiLogin, apiBundle, ...).
 * Aquí cada una se manda a Supabase. Si una sección todavía no está conectada, avisa. */
(function () {
  const DOMINIO = '@gwm-gonzalitos.app';
  const db = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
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
