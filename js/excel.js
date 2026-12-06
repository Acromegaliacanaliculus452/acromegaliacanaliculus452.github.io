/* Exportar a Excel (.xlsx) sin librerías: un .xlsx es un ZIP de archivos XML.
   Aquí se arman las hojas con los datos del taller y se empaquetan. El archivo NO va cifrado. */
(function (raiz) {
  const L = raiz.TSI && raiz.TSI.logica ? raiz.TSI.logica : require('./logica.js');
  const utf8 = new TextEncoder();

  /* ===== ZIP sin compresión ===== */
  const TABLA = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  const crc32 = (bytes) => { let c = 0xFFFFFFFF; for (let i = 0; i < bytes.length; i++) c = TABLA[(c ^ bytes[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

  function zip(archivos) {
    const partes = [], central = [];
    let pos = 0;
    for (const a of archivos) {
      const nombre = utf8.encode(a.nombre), datos = typeof a.datos === 'string' ? utf8.encode(a.datos) : a.datos, crc = crc32(datos);
      const local = new Uint8Array(30 + nombre.length), v = new DataView(local.buffer);
      v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true); v.setUint16(8, 0, true);
      v.setUint16(10, 0, true); v.setUint16(12, 33, true); v.setUint32(14, crc, true); v.setUint32(18, datos.length, true); v.setUint32(22, datos.length, true);
      v.setUint16(26, nombre.length, true); v.setUint16(28, 0, true); local.set(nombre, 30);
      const dir = new Uint8Array(46 + nombre.length), d = new DataView(dir.buffer);
      d.setUint32(0, 0x02014b50, true); d.setUint16(4, 20, true); d.setUint16(6, 20, true); d.setUint16(8, 0x0800, true); d.setUint16(10, 0, true);
      d.setUint16(12, 0, true); d.setUint16(14, 33, true); d.setUint32(16, crc, true); d.setUint32(20, datos.length, true); d.setUint32(24, datos.length, true);
      d.setUint16(28, nombre.length, true); d.setUint32(42, pos, true); dir.set(nombre, 46);
      partes.push(local, datos); central.push(dir);
      pos += local.length + datos.length;
    }
    const tamCentral = central.reduce((s, x) => s + x.length, 0);
    const fin = new Uint8Array(22), f = new DataView(fin.buffer);
    f.setUint32(0, 0x06054b50, true); f.setUint16(8, archivos.length, true); f.setUint16(10, archivos.length, true); f.setUint32(12, tamCentral, true); f.setUint32(16, pos, true);
    const todo = [...partes, ...central, fin], salida = new Uint8Array(pos + tamCentral + 22);
    let o = 0;
    for (const p of todo) { salida.set(p, o); o += p.length; }
    return salida;
  }

  /* ===== XLSX ===== */
  const esc = (s) => String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const letra = (i) => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
  const nombreHoja = (n, usados) => {
    let base = String(n).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Hoja', r = base, k = 2;
    while (usados.has(r.toLowerCase())) r = base.slice(0, 28) + ' ' + k++;
    usados.add(r.toLowerCase());
    return r;
  };

  /* hoja: { nombre, columnas: [{ t, ancho, dinero }], filas: [[valor, ...]] } */
  function xmlHoja(h) {
    const filas = [h.columnas.map((c, i) => `<c r="${letra(i)}1" t="inlineStr" s="1"><is><t>${esc(c.t)}</t></is></c>`).join('')];
    h.filas.forEach((fila, r) => {
      filas.push(h.columnas.map((c, i) => {
        const v = fila[i], ref = letra(i) + (r + 2);
        if (v === null || v === undefined || v === '') return '';
        if (typeof v === 'number' && isFinite(v)) return `<c r="${ref}" s="${c.dinero ? 2 : 0}"><v>${v}</v></c>`;
        return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
      }).join(''));
    });
    const ultima = letra(Math.max(h.columnas.length - 1, 0)) + (h.filas.length + 1);
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
      + '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
      + `<cols>${h.columnas.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.ancho || 16}" customWidth="1"/>`).join('')}</cols>`
      + `<sheetData>${filas.map((x, i) => `<row r="${i + 1}">${x}</row>`).join('')}</sheetData><autoFilter ref="A1:${ultima}"/></worksheet>`;
  }

  function xlsx(hojas) {
    const usados = new Set(), nombres = hojas.map((h) => nombreHoja(h.nombre, usados));
    const A = [
      { nombre: '[Content_Types].xml', datos: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        + hojas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + '</Types>' },
      { nombre: '_rels/.rels', datos: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { nombre: 'xl/workbook.xml', datos: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
        + nombres.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>' },
      { nombre: 'xl/_rels/workbook.xml.rels', datos: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + hojas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
        + `<Relationship Id="rId${hojas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
      { nombre: 'xl/styles.xml', datos: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0B7F77"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>' },
      ...hojas.map((h, i) => ({ nombre: `xl/worksheets/sheet${i + 1}.xml`, datos: xmlHoja(h) }))
    ];
    return zip(A);
  }

  /* ===== Hojas con los datos del taller ===== */
  const dia = (iso) => String(iso || '').slice(0, 10);
  const equipoTexto = (o) => [o.equipo && o.equipo.tipo, o.equipo && o.equipo.marca, o.equipo && o.equipo.modelo].filter(Boolean).join(' ');

  /* mes: "AAAA-MM" o null para todo el historial. Nunca incluye claves de equipos, firmas ni fotos. */
  function hojasDelTaller({ ordenes = [], clientes = [], gastos = [], consultas = [], inventario = [], mes = null, iva = 19 }) {
    clientes = clientes instanceof Map ? [...clientes.values()] : clientes;
    const cli = new Map(clientes.map((c) => [c.id, c]));
    const enMes = (f) => !mes || L.mesDe(f) === mes;
    const delPeriodo = ordenes.filter((o) => !mes || enMes(o.ingreso && o.ingreso.fecha) || (o.salida && enMes(o.salida.fecha)));
    const nombreEstado = (id) => L.estadoInfo(id).nombre;

    const meses = new Set();
    if (mes) meses.add(mes);
    else {
      for (const o of ordenes) {
        [o.ingreso && o.ingreso.fecha, o.salida && o.salida.fecha, ...(o.pagos || []).map((p) => p.fecha)].forEach((f) => f && meses.add(L.mesDe(f)));
      }
      for (const g of gastos) g.fecha && meses.add(L.mesDe(g.fecha));
      for (const c of consultas) c.fecha && meses.add(L.mesDe(c.fecha));
    }
    const resumen = {
      nombre: 'Resumen por mes',
      columnas: [{ t: 'Mes', ancho: 12 }, { t: 'Ventas', dinero: 1 }, { t: 'Recaudado', dinero: 1 }, { t: 'Costo de repuestos', dinero: 1 }, { t: 'Utilidad bruta', dinero: 1 }, { t: 'Gastos', dinero: 1 }, { t: 'Utilidad neta', dinero: 1 },
        { t: 'Equipos ingresados', ancho: 12 }, { t: 'Equipos entregados', ancho: 12 }, { t: 'Consultas', ancho: 10 }, { t: 'Concretadas', ancho: 12 }],
      filas: [...meses].filter(Boolean).sort().map((m) => {
        const e = L.estadisticaMes(ordenes, m, iva), g = L.resumenGastos(gastos, m, e.utilidad), c = L.resumenConsultas(consultas, m);
        return [m, e.ventas, e.recaudo, e.costo, e.utilidad, g.total, g.utilidadNeta, e.ingresos, e.entregas, c.contactos, c.concretadas];
      })
    };

    const filasOrdenes = [], filasConceptos = [], filasPagos = [];
    for (const o of delPeriodo) {
      const c = cli.get(o.clienteId) || {}, t = L.totales(o, iva);
      filasOrdenes.push([o.numero, dia(o.ingreso && o.ingreso.fecha), c.nombre || '', c.telefono || '', equipoTexto(o), (o.equipo && o.equipo.serie) || '', (o.ingreso && o.ingreso.falla) || '', nombreEstado(o.estado),
        dia(o.salida && o.salida.fecha), t.subtotal, t.descuento, t.iva, t.total, t.pagado, t.saldo, t.costo, t.utilidad]);
      for (const i of o.items || []) filasConceptos.push([o.numero, c.nombre || '', i.descripcion, i.tipo, Number(i.cantidad) || 0, Number(i.precio) || 0, (Number(i.cantidad) || 0) * (Number(i.precio) || 0), Number(i.costo) || 0]);
    }
    for (const o of ordenes) {
      const c = cli.get(o.clienteId) || {};
      for (const p of o.pagos || []) if (enMes(p.fecha)) filasPagos.push([dia(p.fecha), o.numero, c.nombre || '', Number(p.monto) || 0, p.metodo || '', p.anulado ? 'ANULADO' : 'Válido', p.anulado ? (p.motivoAnulacion || '') : (p.nota || '')]);
    }
    filasPagos.sort((a, b) => String(a[0]).localeCompare(String(b[0])));

    return [
      resumen,
      { nombre: 'Órdenes', columnas: [{ t: 'Orden', ancho: 12 }, { t: 'Ingreso', ancho: 12 }, { t: 'Cliente', ancho: 28 }, { t: 'Celular', ancho: 14 }, { t: 'Equipo', ancho: 28 }, { t: 'Serie', ancho: 16 }, { t: 'Falla', ancho: 36 }, { t: 'Estado', ancho: 20 }, { t: 'Salida', ancho: 12 },
        { t: 'Subtotal', dinero: 1 }, { t: 'Descuento', dinero: 1 }, { t: 'IVA', dinero: 1 }, { t: 'Total', dinero: 1 }, { t: 'Pagado', dinero: 1 }, { t: 'Saldo', dinero: 1 }, { t: 'Mi costo', dinero: 1 }, { t: 'Utilidad', dinero: 1 }], filas: filasOrdenes },
      { nombre: 'Conceptos', columnas: [{ t: 'Orden', ancho: 12 }, { t: 'Cliente', ancho: 28 }, { t: 'Concepto', ancho: 40 }, { t: 'Tipo', ancho: 14 }, { t: 'Cantidad', ancho: 10 }, { t: 'Precio', dinero: 1 }, { t: 'Total', dinero: 1 }, { t: 'Mi costo (unidad)', dinero: 1 }], filas: filasConceptos },
      { nombre: 'Pagos', columnas: [{ t: 'Fecha', ancho: 12 }, { t: 'Orden', ancho: 12 }, { t: 'Cliente', ancho: 28 }, { t: 'Valor', dinero: 1 }, { t: 'Medio', ancho: 14 }, { t: 'Estado', ancho: 12 }, { t: 'Nota', ancho: 30 }], filas: filasPagos },
      { nombre: 'Gastos', columnas: [{ t: 'Fecha', ancho: 12 }, { t: 'Concepto', ancho: 34 }, { t: 'Tipo', ancho: 28 }, { t: 'Valor', dinero: 1 }, { t: 'Nota', ancho: 30 }],
        filas: gastos.filter((g) => enMes(g.fecha)).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha))).map((g) => [dia(g.fecha), g.concepto || '', g.categoria || '', Number(g.monto) || 0, g.nota || '']) },
      { nombre: 'Consultas', columnas: [{ t: 'Fecha', ancho: 12 }, { t: 'Nombre', ancho: 28 }, { t: 'Celular', ancho: 14 }, { t: 'Qué pidió', ancho: 36 }, { t: 'Por dónde', ancho: 16 }, { t: 'Cómo va', ancho: 14 }, { t: 'Valor cotizado', dinero: 1 }, { t: 'Nota', ancho: 30 }],
        filas: consultas.filter((c) => enMes(c.fecha)).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha))).map((c) => [dia(c.fecha), c.nombre || '', c.telefono || '', c.asunto || '', c.canal || '',
          (L.ESTADOS_CONSULTA.find((e) => e.id === c.estado) || L.ESTADOS_CONSULTA[0]).nombre, Number(c.valor) || 0, c.nota || '']) },
      { nombre: 'Inventario', columnas: [{ t: 'Repuesto', ancho: 36 }, { t: 'Existencia', ancho: 12 }, { t: 'Avisar en', ancho: 10 }, { t: 'Mi costo', dinero: 1 }, { t: 'Precio', dinero: 1 }, { t: 'Valor a costo', dinero: 1 }],
        filas: inventario.map((r) => [r.nombre, r.existencia, Number(r.minimo) || 0, Number(r.costo) || 0, Number(r.precio) || 0, r.valor]) },
      { nombre: 'Clientes', columnas: [{ t: 'Nombre', ancho: 30 }, { t: 'Documento', ancho: 16 }, { t: 'Celular', ancho: 14 }, { t: 'Correo', ancho: 28 }, { t: 'Dirección', ancho: 30 }, { t: 'Órdenes', ancho: 10 }],
        filas: clientes.map((c) => [c.nombre, c.documento || '', c.telefono || '', c.correo || '', c.direccion || '', ordenes.filter((o) => o.clienteId === c.id).length]) }
    ];
  }

  const api = { zip, crc32, xlsx, hojasDelTaller };
  raiz.TSI = raiz.TSI || {};
  raiz.TSI.excel = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
