/* GWM Gonzalitos v2 — Puente entre la página (Index) y Supabase.
 * La página llama a las mismas funciones que antes (apiLogin, apiBundle, ...).
 * Aquí cada una se manda a Supabase. Si una sección todavía no está conectada, avisa. */
(function () {
  const DOMINIO = '@gwm-gonzalitos.app';
  const db = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  window.GWM_DB = db;

  const correo = u => String(u || '').trim().toLowerCase().replace(/\s+/g, '') + DOMINIO;
  const err = m => new Error(String(m || 'Error').replace(/^.*?ERROR:\s*/, ''));

  async function rpc(fn, args) {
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

  const API = {
    /* ---------- sesión ---------- */
    async apiLogin(usuario, pass) {
      const { error } = await db.auth.signInWithPassword({ email: correo(usuario), password: String(pass || '') });
      if (error) throw new Error(/rate|too many/i.test(error.message) ? 'Demasiados intentos. Espera 10 minutos.' : 'Usuario o contraseña incorrectos.');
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
