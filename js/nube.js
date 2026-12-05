/* Estado de la sincronización con Google Drive y la franja superior. */
(function () {
  const { cifrado, db, datos, ui, sync, drive, seguridad } = window.TSI;
  const LISTAS = ['', 'inicio', 'ordenes', 'clientes', 'cliente', 'estadisticas', 'ajustes'];
  let estado = null, clienteId = '', ocupado = false, pendiente = false, mensaje = '', error = '', reloj;

  const conectada = () => !!(estado && estado.llave);

  async function cargar() {
    clienteId = (await datos.local()).clienteGoogle || '';
    estado = db.estaProtegida() && db.estaAbierta() ? (await db.uno('ajustes', 'sync')) || null : null;
    if (clienteId && db.estaProtegida()) drive.cargarGoogle().catch(() => {});
    franja();
    if (conectada()) programar();
  }
  function olvidar() { estado = null; clearTimeout(reloj); }

  async function guardarCliente(id) {
    const l = await datos.local();
    l.clienteGoogle = clienteId = id;
    await datos.guardarLocal(l);
    drive.olvidar();
    await drive.cargarGoogle();
  }

  const guardarEstado = () => db.guardar('ajustes', Object.assign(estado, { actualizado: datos.ahora() }), true);

  /* Debe llamarse directamente desde un toque: Google abre una ventana. */
  function pedirPermiso() {
    if (drive.hayPermiso()) return Promise.resolve();
    return drive.pedirPermiso(clienteId).catch((e) => { drive.cargarGoogle().catch(() => {}); throw e; });
  }

  async function conectar(clave) {
    const r = await sync.conectar({ nube: drive.crearNube(), clave, validarNueva: seguridad.verificarClave });
    estado = { id: 'sync', llave: cifrado.aB64(r.bytes), cabecera: r.cabecera, ultima: '' };
    await guardarEstado();
    franja();
    await correr(true);
    return r.nuevo;
  }

  async function desconectar() {
    olvidar();
    drive.olvidar();
    await db.borrar('ajustes', 'sync');
    pendiente = false; error = '';
    franja();
  }

  /* Al cambiar la clave maestra, los dispositivos nuevos deben conectarse con la nueva. */
  async function cambiarClave(nueva) {
    if (!conectada()) return;
    estado.cabecera = await sync.crearCabecera(cifrado.deB64(estado.llave), nueva);
    await guardarEstado();
    pendiente = true;
    programar();
  }

  function refrescar() {
    const vista = location.hash.replace(/^#\/?/, '').split('/')[0];
    const escribiendo = document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (LISTAS.includes(vista) && !escribiendo && !document.querySelector('.modal')) window.TSI.app.pintar(true);
    else ui.aviso('Llegaron cambios del otro equipo. Los verás al cambiar de pantalla.');
  }

  async function correr(manual) {
    if (!conectada() || !db.estaAbierta()) return;
    if (ocupado) { pendiente = true; return; }
    const mio = estado;
    ocupado = true; pendiente = false; error = '';
    try {
      const r = await sync.sincronizar({
        db, nube: drive.crearNube(), llave: await cifrado.importar(cifrado.deB64(mio.llave)), cabecera: mio.cabecera,
        avisar: (m) => { mensaje = m; franja(); }
      });
      if (estado) {
        if (r.cabecera.fecha > estado.cabecera.fecha) estado.cabecera = r.cabecera;
        estado.ultima = datos.ahora();
        await guardarEstado();
      }
      const s = r.resumen;
      if (s.repetidos.length) ui.aviso(`Hay órdenes con el mismo número (${s.repetidos.join(', ')}). Pon una letra distinta en cada equipo (Ajustes).`, true);
      else if (s.pendientes) ui.aviso(`Sincronizado, pero faltan ${s.pendientes} foto(s) por llegar. Sincroniza también el otro equipo.`, true);
      else if (manual) ui.aviso(s.recibidos || s.enviado || s.fotosSubidas ? 'Sincronizado con Google Drive' : 'Todo estaba al día');
      if (s.recibidos) refrescar();
    } catch (e) {
      console.warn(e);
      error = e.message || 'No se pudo sincronizar.';
      pendiente = true;
      if (manual) ui.aviso(error, true);
    } finally {
      ocupado = false; mensaje = '';
      franja();
      if (pendiente && !error) programar();
    }
  }

  function sincronizar() {
    if (!conectada()) return Promise.resolve();
    return pedirPermiso().then(() => correr(true)).catch((e) => { error = e.message; franja(); ui.aviso(e.message, true); });
  }

  /* Sincronización sola, sin abrir ventanas: únicamente mientras el permiso de Google siga vigente. */
  function programar() {
    clearTimeout(reloj);
    reloj = setTimeout(() => { if (drive.hayPermiso() && navigator.onLine) correr(false); else franja(); }, 6000);
  }

  function franja() {
    const f = document.querySelector('#franja');
    f.classList.toggle('oculto', !db.estaProtegida());
    if (!db.estaProtegida()) { f.replaceChildren(); return; }
    let texto = '';
    if (ocupado) texto = mensaje || 'Sincronizando…';
    else if (error) texto = '⚠️ ' + error;
    else if (conectada()) texto = pendiente ? 'Cambios sin sincronizar' : estado.ultima ? 'Sincronizado: ' + ui.fechaHora(estado.ultima) : 'Sin sincronizar todavía';
    f.innerHTML = `<span role="status">${ui.esc(texto)}</span>
      ${conectada() ? `<button type="button" class="btn sec mini" data-sync ${ocupado ? 'disabled' : ''}>☁️ Sincronizar</button>` : ''}
      <button type="button" class="btn sec mini" data-bloquear aria-label="Bloquear" title="Bloquear">🔒<span class="largo"> Bloquear</span></button>`;
    const s = f.querySelector('[data-sync]');
    if (s) s.onclick = sincronizar;
    f.querySelector('[data-bloquear]').onclick = () => seguridad.bloquear();
  }

  db.alEscribir(() => { if (conectada()) { pendiente = true; error = ''; franja(); programar(); } });
  addEventListener('online', () => { if (conectada() && pendiente) { error = ''; programar(); } });

  window.TSI.nube = {
    cargar, olvidar, guardarCliente, pedirPermiso, conectar, desconectar, cambiarClave, sincronizar, conectada,
    clienteId: () => clienteId,
    ultima: () => (estado && estado.ultima) || ''
  };
})();
