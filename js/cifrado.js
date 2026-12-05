/* Cifrado de la app, igual que TSI Vault: AES-256-GCM y PBKDF2-SHA256 (600.000 vueltas).
   Cada dispositivo tiene una llave de datos aleatoria, guardada "envuelta" con la clave
   maestra y también con la Llave de Recuperación. La clave maestra nunca se guarda.
   (El respaldo en archivo tiene su propio formato en respaldo.js.) */
(function (raiz) {
  const ITER = 600000;
  const ALFABETO = '23456789ABCDEFGHJKMNPQRSTVWXYZ'; // sin 0, O, 1, I, L
  const aTexto = new TextEncoder(), deTexto = new TextDecoder();
  const aleatorio = (n) => crypto.getRandomValues(new Uint8Array(n));

  function aB64(datos) {
    const u = new Uint8Array(datos);
    let s = '';
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function deB64(s) {
    const b = atob(s);
    const u = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    return u;
  }

  const importar = (bytes) => crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);

  /* "contexto" queda atado al cifrado: un dato no se puede mover a otro registro sin que falle. */
  async function cifrar(llave, bytes, contexto) {
    const iv = aleatorio(12);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aTexto.encode(contexto) }, llave, bytes);
    return { iv, ct: new Uint8Array(ct) };
  }
  async function descifrar(llave, iv, ct, contexto) {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aTexto.encode(contexto) }, llave, ct));
  }

  async function derivar(secreto, sal, iter) {
    const base = await crypto.subtle.importKey('raw', aTexto.encode(secreto), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: sal, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function envolver(bytes, secreto, iter = ITER) {
    const sal = aleatorio(16);
    const { iv, ct } = await cifrar(await derivar(secreto, sal, iter), bytes, 'llave');
    return { sal: aB64(sal), iter, iv: aB64(iv), ct: aB64(ct) };
  }
  async function desenvolver(w, secreto) {
    try {
      return await descifrar(await derivar(secreto, deB64(w.sal), w.iter), deB64(w.iv), deB64(w.ct), 'llave');
    } catch (e) { throw new Error('Clave incorrecta.'); }
  }

  function generarRecuperacion() {
    let s = '';
    while (s.length < 24) {
      for (const b of aleatorio(32)) if (b < 240 && s.length < 24) s += ALFABETO[b % ALFABETO.length];
    }
    return 'TSI-' + s.match(/.{4}/g).join('-');
  }
  function normalizarRecuperacion(texto) {
    let s = String(texto || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (s.startsWith('TSI') && s.length === 27) s = s.slice(3);
    return s.length === 24 ? 'TSI-' + s.match(/.{4}/g).join('-') : '';
  }

  /* El llavero se guarda en el dispositivo. Devuelve también la llave y la recuperación (solo en memoria). */
  async function crearLlavero(clave, iter = ITER) {
    const bytes = aleatorio(32);
    const recuperacion = generarRecuperacion();
    const llavero = { id: 'llavero', v: 1, creado: new Date().toISOString(), clave: await envolver(bytes, clave, iter), recuperacion: await envolver(bytes, recuperacion, iter), huella: null };
    return { llavero, bytes, recuperacion };
  }
  const abrirConClave = (llavero, clave) => desenvolver(llavero.clave, clave);
  async function abrirConRecuperacion(llavero, texto) {
    const r = normalizarRecuperacion(texto);
    if (!r) throw new Error('La llave de recuperación está incompleta.');
    try { return await desenvolver(llavero.recuperacion, r); } catch (e) { throw new Error('Llave de recuperación incorrecta.'); }
  }

  /* ===== Registros de la base de datos ===== */
  async function sellar(llave, almacen, registro) {
    const resto = Object.assign({}, registro);
    const blob = resto.blob;
    delete resto.blob;
    delete resto.tieneArchivo;
    const m = await cifrar(llave, aTexto.encode(JSON.stringify(resto)), `${almacen}|${registro.id}|datos`);
    const s = { id: registro.id, cif: 1, iv: m.iv, d: m.ct };
    if (almacen === 'fotos') s.ordenId = registro.ordenId; // índice: solo un identificador aleatorio
    if (blob) {
      const a = await cifrar(llave, await blob.arrayBuffer(), `${almacen}|${registro.id}|archivo`);
      s.iv2 = a.iv; s.bin = a.ct; s.mime = blob.type;
    }
    return s;
  }
  /* sinArchivo: abre solo los datos (rápido), sin descifrar la imagen. */
  async function abrir(llave, almacen, s, sinArchivo) {
    const r = JSON.parse(deTexto.decode(await descifrar(llave, s.iv, s.d, `${almacen}|${s.id}|datos`)));
    if (s.bin) {
      if (sinArchivo) { r.tieneArchivo = true; r.mime = s.mime; }
      else r.blob = new Blob([await descifrar(llave, s.iv2, s.bin, `${almacen}|${s.id}|archivo`)], { type: s.mime });
    }
    return r;
  }

  const api = { ITER, aleatorio, aB64, deB64, importar, cifrar, descifrar, envolver, desenvolver, generarRecuperacion, normalizarRecuperacion, crearLlavero, abrirConClave, abrirConRecuperacion, sellar, abrir };
  raiz.TSI = raiz.TSI || {};
  raiz.TSI.cifrado = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
