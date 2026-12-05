/* Tarjetas de Seguridad y Sincronización dentro de Ajustes. */
(function () {
  const { ui, seguridad, nube, drive } = window.TSI;
  const { esc, campo, selector } = ui;
  const repintar = () => window.TSI.app.pintar(true);
  const claveDe = (etiqueta, nombre, auto = 'current-password') => campo(etiqueta, nombre, '', `type="password" required autocomplete="${auto}"`, 'ancho');

  /* La llave de recuperación se muestra una sola vez; nada queda en firme hasta confirmar. */
  function mostrarLlave(codigo, boton, alConfirmar) {
    ui.ventana({
      titulo: 'Tu llave de recuperación', boton,
      cuerpo: `<p class="sub">Si olvidas la clave maestra, esta es la <b>única</b> forma de volver a entrar. Anótala en papel o guárdala fuera de este equipo. No se volverá a mostrar.</p>
        <div class="llave">${esc(codigo)}</div><button type="button" class="btn sec mini" data-copiar>Copiar</button>
        <label class="check" style="margin-top:16px"><input type="checkbox" name="guardada"> Ya la guardé en un lugar seguro.</label>`,
      alAbrir: (f) => {
        f.querySelector('[data-copiar]').onclick = async () => {
          try { await navigator.clipboard.writeText(codigo); ui.aviso('Llave copiada'); } catch (e) { ui.aviso('No se pudo copiar. Anótala a mano.', true); }
        };
      },
      alGuardar: async (v) => {
        if (!v.guardada) { ui.aviso('Marca la casilla cuando la hayas guardado.', true); return false; }
        await alConfirmar();
      }
    });
  }

  function activar() {
    ui.ventana({
      titulo: 'Crear clave maestra', boton: 'Continuar',
      cuerpo: `<p class="sub" style="margin-bottom:12px">Antes de cifrar se descargará un respaldo protegido con esta misma clave.</p>
        <div class="rejilla">${claveDe('Clave maestra (mínimo 8) *', 'clave', 'new-password')}${claveDe('Repítela *', 'clave2', 'new-password')}</div>`,
      alGuardar: async (v) => {
        seguridad.validarNueva(v.clave, v.clave2);
        ui.aviso('Preparando el respaldo…');
        const nuevo = await seguridad.prepararActivacion(v.clave);
        ui.descargar(nuevo.respaldo, `TSI-TechControl-antes-de-cifrar-${ui.hoy()}.tsitc`);
        mostrarLlave(nuevo.recuperacion, 'Activar protección', async () => {
          await seguridad.activar(nuevo);
          await nube.cargar();
          ui.aviso('Listo: los datos quedaron cifrados.');
          repintar();
        });
      }
    });
  }

  function tarjetaSeguridad(caja) {
    if (!seguridad.activa()) {
      caja.innerHTML = `<section class="card"><h2>Seguridad</h2><p class="sub">Crea una clave maestra, como en TSI Vault: la app la pedirá al abrir y los datos quedarán cifrados en este dispositivo. Es necesaria para sincronizar.</p>
        <div class="acciones"><button class="btn" id="activar">Crear clave maestra</button></div></section>`;
      caja.querySelector('#activar').onclick = activar;
      return;
    }
    const huella = seguridad.huellaDisponible();
    caja.innerHTML = `<section class="card"><h2>Seguridad <span class="chip" style="--c:var(--green)"><i></i>Datos cifrados</span></h2>
      <div class="rejilla">${selector('Bloquear solo tras estar sin usarla', 'minutos', [['1', '1 minuto'], ['5', '5 minutos'], ['15', '15 minutos'], ['30', '30 minutos'], ['60', '1 hora']], String(seguridad.minutos()))}</div>
      <div class="acciones"><button class="btn sec" id="bloquear">Bloquear ahora</button><button class="btn sec" id="cambiar">Cambiar clave</button><button class="btn sec" id="llave">Nueva llave de recuperación</button>
      ${huella ? `<button class="btn sec" id="huella">${seguridad.tieneHuella() ? 'Desactivar huella' : 'Activar huella en este dispositivo'}</button>` : ''}</div></section>`;
    caja.querySelector('select').onchange = async (e) => { await seguridad.guardarMinutos(Number(e.target.value)); ui.aviso('Tiempo de bloqueo guardado'); };
    caja.querySelector('#bloquear').onclick = () => seguridad.bloquear();
    caja.querySelector('#cambiar').onclick = () => ui.ventana({
      titulo: 'Cambiar clave maestra', boton: 'Cambiar',
      cuerpo: `<div class="rejilla">${claveDe('Clave actual *', 'actual')}${claveDe('Clave nueva *', 'nueva', 'new-password')}${claveDe('Repite la nueva *', 'nueva2', 'new-password')}</div>`,
      alGuardar: async (v) => { seguridad.validarNueva(v.nueva, v.nueva2); await seguridad.cambiarClave(v.actual, v.nueva); ui.aviso('Clave cambiada'); }
    });
    caja.querySelector('#llave').onclick = () => ui.ventana({
      titulo: 'Nueva llave de recuperación', boton: 'Generar',
      cuerpo: `<div class="rejilla">${claveDe('Clave maestra *', 'clave')}</div><p class="sub" style="margin-top:10px">La llave anterior dejará de servir.</p>`,
      alGuardar: async (v) => { const n = await seguridad.nuevaRecuperacion(v.clave); mostrarLlave(n.codigo, 'Usar esta llave', n.confirmar); }
    });
    const h = caja.querySelector('#huella');
    if (h) h.onclick = () => {
      if (seguridad.tieneHuella()) return seguridad.quitarHuella().then(() => { ui.aviso('Huella desactivada'); repintar(); });
      ui.ventana({
        titulo: 'Activar huella', boton: 'Activar', cuerpo: `<div class="rejilla">${claveDe('Clave maestra *', 'clave')}</div>`,
        alGuardar: async (v) => {
          try { await seguridad.activarHuella(v.clave); } catch (e) { throw e.name === 'NotAllowedError' ? new Error('No se confirmó la huella.') : e; }
          ui.aviso('Huella activada en este dispositivo'); repintar();
        }
      });
    };
  }

  function tarjetaNube(caja) {
    const titulo = '<h2>Sincronización con Google Drive';
    if (!seguridad.activa()) {
      caja.innerHTML = `<section class="card">${titulo}</h2><p class="sub">Primero crea tu clave maestra: lo que sube a Drive va siempre cifrado.</p></section>`;
      return;
    }
    if (nube.conectada()) {
      caja.innerHTML = `<section class="card">${titulo} <span class="chip" style="--c:var(--green)"><i></i>Conectado</span></h2>
        <p class="sub">Carpeta en tu Drive: <b>${esc(drive.CARPETA)}</b><br>Última sincronización: ${nube.ultima() ? ui.fechaHora(nube.ultima()) : 'todavía no'}</p>
        <p class="sub" style="margin-top:6px">Google pide confirmar de vez en cuando: toca "Sincronizar" al terminar de trabajar y al empezar en el otro equipo.</p>
        <div class="acciones"><button class="btn" id="ahora">Sincronizar ahora</button><button class="btn peligro" id="soltar">Desconectar este dispositivo</button></div></section>`;
      caja.querySelector('#ahora').onclick = async () => { await nube.sincronizar(); if (location.hash.startsWith('#/ajustes')) repintar(); };
      caja.querySelector('#soltar').onclick = async () => {
        if (!(await ui.confirmar('Desconectar', 'Este dispositivo dejará de sincronizar. Los datos de aquí y de Drive no se borran.', 'Desconectar'))) return;
        await nube.desconectar(); repintar();
      };
      return;
    }
    const id = nube.clienteId();
    let delVault = '';
    try { delVault = localStorage.getItem('tsi_drive_client_id') || ''; } catch (e) { /* sin acceso */ }
    caja.innerHTML = `<section class="card">${titulo}</h2>
      <form id="f-id"><div class="rejilla">${campo('ID de cliente de Google', 'cliente', id || '', 'placeholder="…apps.googleusercontent.com" autocomplete="off"', 'ancho')}</div>
        <div class="acciones"><button class="btn sec">Guardar ID</button>${delVault && delVault !== id ? '<button type="button" class="btn sec" id="vault">Usar el mismo de TSI Vault</button>' : ''}</div></form>
      ${id ? `<form id="f-conectar" style="margin-top:20px"><div class="rejilla">${claveDe('Clave maestra *', 'clave')}</div>
        <p class="sub" style="margin-top:8px">En el segundo equipo escribe la clave maestra del primero.</p>
        <div class="acciones"><button class="btn">Conectar con Google Drive</button></div></form>` : ''}
      <details style="margin-top:14px"><summary class="sub">¿De dónde sale el ID de cliente?</summary><p class="sub">Se crea una sola vez en Google Cloud (el mismo de TSI Vault sirve). Debe tener activada la API de Google Drive y como origen autorizado <b>${esc(location.origin)}</b>.</p></details></section>`;
    const guardarId = async (valor) => {
      if (!/\.apps\.googleusercontent\.com$/.test(valor)) return ui.aviso('Ese no parece un ID de cliente de Google.', true);
      try { await nube.guardarCliente(valor); ui.aviso('ID guardado'); } catch (e) { ui.aviso(e.message, true); }
      repintar();
    };
    caja.querySelector('#f-id').onsubmit = (ev) => { ev.preventDefault(); guardarId(ev.target.elements.cliente.value.trim()); };
    const v = caja.querySelector('#vault');
    if (v) v.onclick = () => guardarId(delVault);
    const fc = caja.querySelector('#f-conectar');
    if (fc) fc.onsubmit = async (ev) => {
      ev.preventDefault();
      if (!ui.valido(fc)) return;
      const clave = fc.elements.clave.value;
      const boton = fc.querySelector('button');
      boton.disabled = true;
      try {
        await nube.pedirPermiso(); // lo primero, para que el navegador permita la ventana de Google
        ui.aviso('Conectando…');
        const nuevo = await nube.conectar(clave);
        if (!nuevo) ui.aviso('Dispositivo conectado a tus datos de Drive');
        repintar();
      } catch (e) { console.warn(e); ui.aviso(e.message, true); boton.disabled = false; }
    };
  }

  window.TSI.paneles = { seguridad: tarjetaSeguridad, nube: tarjetaNube };
})();
