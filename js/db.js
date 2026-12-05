/* Base de datos local (IndexedDB). Si la app tiene clave maestra, todo lo sensible se
   guarda cifrado. Mientras está bloqueada, las lecturas y escrituras esperan el desbloqueo
   (así no se pierde una foto que llega justo cuando se bloqueó). */
(function () {
  const { cifrado } = window.TSI;
  const NOMBRE = 'tsi-taller'; // nombre interno antiguo: si se cambia, no aparecen los datos guardados
  const VERSION = 1;
  const ALMACENES = ['ordenes', 'clientes', 'fotos', 'ajustes'];
  let abierta, llave = null, protegido = false, alCambiar = () => {};
  const esperando = [];

  function abrir() {
    if (!abierta) {
      abierta = new Promise((ok, mal) => {
        const p = indexedDB.open(NOMBRE, VERSION);
        p.onupgradeneeded = () => {
          const db = p.result;
          db.createObjectStore('ordenes', { keyPath: 'id' });
          db.createObjectStore('clientes', { keyPath: 'id' });
          db.createObjectStore('fotos', { keyPath: 'id' }).createIndex('ordenId', 'ordenId');
          db.createObjectStore('ajustes', { keyPath: 'id' });
        };
        p.onsuccess = () => ok(p.result);
        p.onerror = () => mal(p.error);
      });
    }
    return abierta;
  }

  async function tx(almacenes, modo, trabajo) {
    const db = await abrir();
    return new Promise((ok, mal) => {
      const t = db.transaction(almacenes, modo);
      let resultado;
      const pedido = trabajo(t);
      if (pedido) pedido.onsuccess = () => { resultado = pedido.result; };
      t.oncomplete = () => ok(resultado);
      t.onerror = () => mal(t.error);
      t.onabort = () => mal(t.error);
    });
  }
  const crudos = (a) => tx([a], 'readonly', (t) => t.objectStore(a).getAll());
  const poner = (a, v) => tx([a], 'readwrite', (t) => t.objectStore(a).put(v));

  /* En "ajustes" solo van cifrados los datos del negocio y la llave de sincronización. */
  const cifrable = (a, id) => a !== 'ajustes' || id === 'negocio' || id === 'sync';
  const sincronizable = (a, id) => a !== 'ajustes' || id === 'negocio';

  const laLlave = () => (llave ? Promise.resolve(llave) : new Promise((ok) => esperando.push(ok)));
  function usarLlave(k) {
    llave = k;
    if (k) { protegido = true; esperando.splice(0).forEach((ok) => ok(k)); }
  }

  const leer = async (a, v, sinArchivo) => {
    if (v && v.cif) return cifrado.abrir(await laLlave(), a, v, sinArchivo);
    if (v && sinArchivo) {
      const r = Object.assign({}, v, v.blob ? { tieneArchivo: true, mime: v.blob.type } : {});
      delete r.blob;
      return r;
    }
    return v;
  };
  const preparar = async (a, v) => (protegido && cifrable(a, v.id) ? cifrado.sellar(await laLlave(), a, v) : v);

  const todos = async (a) => Promise.all((await crudos(a)).map((v) => leer(a, v)));
  const uno = async (a, id) => leer(a, await tx([a], 'readonly', (t) => t.objectStore(a).get(id)));
  const fotosMeta = async () => Promise.all((await crudos('fotos')).map((v) => leer('fotos', v, true)));
  async function fotosDe(ordenId) {
    const l = await tx(['fotos'], 'readonly', (t) => t.objectStore('fotos').index('ordenId').getAll(ordenId));
    return (await Promise.all(l.map((v) => leer('fotos', v)))).filter((f) => !f.borrado).sort((a, b) => a.fecha.localeCompare(b.fecha));
  }

  /* silencio: escrituras de la propia sincronización, que no deben volver a dispararla. */
  async function guardar(a, valor, silencio) {
    await poner(a, await preparar(a, valor));
    if (!silencio && sincronizable(a, valor.id)) alCambiar();
    return valor;
  }

  /* Escribe varios almacenes en una sola transacción: o entra todo o no entra nada. */
  async function guardarLote(porAlmacen, silencio) {
    const listos = {};
    for (const [a, lista] of Object.entries(porAlmacen)) listos[a] = await Promise.all(lista.map((v) => preparar(a, v)));
    await tx(Object.keys(listos), 'readwrite', (t) => {
      for (const [a, lista] of Object.entries(listos)) for (const v of lista) t.objectStore(a).put(v);
    });
    if (!silencio) alCambiar();
  }

  /* Cifra lo que aún esté sin cifrar. Se puede repetir: si se interrumpe, continúa después. */
  async function sellarPendientes() {
    if (!llave) return 0;
    let n = 0;
    for (const a of ALMACENES) {
      for (const v of await crudos(a)) {
        if (v.cif || !cifrable(a, v.id)) continue;
        await poner(a, await cifrado.sellar(llave, a, v));
        n++;
      }
    }
    return n;
  }

  const borrar = (a, id) => tx([a], 'readwrite', (t) => t.objectStore(a).delete(id));

  /* Operaciones de "leer, combinar y escribir" que no deben cruzarse entre sí. */
  let cola = Promise.resolve();
  function enTurno(tarea) {
    const r = cola.then(tarea);
    cola = r.catch(() => {});
    return r;
  }

  window.TSI.db = {
    todos, uno, guardar, guardarLote, fotosDe, fotosMeta, borrar, sellarPendientes, usarLlave, enTurno,
    marcarProtegido: () => { protegido = true; },
    estaProtegida: () => protegido,
    estaAbierta: () => !!llave,
    alEscribir: (fn) => { alCambiar = fn; }
  };
})();
