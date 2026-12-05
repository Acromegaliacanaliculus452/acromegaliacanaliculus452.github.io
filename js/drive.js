/* Google Drive como "nube", igual que TSI Vault. Permiso drive.file: la app solo ve los
   archivos que ella misma creó. Aquí solo pasan datos ya cifrados. */
(function (raiz) {
  const API = 'https://www.googleapis.com/drive/v3/files';
  const SUBIDA = 'https://www.googleapis.com/upload/drive/v3/files';
  const PERMISO = 'https://www.googleapis.com/auth/drive.file';
  const CARPETA = 'TSI TechControl (sincronización)';
  const TIPO_CARPETA = 'application/vnd.google-apps.folder';
  let token = '', vence = 0, carga = null;

  const fallo = (mensaje, extra) => Object.assign(new Error(mensaje), extra);
  const listo = () => !!(raiz.google && raiz.google.accounts && raiz.google.accounts.oauth2);
  const hayPermiso = () => !!token && Date.now() < vence - 60000;
  const olvidar = () => { token = ''; vence = 0; };

  function cargarGoogle() {
    if (listo()) return Promise.resolve();
    if (!carga) {
      carga = new Promise((ok, mal) => {
        const s = raiz.document.createElement('script');
        s.src = 'https://accounts.google.com/gsi/client';
        s.onload = () => ok();
        s.onerror = () => { carga = null; s.remove(); mal(fallo('No se pudo cargar Google. Revisa tu conexión.', { red: true })); };
        raiz.document.head.appendChild(s);
      });
    }
    return carga;
  }

  /* Abre la ventana de Google: hay que llamarla justo después de un toque del usuario. */
  function pedirPermiso(clientId) {
    return new Promise((ok, mal) => {
      if (!listo()) return mal(fallo('Google todavía está cargando. Espera un momento y toca de nuevo.'));
      const cliente = raiz.google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: PERMISO,
        callback: (r) => {
          if (r.error || !r.access_token) return mal(fallo('Google no autorizó el acceso.'));
          if (r.scope && !r.scope.split(' ').includes(PERMISO)) return mal(fallo('Debes marcar el permiso de Google Drive para sincronizar.'));
          token = r.access_token;
          vence = Date.now() + (Number(r.expires_in) || 3600) * 1000;
          ok();
        },
        error_callback: (e) => mal(fallo(e && e.type === 'popup_closed' ? 'Se cerró la ventana de Google.'
          : e && e.type === 'popup_failed_to_open' ? 'El navegador bloqueó la ventana de Google. Permite las ventanas emergentes.'
            : 'No se pudo conectar con Google.'))
      });
      cliente.requestAccessToken({ prompt: '' });
    });
  }

  async function pedir(url, opciones = {}) {
    const vencida = 'La sesión con Google venció. Toca "Sincronizar".';
    if (!hayPermiso()) throw fallo(vencida, { sesion: true });
    let r;
    try {
      r = await raiz.fetch(url, Object.assign({}, opciones, { headers: Object.assign({}, opciones.headers, { Authorization: 'Bearer ' + token }) }));
    } catch (e) { throw fallo('Sin conexión con Google Drive.', { red: true }); }
    if (r.status === 401) { olvidar(); throw fallo(vencida, { sesion: true }); }
    if (!r.ok) {
      let detalle = '';
      try { detalle = (await r.json()).error.message; } catch (e) { /* sin detalle */ }
      throw fallo(`Google Drive respondió ${r.status}${detalle ? ': ' + detalle : ''}`, { red: r.status !== 404 });
    }
    return r;
  }

  async function consultar(q) {
    const todos = [];
    let pagina = '';
    do {
      const url = `${API}?q=${encodeURIComponent(q)}&spaces=drive&pageSize=1000&fields=${encodeURIComponent('nextPageToken,files(id,name,version,createdTime)')}${pagina ? '&pageToken=' + encodeURIComponent(pagina) : ''}`;
      const j = await (await pedir(url)).json();
      todos.push(...(j.files || []));
      pagina = j.nextPageToken || '';
    } while (pagina);
    return todos;
  }

  /* Subida "reanudable": sirve para archivos grandes (la de un solo paso se limita a 5 MB). */
  async function subir(metodo, url, metadatos, bytes) {
    const inicio = await pedir(url, { method: metodo, headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'application/octet-stream' }, body: JSON.stringify(metadatos) });
    const destino = inicio.headers.get('Location');
    if (!destino) throw fallo('Google Drive no permitió iniciar la subida.', { red: true });
    return (await (await pedir(destino, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes })).json()).id;
  }

  function crearNube() {
    let carpeta = '';
    async function laCarpeta() {
      if (carpeta) return carpeta;
      const halladas = await consultar(`name='${CARPETA}' and mimeType='${TIPO_CARPETA}' and trashed=false`);
      halladas.sort((a, b) => String(a.createdTime).localeCompare(String(b.createdTime)));
      if (halladas.length) carpeta = halladas[0].id;
      else carpeta = (await (await pedir(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: CARPETA, mimeType: TIPO_CARPETA }) })).json()).id;
      return carpeta;
    }
    return {
      listar: async () => (await consultar(`'${await laCarpeta()}' in parents and trashed=false`)).map((f) => ({ id: f.id, nombre: f.name, version: f.version })),
      bajar: async (id) => new Uint8Array(await (await pedir(`${API}/${id}?alt=media`)).arrayBuffer()),
      crear: async (nombre, bytes) => subir('POST', `${SUBIDA}?uploadType=resumable`, { name: nombre, parents: [await laCarpeta()] }, bytes),
      actualizar: (id, bytes) => subir('PATCH', `${SUBIDA}/${id}?uploadType=resumable`, {}, bytes),
      borrar: (id) => pedir(`${API}/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) })
    };
  }

  const api = { CARPETA, cargarGoogle, listo, hayPermiso, pedirPermiso, olvidar, crearNube };
  raiz.TSI = raiz.TSI || {};
  raiz.TSI.drive = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
