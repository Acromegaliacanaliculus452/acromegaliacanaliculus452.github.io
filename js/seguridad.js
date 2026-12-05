/* Clave maestra, pantalla de bloqueo, llave de recuperación y huella. */
(function () {
  const { cifrado, db, datos, ui } = window.TSI;
  const canal = 'BroadcastChannel' in window ? new BroadcastChannel('tsi-taller') : null;
  const MINIMO = 8;
  let llavero = null, minutos = 5, ultimaActividad = Date.now();

  const guardarLlavero = (l) => { llavero = l; return db.guardar('ajustes', l, true); };

  /* La casilla de entrada es la única que el navegador puede guardar y rellenar (pedido de Walter).
     Lleva un usuario fijo para que quede como una sola entrada. Los demás campos de clave siguen con
     ui.tipoClave: así la clave de un respaldo no reemplaza la de entrada. */
  const USUARIO = 'TSI TechControl';
  const campoUsuario = `<input type="text" name="username" autocomplete="username" value="${USUARIO}" style="display:none" readonly>`;
  /* Se llama solo con una clave ya comprobada. */
  async function recordarClave(clave) {
    if (!window.PasswordCredential) return; // otros navegadores lo ofrecen solos al ver el formulario
    try { await navigator.credentials.store(new window.PasswordCredential({ id: USUARIO, name: USUARIO, password: clave })); } catch (e) { console.warn(e); }
  }

  async function abrirCon(bytes) {
    db.usarLlave(await cifrado.importar(bytes));
    await db.enTurno(db.sellarPendientes); // termina de cifrar si algo quedó a medias
    ultimaActividad = Date.now();
  }

  function validarNueva(clave, repetida) {
    if (clave.length < MINIMO) throw new Error(`La clave debe tener al menos ${MINIMO} caracteres.`);
    if (clave !== repetida) throw new Error('Las claves no coinciden.');
  }

  /* ===== Huella o rostro (WebAuthn PRF). Es propia de cada dispositivo. ===== */
  const huellaDisponible = () => !!(window.PublicKeyCredential && navigator.credentials);
  async function secretoHuella(id, sal) {
    const a = await navigator.credentials.get({ publicKey: { challenge: cifrado.aleatorio(32), allowCredentials: [{ type: 'public-key', id }], userVerification: 'required', timeout: 60000, extensions: { prf: { eval: { first: sal } } } } });
    const r = a.getClientExtensionResults().prf;
    if (!r || !r.results || !r.results.first) throw new Error('Este dispositivo no entregó la llave de la huella.');
    return new Uint8Array(r.results.first);
  }
  async function activarHuella(clave) {
    const bytes = await cifrado.abrirConClave(llavero, clave);
    const c = await navigator.credentials.create({ publicKey: {
      challenge: cifrado.aleatorio(32),
      rp: { name: 'TSI TechControl', id: location.hostname },
      user: { id: cifrado.aleatorio(16), name: 'tsi-techcontrol', displayName: 'TSI TechControl' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'required' },
      timeout: 60000, extensions: { prf: {} }
    } });
    const ext = c.getClientExtensionResults().prf;
    if (!ext || !ext.enabled) throw new Error('Este dispositivo no permite usar la huella para cifrar. Sigue usando la clave maestra.');
    const sal = cifrado.aleatorio(32);
    const k = await cifrado.importar(await secretoHuella(c.rawId, sal));
    const { iv, ct } = await cifrado.cifrar(k, bytes, 'huella');
    await guardarLlavero(Object.assign({}, llavero, { huella: { id: cifrado.aB64(c.rawId), sal: cifrado.aB64(sal), iv: cifrado.aB64(iv), ct: cifrado.aB64(ct) } }));
  }
  async function bytesConHuella() {
    const h = llavero.huella;
    const k = await cifrado.importar(await secretoHuella(cifrado.deB64(h.id), cifrado.deB64(h.sal)));
    return cifrado.descifrar(k, cifrado.deB64(h.iv), cifrado.deB64(h.ct), 'huella');
  }
  const quitarHuella = () => guardarLlavero(Object.assign({}, llavero, { huella: null }));

  /* ===== Pantalla de bloqueo ===== */
  let enPantalla = null;
  function pantallaBloqueo() {
    if (enPantalla) return enPantalla;
    enPantalla = new Promise((ok) => {
      const d = document.createElement('div');
      d.id = 'bloqueo';
      d.className = 'bloqueo';
      document.body.classList.add('bloqueado');
      document.body.appendChild(d);
      const mensaje = (t, error) => { const m = d.querySelector('.mensaje'); m.textContent = t; m.classList.toggle('error', !!error); };
      const entrar = async (bytes) => {
        await abrirCon(bytes);
        d.remove();
        document.body.classList.remove('bloqueado');
        enPantalla = null;
        ok();
      };
      const intentar = async (boton, tarea) => {
        boton.disabled = true;
        mensaje('Verificando…');
        try { await tarea(); } catch (e) { console.warn(e); mensaje(e.name === 'NotAllowedError' ? 'No se confirmó la huella.' : e.message, true); boton.disabled = false; }
      };
      const marco = (cuerpo) => { d.innerHTML = `<div class="caja"><img src="img/icon-192.png" alt=""><h1>TSI TechControl</h1>${cuerpo}<p class="mensaje" role="status"></p></div>`; };

      const normal = () => {
        marco(`<form novalidate>${campoUsuario}<label for="b-clave">Clave maestra</label><input id="b-clave" name="password" type="password" autocomplete="current-password">
          <button class="btn">Desbloquear</button></form>
          ${llavero.huella ? '<button type="button" class="btn sec" data-huella>Usar huella</button>' : ''}
          <button type="button" class="enlace" data-olvide>Olvidé mi clave</button>`);
        const form = d.querySelector('form');
        form.onsubmit = (ev) => {
          ev.preventDefault();
          const clave = d.querySelector('#b-clave').value;
          if (clave) intentar(form.querySelector('button'), async () => { await entrar(await cifrado.abrirConClave(llavero, clave)); recordarClave(clave); });
        };
        const h = d.querySelector('[data-huella]');
        if (h) h.onclick = () => intentar(h, async () => entrar(await bytesConHuella()));
        d.querySelector('[data-olvide]').onclick = recuperar;
        d.querySelector('#b-clave').focus();
      };
      const recuperar = () => {
        marco(`<form novalidate><label for="r-llave">Llave de recuperación</label><input id="r-llave" autocomplete="off" placeholder="TSI-XXXX-XXXX-…">
          <label for="r-clave">Clave maestra nueva</label><input id="r-clave" ${ui.tipoClave}>
          <label for="r-clave2">Repite la clave nueva</label><input id="r-clave2" ${ui.tipoClave}>
          <button class="btn">Recuperar acceso</button></form><button type="button" class="enlace" data-volver>Volver</button>`);
        const form = d.querySelector('form');
        form.onsubmit = (ev) => {
          ev.preventDefault();
          intentar(form.querySelector('button'), async () => {
            const nueva = d.querySelector('#r-clave').value;
            validarNueva(nueva, d.querySelector('#r-clave2').value);
            const bytes = await cifrado.abrirConRecuperacion(llavero, d.querySelector('#r-llave').value);
            await guardarLlavero(Object.assign({}, llavero, { clave: await cifrado.envolver(bytes, nueva) }));
            await entrar(bytes);
            recordarClave(nueva);
            await window.TSI.nube.cargar();
            await window.TSI.nube.cambiarClave(nueva);
            ui.aviso('Clave maestra actualizada');
          });
        };
        d.querySelector('[data-volver]').onclick = normal;
      };
      normal();
    });
    return enPantalla;
  }

  function bloquear(avisarOtras = true) {
    if (!llavero || !db.estaAbierta()) return;
    db.usarLlave(null);
    window.TSI.nube.olvidar();
    if (avisarOtras && canal) canal.postMessage('bloquear');
    pantallaBloqueo().then(() => window.TSI.nube.cargar());
  }

  const revisarInactividad = () => { if (llavero && db.estaAbierta() && Date.now() - ultimaActividad > minutos * 60000) bloquear(); };

  async function iniciar() {
    llavero = (await db.uno('ajustes', 'llavero')) || null;
    if (llavero) db.marcarProtegido(); // desde ya, nada se escribe sin cifrar
    minutos = (await datos.local()).bloqueoMin || 5;
    for (const ev of ['pointerdown', 'keydown', 'input', 'scroll']) {
      addEventListener(ev, () => { revisarInactividad(); ultimaActividad = Date.now(); }, { capture: true, passive: true });
    }
    document.addEventListener('visibilitychange', () => { if (!document.hidden) revisarInactividad(); });
    setInterval(revisarInactividad, 15000);
    if (canal) canal.onmessage = (m) => { if (m.data === 'recargar') location.reload(); else if (m.data === 'bloquear') bloquear(false); };
    if (llavero) await pantallaBloqueo();
  }

  /* ===== Activar y cambiar ===== */
  /* Antes de cifrar se saca un respaldo con la misma clave: es la red de seguridad. */
  async function prepararActivacion(clave) {
    const nuevo = await cifrado.crearLlavero(clave);
    nuevo.respaldo = await window.TSI.respaldo.crear(clave);
    return nuevo;
  }
  async function activar({ llavero: l, bytes }) {
    await guardarLlavero(l);
    db.marcarProtegido();
    await abrirCon(bytes);
    if (canal) canal.postMessage('recargar');
  }
  async function cambiarClave(actual, nueva) {
    const bytes = await cifrado.abrirConClave(llavero, actual);
    await guardarLlavero(Object.assign({}, llavero, { clave: await cifrado.envolver(bytes, nueva) }));
    await window.TSI.nube.cambiarClave(nueva);
    recordarClave(nueva);
  }
  /* Devuelve la llave nueva y una función que la deja en firme (cuando el usuario ya la guardó). */
  async function nuevaRecuperacion(clave) {
    const bytes = await cifrado.abrirConClave(llavero, clave);
    const codigo = cifrado.generarRecuperacion();
    const envuelta = await cifrado.envolver(bytes, codigo);
    return { codigo, confirmar: () => guardarLlavero(Object.assign({}, llavero, { recuperacion: envuelta })) };
  }
  async function guardarMinutos(m) {
    minutos = m;
    const l = await datos.local();
    l.bloqueoMin = m;
    await datos.guardarLocal(l);
  }

  window.TSI.seguridad = {
    iniciar, bloquear, validarNueva, prepararActivacion, activar, cambiarClave, nuevaRecuperacion, guardarMinutos, recordarClave,
    huellaDisponible, activarHuella, quitarHuella,
    activa: () => !!llavero,
    tieneHuella: () => !!(llavero && llavero.huella),
    verificarClave: (clave) => cifrado.abrirConClave(llavero, clave),
    minutos: () => minutos
  };
})();
