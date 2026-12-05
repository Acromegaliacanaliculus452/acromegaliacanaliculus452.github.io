/* Respaldo cifrado (AES-256-GCM, clave derivada con PBKDF2-SHA256).
   Nunca se exporta en texto plano. Importar UNE los datos, no reemplaza. */
(function () {
  const { db, logica, datos } = window.TSI;
  const ITER = 600000;

  const aB64 = (bytes) => new Promise((ok, mal) => {
    const r = new FileReader();
    r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1));
    r.onerror = () => mal(r.error);
    r.readAsDataURL(new Blob([bytes]));
  });
  const deB64 = (s) => {
    const bin = atob(s);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  };

  async function derivar(clave, sal, iter) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(clave), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: sal, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  async function crear(clave) {
    const fotos = [];
    for (const f of await db.todos('fotos')) {
      const c = Object.assign({}, f);
      if (f.blob) { c.datos = await aB64(f.blob); c.mime = f.blob.type; delete c.blob; }
      fotos.push(c);
    }
    const paquete = {
      ordenes: await db.todos('ordenes'),
      clientes: await db.todos('clientes'),
      negocio: (await db.uno('ajustes', 'negocio')) || null,
      fotos
    };
    const sal = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const k = await derivar(clave, sal, ITER);
    const cifrado = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(JSON.stringify(paquete)));
    const sobre = { app: 'tsi-taller', version: 1, fecha: datos.ahora(), iter: ITER, sal: await aB64(sal), iv: await aB64(iv), datos: await aB64(cifrado) };
    const l = await datos.local();
    l.ultimoRespaldo = sobre.fecha;
    await datos.guardarLocal(l);
    return new Blob([JSON.stringify(sobre)], { type: 'application/json' });
  }

  async function importar(archivo, clave) {
    let sobre;
    try { sobre = JSON.parse(await archivo.text()); } catch (e) { throw new Error('El archivo no es un respaldo válido.'); }
    if (sobre.app !== 'tsi-taller') throw new Error('Este archivo no es un respaldo de TSI TechControl.');
    let paquete;
    try {
      const k = await derivar(clave, deB64(sobre.sal), sobre.iter);
      const plano = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deB64(sobre.iv) }, k, deB64(sobre.datos));
      paquete = JSON.parse(new TextDecoder().decode(plano));
    } catch (e) { throw new Error('Clave incorrecta o archivo dañado.'); }

    const ordenes = logica.unirColeccion(await db.todos('ordenes'), paquete.ordenes || [], logica.unirOrden);
    const clientes = logica.unirColeccion(await db.todos('clientes'), paquete.clientes || []);
    const remotas = (paquete.fotos || []).map((f) => {
      const c = Object.assign({}, f);
      if (f.datos) { c.blob = new Blob([deB64(f.datos)], { type: f.mime }); delete c.datos; delete c.mime; }
      return c;
    });
    const locales = new Map((await db.todos('fotos')).map((f) => [f.id, f]));
    const fotos = remotas.filter((r) => {
      const l = locales.get(r.id);
      return !l || String(r.actualizado) > String(l.actualizado);
    });
    const lote = { ordenes: ordenes.cambios, clientes: clientes.cambios, fotos };
    const miNegocio = await db.uno('ajustes', 'negocio');
    if (paquete.negocio && (!miNegocio || paquete.negocio.actualizado > miNegocio.actualizado)) lote.ajustes = [paquete.negocio];
    await db.guardarLote(lote);
    return { ordenes, clientes, fotos: fotos.length };
  }

  window.TSI.respaldo = { crear, importar };
})();
