/* Base de datos local (IndexedDB). Nada sale del dispositivo. */
(function () {
  const NOMBRE = 'tsi-taller';
  const VERSION = 1;
  let abierta;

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

  const todos = (a) => tx([a], 'readonly', (t) => t.objectStore(a).getAll());
  const uno = (a, id) => tx([a], 'readonly', (t) => t.objectStore(a).get(id));
  const guardar = (a, valor) => tx([a], 'readwrite', (t) => t.objectStore(a).put(valor)).then(() => valor);
  const fotosDe = (ordenId) => tx(['fotos'], 'readonly', (t) => t.objectStore('fotos').index('ordenId').getAll(ordenId))
    .then((l) => l.filter((f) => !f.borrado).sort((a, b) => a.fecha.localeCompare(b.fecha)));

  /* Escribe varios almacenes en una sola transacción: o entra todo o no entra nada. */
  const guardarLote = (porAlmacen) => tx(Object.keys(porAlmacen), 'readwrite', (t) => {
    for (const [a, lista] of Object.entries(porAlmacen)) for (const v of lista) t.objectStore(a).put(v);
  });

  window.TSI.db = { todos, uno, guardar, guardarLote, fotosDe };
})();
