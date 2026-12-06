/* Tablero y lista de órdenes. */
(function () {
  const { logica, datos, ui, vistas } = window.TSI;
  const { esc, pesos, fecha } = ui;

  async function contexto() {
    const [ordenes, clientes, negocio, local] = await Promise.all([datos.ordenes(), datos.clientes(), datos.negocio(), datos.local()]);
    return { ordenes, clientes: new Map(clientes.map((c) => [c.id, c])), negocio, local };
  }

  vistas.inicio = async (raiz) => {
    const { ordenes, clientes, negocio, local } = await contexto();
    const iva = negocio.ivaPorcentaje;
    const mes = logica.mesDe(ui.hoy());
    const e = logica.estadisticaMes(ordenes, mes, iva);
    const abiertas = ordenes.filter(logica.estaAbierta);
    const listas = abiertas.filter((o) => o.estado === 'listo');
    const esperando = abiertas.filter((o) => o.estado === 'cotizado');
    const atrasadas = abiertas.filter((o) => o.estado !== 'listo' && o.ingreso.fechaPromesa && o.ingreso.fechaPromesa < ui.hoy());
    const porCobrar = ordenes.filter((o) => !logica.estaAbierta(o)).reduce((s, o) => s + Math.max(0, logica.totales(o, iva).saldo), 0);
    const cons = logica.resumenConsultas(await datos.consultas(), mes);
    const inv = await datos.inventario();
    const porAgotar = inv.filter((r) => r.bajo);
    const gar = logica.garantias(ordenes, ui.hoy(), { mantenimientoMeses: negocio.mantenimientoMeses });
    const porAvisar = gar.filter((x) => x.avisarGarantia || x.avisarMantenimiento);
    const dias = local.ultimoRespaldo ? Math.floor((Date.now() - new Date(local.ultimoRespaldo)) / 86400000) : null;
    const sincronizada = window.TSI.nube.conectada();
    const recienSincronizada = sincronizada && window.TSI.nube.ultima() && Date.now() - new Date(window.TSI.nube.ultima()) < 3 * 86400000;
    const pideRespaldo = ordenes.length && !recienSincronizada && (dias === null || dias >= 3);

    raiz.innerHTML = `
      <div class="cabecera"><div><h1>Panel de control</h1><div class="sub">${new Date().toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' })}</div></div>
        <a class="btn" href="#/recibir">${ui.icono('mas').replace('<svg', '<svg width="18" height="18"')} Recibir equipo</a></div>
      ${pideRespaldo ? `<div class="nota"><span>${sincronizada ? 'Hace días que no sincronizas con Drive.' : (dias === null ? 'Todavía no tienes ningún respaldo.' : `Tu último respaldo fue hace ${dias} días.`) + ' Los datos viven solo en este dispositivo.'}</span><a class="btn mini sec" href="#/ajustes">Hacer respaldo</a></div>` : ''}
      <div class="kpis">
        <a class="kpi" href="#/ordenes"><small>En el taller</small><strong>${abiertas.length}</strong><em>${atrasadas.length ? atrasadas.length + ' atrasada(s)' : 'sin atrasos'}</em></a>
        <a class="kpi" href="#/ordenes/listo"><small>Listos para entregar</small><strong>${listas.length}</strong><em>avisar al cliente</em></a>
        <a class="kpi" href="#/ordenes/cotizado"><small>Esperando aprobación</small><strong>${esperando.length}</strong><em>cotizaciones</em></a>
        <a class="kpi" href="#/estadisticas"><small>Ventas del mes</small><strong>${pesos(e.ventas)}</strong><em>recaudado ${pesos(e.recaudo)}</em></a>
        <a class="kpi" href="#/consultas"><small>Consultas del mes</small><strong>${cons.concretadas} / ${cons.contactos}</strong><em>${cons.tasa === null ? 'concretadas / contactos' : cons.tasa + '% concretadas'}</em></a>
        ${inv.length ? `<a class="kpi" href="#/inventario"><small>Repuestos por agotarse</small><strong${porAgotar.length ? ' style="color:#ffd166"' : ''}>${porAgotar.length}</strong><em>${porAgotar.length ? esc(porAgotar.slice(0, 2).map((r) => r.nombre).join(', ')) : 'inventario al día'}</em></a>` : ''}
        <a class="kpi" href="#/garantias"><small>Garantías y mantenimientos</small><strong${porAvisar.length ? ' style="color:#ffd166"' : ''}>${porAvisar.length}</strong><em>${porAvisar.length ? 'clientes por avisar' : 'nada por avisar'}</em></a>
        <a class="kpi" href="#/ordenes/saldo"><small>Por cobrar</small><strong>${pesos(porCobrar)}</strong><em>equipos ya entregados</em></a>
      </div>
      <div class="dos">
        <section class="card"><h2>Trabajos en curso <a class="sub" href="#/ordenes">Ver todos</a></h2>
          <div class="lista">${abiertas.slice(0, 8).map((o) => ui.filaOrden(o, clientes, iva)).join('') || '<div class="vacio">No hay equipos en el taller.<br><a class="btn" href="#/recibir">Recibir el primero</a></div>'}</div></section>
        <section class="card"><h2>Por estado</h2>
          <div class="lista">${logica.ESTADOS.filter((s) => !logica.CERRADOS.includes(s.id)).map((s) => `<a class="fila" href="#/ordenes/${s.id}">${ui.chip(s.id)}<b>${abiertas.filter((o) => o.estado === s.id).length}</b></a>`).join('')}</div></section>
      </div>`;
  };

  vistas.ordenes = async (raiz, filtroInicial) => {
    const { ordenes, clientes, negocio } = await contexto();
    const iva = negocio.ivaPorcentaje;
    const opciones = [['abiertas', 'En el taller'], ['todas', 'Todas'], ['saldo', 'Con saldo por cobrar'], ...logica.ESTADOS.map((e) => [e.id, e.nombre])];
    raiz.innerHTML = `
      <div class="cabecera"><div><h1>Órdenes de servicio</h1><div class="sub">${ordenes.length} registradas · <a href="#/equipos">ver todos los equipos</a></div></div><a class="btn" href="#/recibir">Recibir equipo</a></div>
      <div class="filtros"><input type="search" id="buscar" placeholder="Buscar por cliente, número, marca, serie o falla…" aria-label="Buscar">
        <select id="filtro" aria-label="Filtrar por estado">${opciones.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('')}</select></div>
      <div class="lista" id="resultado"></div>`;
    const buscar = raiz.querySelector('#buscar'), filtro = raiz.querySelector('#filtro');
    filtro.value = opciones.some((o) => o[0] === filtroInicial) ? filtroInicial : 'abiertas';
    const normal = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const pintar = () => {
      const q = normal(buscar.value);
      const f = filtro.value;
      const lista = ordenes.filter((o) => {
        if (f === 'abiertas' && !logica.estaAbierta(o)) return false;
        if (f === 'saldo' && !(!logica.estaAbierta(o) && logica.totales(o, iva).saldo > 0)) return false;
        if (!['abiertas', 'todas', 'saldo'].includes(f) && o.estado !== f) return false;
        const c = clientes.get(o.clienteId) || {};
        return !q || normal([o.numero, c.nombre, c.telefono, c.documento, ui.equipoTexto(o), o.equipo.serie, o.ingreso.falla].join(' ')).includes(q);
      });
      raiz.querySelector('#resultado').innerHTML = lista.map((o) => ui.filaOrden(o, clientes, iva)).join('') || '<div class="vacio">No hay órdenes con ese criterio.</div>';
    };
    buscar.oninput = pintar;
    filtro.onchange = pintar;
    pintar();
  };

  /* Todos los equipos que han pasado por el taller (también los entregados), uno por orden, aunque sean del mismo cliente. */
  vistas.equipos = async (raiz) => {
    const { ordenes, clientes, negocio } = await contexto();
    const iva = negocio.ivaPorcentaje;
    const normal = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const salidaDe = (o) => (o.salida && o.salida.fecha) || '';
    const conteo = (f) => ordenes.filter(f).length;
    const enTaller = conteo(logica.estaAbierta), salieron = ordenes.length - enTaller;
    raiz.innerHTML = `
      <div class="cabecera"><div><h1>Equipos</h1><div class="sub">${ordenes.length} en total · ${enTaller} en el taller · ${salieron} que ya salieron</div></div><a class="btn" href="#/recibir">Recibir equipo</a></div>
      <div class="filtros"><input type="search" id="buscar" placeholder="Buscar por cliente, número, equipo, serie o falla…" aria-label="Buscar">
        <select id="que" aria-label="Qué equipos ver"><option value="todos">Todos</option><option value="taller">En el taller</option><option value="salieron">Ya salieron (entregados)</option></select>
        <select id="mes" aria-label="Mes"></select></div>
      <div class="sub" id="resumen" style="margin:6px 2px"></div>
      <div class="lista" id="resultado"></div>`;
    const buscar = raiz.querySelector('#buscar'), que = raiz.querySelector('#que'), mes = raiz.querySelector('#mes'), resultado = raiz.querySelector('#resultado');
    /* El mes se cuenta por la fecha de salida cuando se miran los que salieron, y por la de ingreso en los demás casos. */
    const fechaClave = (o) => (que.value === 'salieron' ? salidaDe(o) : o.ingreso.fecha);
    const llenarMeses = () => {
      const meses = [...new Set(ordenes.filter((o) => que.value !== 'taller' || logica.estaAbierta(o)).map((o) => logica.mesDe(fechaClave(o))).filter(Boolean))].sort().reverse();
      const actual = mes.value;
      mes.innerHTML = `<option value="">Todos los meses</option>` + meses.map((m) => `<option value="${m}">${esc(ui.nombreMes(m))}</option>`).join('');
      mes.value = meses.includes(actual) ? actual : '';
    };
    const pintar = () => {
      const q = normal(buscar.value);
      const lista = ordenes.filter((o) => {
        if (que.value === 'taller' && !logica.estaAbierta(o)) return false;
        if (que.value === 'salieron' && logica.estaAbierta(o)) return false;
        if (mes.value && logica.mesDe(fechaClave(o)) !== mes.value) return false;
        const c = clientes.get(o.clienteId) || {};
        return !q || normal([o.numero, c.nombre, c.telefono, ui.equipoTexto(o), o.equipo.serie, o.ingreso.falla].join(' ')).includes(q);
      }).sort((a, b) => String(fechaClave(b)).localeCompare(String(fechaClave(a))));
      raiz.querySelector('#resumen').textContent = `${lista.length} equipo(s)`;
      resultado.innerHTML = lista.map((o) => {
        const c = clientes.get(o.clienteId);
        const t = logica.totales(o, iva);
        const sal = salidaDe(o);
        return `<a class="fila" href="#/orden/${esc(o.id)}">
          <div style="min-width:0"><b>${esc(o.numero)} · ${esc(ui.equipoTexto(o))}</b>
            <div class="sub">${esc(c ? c.nombre : 'Sin cliente')}${o.equipo.serie ? ' · serie ' + esc(o.equipo.serie) : ''}</div>
            <div class="sub">${esc(o.ingreso.falla)}</div>
            <div class="sub">Entró ${ui.fecha(o.ingreso.fecha)}${!logica.estaAbierta(o) && sal ? ' · Salió ' + ui.fecha(sal) : ''}</div></div>
          <div class="der">${ui.chip(o.estado)}${t.total ? `<span class="sub">${ui.pesos(t.total)}</span>` : ''}</div></a>`;
      }).join('') || '<div class="vacio">No hay equipos con ese criterio.</div>';
    };
    buscar.oninput = pintar;
    mes.onchange = pintar;
    que.onchange = () => { llenarMeses(); pintar(); };
    llenarMeses();
    pintar();
  };

  vistas.contexto = contexto;
  vistas.fechaCorta = fecha;
})();
