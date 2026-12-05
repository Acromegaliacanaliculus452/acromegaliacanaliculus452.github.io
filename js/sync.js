/* Sincronización entre dispositivos a través de una "nube" (Google Drive, ver drive.js).
   Todo viaja cifrado con una llave compartida:
   - un archivo de datos (órdenes, clientes, negocio y la lista de fotos);
   - un archivo por foto, que se sube y se baja una sola vez.
   La llave compartida va dentro del archivo de datos, envuelta con la clave maestra. */
(function (raiz) {
  const C = raiz.TSI && raiz.TSI.cifrado ? raiz.TSI.cifrado : require('./cifrado.js');
  const L = raiz.TSI && raiz.TSI.logica ? raiz.TSI.logica : require('./logica.js');
  const NOMBRE_DATOS = 'tsi-techcontrol-datos.sync';
  const nombreFoto = (id) => `tsi-foto-${id}.bin`;
  const aTexto = new TextEncoder(), deTexto = new TextDecoder();
  const porId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

  const crearCabecera = async (bytes, clave, iter) => Object.assign({ fecha: new Date().toISOString() }, await C.envolver(bytes, clave, iter));
  const abrirCabecera = (cabecera, clave) => C.desenvolver(cabecera, clave);

  function leerSobre(bytes) {
    let s;
    try { s = JSON.parse(deTexto.decode(bytes)); } catch (e) { throw new Error('El archivo de la nube está dañado.'); }
    if (s.app !== 'tsi-techcontrol-sync') throw new Error('El archivo de la nube no es de TSI TechControl.');
    return s;
  }
  async function empacar(llave, cabecera, paquete) {
    const { iv, ct } = await C.cifrar(llave, aTexto.encode(JSON.stringify(paquete)), 'sync-datos');
    return aTexto.encode(JSON.stringify({ app: 'tsi-techcontrol-sync', version: 1, cabecera, iv: C.aB64(iv), datos: C.aB64(ct) }));
  }
  async function desempacar(llave, bytes) {
    const s = leerSobre(bytes);
    try {
      const plano = await C.descifrar(llave, C.deB64(s.iv), C.deB64(s.datos), 'sync-datos');
      return { cabecera: s.cabecera, paquete: JSON.parse(deTexto.decode(plano)) };
    } catch (e) { throw new Error('Los datos de la nube están protegidos con otra llave. Desconecta este dispositivo y vuelve a conectarlo.'); }
  }
  async function cifrarFoto(llave, id, blob) {
    const { iv, ct } = await C.cifrar(llave, await blob.arrayBuffer(), 'sync-foto|' + id);
    const u = new Uint8Array(iv.length + ct.length);
    u.set(iv); u.set(ct, iv.length);
    return u;
  }
  const descifrarFoto = (llave, id, bytes) => C.descifrar(llave, bytes.slice(0, 12), bytes.slice(12), 'sync-foto|' + id);

  const sinContenido = (f) => { const r = Object.assign({}, f); delete r.tieneArchivo; delete r.blob; return r; };

  /* Primera conexión de un dispositivo: adopta la llave de la nube o crea una nueva. */
  async function conectar({ nube, clave, iter, validarNueva }) {
    const existente = (await nube.listar()).filter((a) => a.nombre === NOMBRE_DATOS).sort(porId)[0];
    if (existente) {
      const cabecera = leerSobre(await nube.bajar(existente.id)).cabecera;
      let bytes;
      try { bytes = await abrirCabecera(cabecera, clave); } catch (e) { throw new Error('Esa clave no abre los datos que ya están en la nube. Usa la clave maestra del dispositivo donde activaste la sincronización.'); }
      return { bytes, cabecera, nuevo: false };
    }
    if (validarNueva) await validarNueva(clave); // si es el primero, la clave debe ser la de este equipo
    const bytes = C.aleatorio(32);
    return { bytes, cabecera: await crearCabecera(bytes, clave, iter), nuevo: true };
  }

  /* Trae a este dispositivo lo que haya en un paquete de la nube. */
  async function traer({ db, nube, llave, paquete, porNombre, resumen, pendientes, avisar }) {
    /* "En turno": nadie más guarda entre que se lee y se escribe la unión. */
    await db.enTurno(async () => {
      const ordenes = L.unirColeccion(await db.todos('ordenes'), paquete.ordenes || [], L.unirOrden);
      const clientes = L.unirColeccion(await db.todos('clientes'), paquete.clientes || []);
      const lote = { ordenes: ordenes.cambios, clientes: clientes.cambios };
      const mio = await db.uno('ajustes', 'negocio');
      if (paquete.negocio && (!mio || String(paquete.negocio.actualizado) > String(mio.actualizado))) {
        lote.ajustes = [paquete.negocio];
        resumen.recibidos++;
      }
      resumen.recibidos += ordenes.nuevos + ordenes.actualizados + clientes.nuevos + clientes.actualizados;
      await db.guardarLote(lote, true);
    });

    const mias = new Map((await db.fotosMeta()).map((f) => [f.id, f]));
    for (const r of paquete.fotos || []) {
      const l = mias.get(r.id);
      if (r.borrado) {
        if (!l || !l.borrado) { await db.guardar('fotos', sinContenido(r), true); if (l) resumen.recibidos++; }
        continue;
      }
      if (l) continue; // ya la tengo, o la eliminé aquí
      const archivo = porNombre.get(nombreFoto(r.id));
      if (!archivo) { pendientes.set(r.id, r); continue; }
      try {
        avisar('Descargando fotos… ' + (resumen.fotosBajadas + 1));
        const plano = await descifrarFoto(llave, r.id, await nube.bajar(archivo.id));
        const foto = sinContenido(r);
        delete foto.mime;
        foto.blob = new Blob([plano], { type: r.mime || 'image/jpeg' });
        await db.guardar('fotos', foto, true);
        resumen.fotosBajadas++;
        resumen.recibidos++;
        pendientes.delete(r.id);
      } catch (e) {
        if (e.sesion || e.red) throw e;
        pendientes.set(r.id, r); // archivo dañado: se conserva la referencia y se reintenta luego
      }
    }
  }

  async function unaVuelta({ db, nube, llave, cabecera, avisar, resumen }) {
    avisar('Revisando la nube…');
    const archivos = await nube.listar();
    const porNombre = new Map(archivos.map((a) => [a.nombre, a]));
    const deDatos = archivos.filter((a) => a.nombre === NOMBRE_DATOS).sort(porId);
    const pendientes = new Map();
    let cabeceraFinal = cabecera, primero = null;

    for (const archivo of deDatos) {
      const { cabecera: c, paquete } = await desempacar(llave, await nube.bajar(archivo.id));
      if (!primero) primero = { archivo, paquete, cabecera: c };
      if (c.fecha > cabeceraFinal.fecha) cabeceraFinal = c;
      await traer({ db, nube, llave, paquete, porNombre, resumen, pendientes, avisar });
    }

    const locales = await db.fotosMeta();
    const porSubir = locales.filter((f) => !f.borrado && f.tieneArchivo && !porNombre.has(nombreFoto(f.id)));
    for (const [n, f] of porSubir.entries()) {
      avisar(`Subiendo fotos… ${n + 1} de ${porSubir.length}`);
      const completa = await db.uno('fotos', f.id);
      if (!completa.blob) continue; // la quitaron mientras se sincronizaba
      await nube.crear(nombreFoto(f.id), await cifrarFoto(llave, f.id, completa.blob));
      resumen.fotosSubidas++;
    }

    const ids = new Set(locales.map((f) => f.id));
    const paquete = {
      ordenes: (await db.todos('ordenes')).sort(porId),
      clientes: (await db.todos('clientes')).sort(porId),
      negocio: (await db.uno('ajustes', 'negocio')) || null,
      fotos: locales.map(sinContenidoConTipo).concat([...pendientes.values()].filter((f) => !ids.has(f.id))).sort(porId)
    };

    const hayCambios = !primero || deDatos.length > 1 || L.comparable(primero.paquete) !== L.comparable(paquete) || primero.cabecera.fecha !== cabeceraFinal.fecha;
    if (hayCambios) {
      /* Si el otro dispositivo escribió mientras tanto, se repite la vuelta para no pisarlo. */
      const ahora = (await nube.listar()).filter((a) => a.nombre === NOMBRE_DATOS);
      const igual = primero
        ? ahora.length === deDatos.length && deDatos.every((a) => ahora.some((b) => b.id === a.id && b.version === a.version))
        : ahora.length === 0;
      if (!igual) return null;
      avisar('Guardando en la nube…');
      const bytes = await empacar(llave, cabeceraFinal, paquete);
      if (primero) await nube.actualizar(primero.archivo.id, bytes);
      else await nube.crear(NOMBRE_DATOS, bytes);
      for (const extra of deDatos.slice(1)) await nube.borrar(extra.id);
      resumen.enviado = true;
    }
    for (const f of paquete.fotos) {
      const archivo = f.borrado && porNombre.get(nombreFoto(f.id));
      if (archivo) await nube.borrar(archivo.id);
    }
    resumen.pendientes = paquete.fotos.filter((f) => !f.borrado && pendientes.has(f.id) && !ids.has(f.id)).length;
    resumen.repetidos = L.numerosRepetidos(paquete.ordenes);
    return { cabecera: cabeceraFinal, resumen };
  }

  /* Metadatos de una foto tal como viajan en el archivo de datos. */
  function sinContenidoConTipo(f) {
    const r = sinContenido(f);
    if (r.borrado) delete r.mime;
    return r;
  }

  async function sincronizar({ db, nube, llave, cabecera, avisar = () => {} }) {
    const resumen = { recibidos: 0, fotosSubidas: 0, fotosBajadas: 0, pendientes: 0, enviado: false, repetidos: [] };
    for (let intento = 0; intento < 3; intento++) {
      const r = await unaVuelta({ db, nube, llave, cabecera, avisar, resumen });
      if (r) return r;
    }
    throw new Error('El otro dispositivo está sincronizando. Intenta de nuevo en un momento.');
  }

  const api = { NOMBRE_DATOS, nombreFoto, crearCabecera, abrirCabecera, empacar, desempacar, conectar, sincronizar };
  raiz.TSI = raiz.TSI || {};
  raiz.TSI.sync = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
