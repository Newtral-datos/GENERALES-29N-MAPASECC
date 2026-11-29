// Mapa de resultados por sección censal.
//
// Dos vistas sobre la misma capa de tiles:
//
//   "ganador"       — categórica. Los colores son los de cada partido, que no
//                     son una paleta que podamos elegir: el PP es azul y el
//                     PSOE rojo, se salgan o no de la banda de luminosidad que
//                     pide el skill `dataviz`. Lo que sí está en nuestra mano,
//                     y es lo que se hace aquí, es (1) el filete neutro que
//                     separa polígonos minúsculos y (2) la codificación
//                     secundaria: leyenda siempre visible y popup con siglas,
//                     para que la identidad nunca dependa solo del color.
//   "participacion" — secuencial de un solo tono (el teal de Newtral,
//                     claro → oscuro), escalonada por cuantiles porque la
//                     participación tiene colas largas y un reparto lineal
//                     dejaría media España en el mismo tono.
//
// Los tiles llevan **solo la geometría** y los identificadores estáticos; los
// resultados vienen en un JSON por convocatoria y se unen aquí con
// `setFeatureState` sobre el `cusec`. Dos motivos: actualizar resultados no
// obliga a regenerar 100 MB de tiles (el JSON son 3 MB, menos de 1 comprimido)
// y ningún fichero pasa de los 50 MB de aviso de GitHub. Partir los tiles por
// elección habría sido peor: la geometría es el 38 % del peso y se duplicaría.
//
// El color de cada sección se calcula en JS y se guarda en el estado de la
// feature ya resuelto a hexadecimal (`c` para la vista de ganador, `cp` para
// la de participación). Así las expresiones de pintado son un `coalesce` y no
// hay que comparar con null dentro del estilo, que es donde es fácil que un
// hueco se cuele como si fuera un 0.

const RAMPA_PARTICIPACION = [
  "#e3f7f2",
  "#adf0de",
  "#5af2c9",
  "#01f3b3", // ancla: color corporativo
  "#0ab88a",
  "#0e8162",
  "#0e4335",
];

// Cuántas marcas se nombran en la leyenda antes de agrupar el resto. El mapa
// lo deciden dos colores —PP y PSOE se llevan el 94 % de las secciones—, así
// que una leyenda larga es una lista de colores que no se distinguen a simple
// vista. Las que quedan fuera siguen identificadas en el popup, que es donde
// se consulta una sección concreta.
const MARCAS_EN_LEYENDA = 5;

const fmt = new Intl.NumberFormat("es-ES");
const fmtPct = (v) =>
  v == null ? "—" : `${new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1 }).format(v)} %`;

const esOscuro = window.matchMedia("(prefers-color-scheme: dark)").matches;
const BASEMAP_URL = esOscuro
  ? "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}"
  : "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}";

// España continental + Canarias. El mapa es deslizable, así que a Canarias se
// llega navegando: aquí no se recorta en un recuadro aparte como en el panel,
// porque eso solo tiene sentido en un SVG de tamaño fijo.
const BOUNDS_ESPANA = [
  [-18.3, 27.5],
  [4.6, 43.9],
];

const POPUP_OPTIONS = { closeButton: true, maxWidth: "280px" };

// Qué se pinta: la variable (ganador / participación) y la convocatoria
// (actual / anterior). Las dos viajan en el mismo tile, así que cambiar de
// convocatoria es repintar, no volver a descargar nada.
let vistaActual = "ganador";
let convActual = "actual";
let meta = null;

// Resultados por convocatoria, indexados por `cusec`. Se cargan a demanda: la
// que no se está mirando no se descarga hasta que se pulsa su botón.
const datos = { actual: null, anterior: null };

// Recuentos del cruce geometría ↔ resultados (`data/geometria.json`). Es
// informativo: si no está, el mapa funciona igual y la leyenda omite la fila.
let geometria = null;

function fichero(clave) {
  return meta.ficheros[clave];
}

async function cargarDatos(clave) {
  if (datos[clave]) return datos[clave];
  const res = await fetch(fichero(clave));
  const crudo = await res.json();
  // Se deja indexado por cusec tal cual viene (ya es un objeto) y con la tabla
  // de partidos al lado, que es lo que resuelve los índices de cada sección.
  datos[clave] = crudo;
  return crudo;
}

// Una sección en la convocatoria activa, ya desempaquetada del formato
// posicional. `null` si esa sección no existe en esa convocatoria.
function seccion(cusec, clave = convActual) {
  const d = datos[clave];
  if (!d) return null;
  const s = d.secciones[cusec];
  if (!s) return null;
  const [gi, par, cen, val, emp, top] = s;
  return {
    ganador: d.partidos[gi][0],
    color: d.partidos[gi][1],
    participacion: par,
    censo: cen,
    validos: val,
    empate: Boolean(emp),
    top: top.map(([pi, pct, dif]) => ({
      siglas: d.partidos[pi][0],
      color: d.partidos[pi][1],
      pct,
      dif,
    })),
  };
}

// Color de la rampa de participación. El escalonado por cuantiles se hace aquí
// y no en una expresión `step` del estilo para que el hueco sin dato no tenga
// que resolverse comparando con null dentro de MapLibre.
function colorParticipacion(valor) {
  if (valor == null) return meta.grisSinDatos;
  const cortes = meta.participacion.cortes;
  let i = 0;
  while (i < cortes.length && valor >= cortes[i]) i++;
  return RAMPA_PARTICIPACION[i];
}

// Vuelca los colores de una convocatoria al estado de las features. Es la
// única parte cara del cambio de vista (una llamada por sección), así que se
// hace solo al cambiar de convocatoria, no al cambiar de variable: los dos
// colores se guardan a la vez.
let estadoAplicado = null;

function aplicarEstado(map, clave) {
  const d = datos[clave];
  if (!d || estadoAplicado === clave) return;
  // **Una sola vez por convocatoria, nunca por tile.** MapLibre guarda el
  // estado a nivel de fuente y lo aplica a los tiles a medida que llegan, así
  // que no hay que reaplicarlo al navegar: engancharlo a `sourcedata` serían
  // 36.459 llamadas cada vez que entra un tile nuevo.
  estadoAplicado = clave;
  const objetivo = { source: "secciones", sourceLayer: "secciones", id: null };
  for (const cusec in d.secciones) {
    const s = d.secciones[cusec];
    objetivo.id = cusec;
    map.setFeatureState(objetivo, {
      c: d.partidos[s[0]][1],
      cp: colorParticipacion(s[1]),
    });
  }
}

const etiquetaConv = () =>
  convActual === "actual" ? meta.convocatoria : meta.convocatoriaAnterior;
const esSimulada = () =>
  convActual === "actual" ? meta.simulado : meta.simuladoAnterior;

// Tres estados distintos, y conviene no confundirlos porque cada uno quiere su
// mensaje: **sin datos** es que esa convocatoria todavía no tiene resultados
// (el mapa entero en gris, que es como se publica antes de que el Ministerio
// sirva los ficheros por mesa); **simulada** es que las cifras existen pero
// están inventadas; y una sección suelta sin pareja es un desajuste del
// seccionado. Decir "sin resultados en 29N" por el seccionado cuando lo que
// pasa es que aún no se ha contado manda a buscar un fallo que no existe.
const sinDatos = (clave = convActual) =>
  Boolean(clave === "actual" ? meta.sinDatos : meta.sinDatosAnterior);

// El color sale del estado de la feature, donde `aplicarEstado()` ya lo ha
// dejado resuelto. El `coalesce` cubre dos casos a la vez con el gris de "sin
// datos": la sección que no existe en esta convocatoria y el instante entre
// que se dibuja un tile nuevo y se le aplica el estado.
function colorDeVista() {
  const clave = vistaActual === "ganador" ? "c" : "cp";
  return ["to-color", ["coalesce", ["feature-state", clave], meta.grisSinDatos]];
}

function pintarLeyenda() {
  const el = document.getElementById("legend");
  el.innerHTML = "";

  const titulo = document.createElement("p");
  titulo.className = "legend__title";
  titulo.textContent =
    (vistaActual === "ganador" ? "Partido más votado" : "Participación sobre censo") +
    ` — ${etiquetaConv()}`;
  el.appendChild(titulo);

  // Una convocatoria sin resultados no tiene nada que explicar: ni marcas
  // ganadoras ni tramos de participación. Enseñar la rampa de todas formas
  // invitaría a leer en el mapa unos colores que no están en pantalla, así que
  // la leyenda se reduce al único color que sí se ve y lo dice en prosa.
  if (sinDatos()) {
    const total = geometria?.secciones;
    el.appendChild(
      filaLeyenda(
        meta.grisSinDatos,
        "Sin datos todavía",
        total ? `${fmt.format(total)} secc.` : undefined
      )
    );

    const espera = document.createElement("p");
    espera.className = "legend__note";
    espera.textContent =
      `El Ministerio publica el recuento por mesa —de donde sale la sección censal— ` +
      `al cerrar el escrutinio, no durante la noche. Pulsa ${meta.convocatoriaAnterior} ` +
      `para ver el mapa con resultados.`;
    el.appendChild(espera);
    return;
  }

  if (vistaActual === "ganador") {
    // Cada convocatoria tiene su propio catálogo de marcas ganadoras: en 23J
    // no existía el Frente Amplio y en 29N no existe SUMAR, así que la leyenda
    // cambia con el conmutador en vez de ser una lista fija.
    const marcas = convActual === "actual" ? meta.marcas : meta.marcasAnterior;
    const cabeza = marcas.slice(0, MARCAS_EN_LEYENDA);
    const cola = marcas.slice(MARCAS_EN_LEYENDA);

    cabeza.forEach((m) => el.appendChild(filaLeyenda(m.color, m.siglas, `${fmt.format(m.secciones)} secc.`)));

    if (cola.length) {
      const secciones = cola.reduce((suma, m) => suma + m.secciones, 0);
      el.appendChild(
        filaLeyenda("#9AA0A6", `Otras (${cola.length})`, `${fmt.format(secciones)} secc.`)
      );
    }
  } else {
    const bordes = [meta.participacion.min, ...meta.participacion.cortes, meta.participacion.max];
    RAMPA_PARTICIPACION.forEach((hex, i) => {
      const etiqueta =
        i === RAMPA_PARTICIPACION.length - 1
          ? `> ${fmtPct(bordes[i])}`
          : `${fmtPct(bordes[i])} – ${fmtPct(bordes[i + 1])}`;
      el.appendChild(filaLeyenda(hex, etiqueta));
    });
  }

  // Lectura defensiva a propósito: esto se pinta **antes** de crear el mapa,
  // así que un campo que falte en la metadata no puede lanzar — si lo hace, se
  // lleva por delante el mapa base y la página queda en blanco sin que nada
  // apunte a la leyenda. Ya pasó al repartir `meta.json` en dos ficheros.
  const sinResultados = geometria?.sinResultados;
  if (sinResultados) {
    el.appendChild(
      filaLeyenda(meta.grisSinDatos, "Sin datos", `${fmt.format(sinResultados)} secc.`)
    );
  }

  const nota = document.createElement("p");
  nota.className = "legend__note";
  nota.textContent =
    vistaActual === "ganador"
      ? `Porcentajes sobre ${meta.denominadorPct}. El seccionado es del INE 2025.`
      : // La escala es la misma en las dos convocatorias a propósito: si cada
        // una tuviera la suya, el mismo tono significaría cosas distintas y el
        // conmutador dejaría de servir para comparar.
        `Censo de escrutinio más C.E.R.E. Misma escala en ${meta.convocatoria} y ${meta.convocatoriaAnterior}.`;
  el.appendChild(nota);
}

function filaLeyenda(color, etiqueta, extra) {
  const fila = document.createElement("div");
  fila.className = "legend__row";
  fila.innerHTML =
    `<span class="legend__swatch" style="background:${color}"></span>` +
    `<span class="legend__label">${etiqueta}</span>` +
    (extra ? `<span class="legend__extra">${extra}</span>` : "");
  return fila;
}

// Diferencia en puntos respecto a la convocatoria anterior.
//
// `null` (la clave no viaja en el tile) significa "no comparable": la marca no
// se presentó con esas siglas la vez anterior. Se pinta como "—", nunca como
// un 0 ni como un +0,0, que sería afirmar que se quedó igual. Misma norma que
// la columna "Dif." del panel.
function delta(valor) {
  if (valor == null) return '<span class="delta delta--nd" title="No comparable">—</span>';
  if (Math.abs(valor) < 0.05) return '<span class="delta delta--igual">=</span>';
  const clase = valor > 0 ? "delta--sube" : "delta--baja";
  const signo = valor > 0 ? "+" : "−";
  const num = new Intl.NumberFormat("es-ES", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(Math.abs(valor));
  return `<span class="delta ${clase}">${signo}${num}</span>`;
}

// `props` son las propiedades del tile (cusec, municipio, provincia) y los
// datos de voto se buscan en el JSON de la convocatoria activa. Antes venía
// todo del tile; ahora el tile solo identifica la sección.
function popupHtml(props) {
  const conv = etiquetaConv();
  const s = seccion(props.cusec);

  // La sección puede no tener datos por dos motivos muy distintos, y el pie
  // tiene que decir el que toca: o esa convocatoria no tiene resultados
  // todavía (el mapa entero está en gris), o es esta sección la que no tiene
  // pareja en el seccionado del INE. Mandar a mirar el seccionado cuando lo
  // que falta es el escrutinio es mandar a buscar un fallo que no existe.
  if (!s) {
    const cabecera = `
        <p class="popup__title">${props.muni || "Sección"}</p>
        <p class="popup__subtitle">${props.prov} — sección ${props.cusec}</p>`;

    if (sinDatos()) {
      return `
      <div class="popup">
        ${cabecera}
        <p class="popup__vacio">Aún no hay resultados de ${conv}</p>
        <p class="popup__pie">
          La sección censal se agrega desde el recuento por mesa, que el
          Ministerio publica al cerrar el escrutinio. Hasta entonces el mapa de
          ${conv} está en gris. Los resultados de
          ${meta.convocatoriaAnterior} ya se pueden consultar con el conmutador.
        </p>
      </div>`;
    }

    return `
      <div class="popup">
        ${cabecera}
        <p class="popup__vacio">Sin resultados en ${conv}</p>
        <p class="popup__pie">
          El seccionado del mapa es del INE 2025. Las secciones que se crearon,
          se fusionaron o se renumeraron entre una convocatoria y otra no tienen
          pareja en las dos.
        </p>
      </div>`;
  }

  // La columna de diferencia solo se puede enseñar viendo la convocatoria
  // actual: el `dif` de cada marca es contra la anterior, y no existe un
  // "anterior del anterior". En la vista de 23J la tabla va a dos columnas.
  const hayComparativa = convActual === "actual" && Boolean(meta.convocatoriaAnterior);

  const filas = s.top
    .map(
      (t) => `
        <tr>
          <th scope="row">
            <span class="popup__swatch" style="background:${t.color}"></span>
            <span class="popup__siglas">${t.siglas}</span>
          </th>
          <td class="popup__pct">${fmtPct(t.pct)}</td>
          ${hayComparativa ? `<td class="popup__dif">${delta(t.dif)}</td>` : ""}
        </tr>
        <tr class="popup__fila-barra">
          <td colspan="${hayComparativa ? 3 : 2}">
            <div class="popup__barra">
              <i style="width:${Math.min(t.pct, 100)}%;background:${t.color}"></i>
            </div>
          </td>
        </tr>`
    )
    .join("");

  // El vuelco se calcula contra la otra convocatoria, pero solo si ya está
  // descargada: con la carga a demanda puede no estarlo todavía, y entonces no
  // se dice nada en vez de afirmar algo sin tener el dato.
  const otraClave = convActual === "actual" ? "anterior" : "actual";
  const otra = seccion(props.cusec, otraClave);
  const otraConv =
    otraClave === "anterior" ? meta.convocatoriaAnterior : meta.convocatoria;
  let vuelco = "";
  if (otra) {
    vuelco =
      otra.ganador !== s.ganador
        ? `<p class="popup__vuelco">
             Cambia de partido: ${convActual === "actual" ? "era" : "pasa a ser"}
             <strong>${otra.ganador}</strong> en ${otraConv}
           </p>`
        : `<p class="popup__mantiene">También fue el más votado en ${otraConv}</p>`;
  }

  const dpar =
    otra && s.participacion != null && otra.participacion != null
      ? s.participacion - otra.participacion
      : null;

  return `
    <div class="popup">
      <p class="popup__title">${props.muni}</p>
      <p class="popup__subtitle">${props.prov} — sección ${props.cusec}</p>

      <div class="popup__ganador">
        <span class="popup__ganador-label">Más votado — ${conv}</span>
        <span class="popup__ganador-valor">
          <span class="popup__swatch popup__swatch--grande" style="background:${s.color}"></span>
          ${s.empate ? "Empate" : s.ganador}
        </span>
      </div>
      ${vuelco}

      <table class="popup__tabla">
        <thead>
          <tr>
            <th scope="col">Fuerza</th>
            <th scope="col">${conv}</th>
            ${hayComparativa ? `<th scope="col">vs ${meta.convocatoriaAnterior}</th>` : ""}
          </tr>
        </thead>
        <tbody>${filas}</tbody>
      </table>

      <div class="popup__row">
        <span>Participación</span>
        <span class="popup__row-valor">
          ${fmtPct(s.participacion)}
          ${otra ? delta(dpar) : ""}
        </span>
      </div>
      <div class="popup__row"><span>Censo</span><span>${fmt.format(s.censo)}</span></div>
      <div class="popup__row"><span>Votos válidos</span><span>${fmt.format(s.validos)}</span></div>
      ${esSimulada() ? '<p class="popup__pie popup__pie--simulado">Cifras simuladas, no son resultados.</p>' : ""}
    </div>`;
}

// Buscador local sobre el índice de municipios: no depende de un geocoder
// externo, así desambigua los nombres repetidos en varias provincias y solo
// encuentra lo que el mapa tiene de verdad.
function buscador(map, indice) {
  const input = document.getElementById("geocoder-input");
  const lista = document.getElementById("geocoder-results");
  const buscables = indice.map((m) => ({
    ...m,
    busca: `${m.municipio} ${m.provincia}`.toLowerCase(),
  }));

  function cerrar() {
    lista.classList.remove("is-open");
    lista.innerHTML = "";
  }

  function ir(m) {
    map.fitBounds(
      [
        [m.bbox[0], m.bbox[1]],
        [m.bbox[2], m.bbox[3]],
      ],
      { maxZoom: 13, padding: 48, duration: 700 }
    );
    cerrar();
    input.value = "";
    document.body.classList.add("controls-collapsed");
    document.getElementById("controls-toggle")?.classList.remove("is-active");
  }

  input.addEventListener("input", () => {
    const q = input.value.trim().toLowerCase();
    if (q.length < 2) return cerrar();

    const encontrados = buscables.filter((m) => m.busca.includes(q)).slice(0, 8);
    if (!encontrados.length) return cerrar();

    lista.innerHTML = "";
    encontrados.forEach((m) => {
      const li = document.createElement("li");
      li.className = "geocoder__result";
      li.innerHTML = `<span class="muni">${m.municipio}</span><span class="prov">${m.provincia}</span>`;
      li.addEventListener("click", () => ir(m));
      lista.appendChild(li);
    });
    lista.classList.add("is-open");
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".geocoder")) cerrar();
  });
}

// Repinta sin volver a pedir nada: las dos convocatorias y las dos variables
// viajan en el mismo tile, así que un cambio de vista es solo una expresión de
// color nueva.
function repintar(map) {
  map.setPaintProperty("secciones-fill", "fill-color", colorDeVista());
  pintarLeyenda();
  actualizarAviso();
}

function cambioDeVista(map) {
  document.querySelectorAll(".vista-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.vista === vistaActual) return;
      vistaActual = btn.dataset.vista;
      document.querySelectorAll(".vista-btn").forEach((b) => b.classList.toggle("is-active", b === btn));
      repintar(map);
    });
  });

  document.querySelectorAll(".conv-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (btn.dataset.conv === convActual) return;
      const clave = btn.dataset.conv;
      document.querySelectorAll(".conv-btn").forEach((b) => b.classList.toggle("is-active", b === btn));
      // Los popups abiertos se quedarían con las cifras de la otra
      // convocatoria y su cabecera diciendo el año equivocado.
      document.querySelectorAll(".maplibregl-popup").forEach((el) => el.remove());

      // La otra convocatoria puede no estar descargada todavía: se pide ahora
      // y el botón avisa mientras llega, en vez de dejar el mapa en gris sin
      // explicación.
      btn.classList.add("is-cargando");
      await cargarDatos(clave);
      btn.classList.remove("is-cargando");

      convActual = clave;
      aplicarEstado(map, clave);
      repintar(map);
    });
  });
}

// Impide alejarse más allá de "España entera a la vista".
//
// No se puede fijar a un número: el zoom al que cabe el país depende del
// tamaño de la ventana (3,4 en un móvil de 390 px, 5,5 en una pantalla ancha),
// así que un mínimo fijo o recorta el mapa en el teléfono o deja alejarse
// hasta ver medio Atlántico en el escritorio. Se lo preguntamos a MapLibre con
// `cameraForBounds`, que es el mismo cálculo que hace `fitBounds`.
//
// Se recalcula al redimensionar porque girar el móvil cambia el encaje; y como
// bajar el mínimo nunca puede dejar la cámara fuera de rango, se aplica
// siempre, pero el `easeTo` solo entra si la vista se había quedado por debajo
// del suelo nuevo.
function limitarAlejamiento(map) {
  const aplicar = () => {
    const camara = map.cameraForBounds(BOUNDS_ESPANA, { padding: 20 });
    if (!camara || camara.zoom == null) return;
    // Un pelín por debajo del encaje: justo en el límite, un redondeo deja un
    // filo de borde cortado y se ve como si el mapa no cupiera.
    const suelo = camara.zoom - 0.1;
    map.setMinZoom(suelo);
    if (map.getZoom() < suelo) map.easeTo({ zoom: suelo, duration: 0 });
  };

  aplicar();
  let pendiente;
  window.addEventListener("resize", () => {
    clearTimeout(pendiente);
    pendiente = setTimeout(aplicar, 150);
  });
}

// El faldón avisa de una sola cosa: que las cifras que se ven están
// **inventadas**. Depende de la convocatoria, porque el 29N puede ser simulado
// mientras 2023 son resultados reales y ahí el aviso sería falso.
//
// Y no se usa para "aún no hay resultados", que es el otro estado posible: ahí
// no hay ni una cifra en pantalla que nadie pueda tomar por buena —el mapa
// entero está en gris, que se ve solo—, y un faldón permanente desde días
// antes de la jornada acaba siendo mobiliario que nadie lee. Eso se dice en la
// leyenda y en el popup, que es donde el lector está mirando cuando le surge
// la pregunta.
function actualizarAviso() {
  const aviso = document.getElementById("aviso");

  if (!esSimulada()) {
    aviso.hidden = true;
    document.body.classList.remove("con-aviso");
    return;
  }

  document.getElementById("aviso-titulo").textContent = "Datos simulados.";
  document.getElementById("aviso-texto").textContent =
    `Las cifras de ${meta.convocatoria} están generadas a partir de los resultados reales ` +
    `de ${meta.convocatoriaAnterior} para poder probar el mapa y su comparador. No son ` +
    `resultados. Pulsa ${meta.convocatoriaAnterior} para ver datos reales.`;
  aviso.hidden = false;
  document.body.classList.add("con-aviso");
}

function togglesMovil() {
  const controles = document.getElementById("controls-toggle");
  const leyenda = document.getElementById("legend-toggle");

  controles.addEventListener("click", () => {
    const abierto = document.body.classList.toggle("controls-collapsed") === false;
    controles.classList.toggle("is-active", abierto);
  });
  leyenda.addEventListener("click", () => {
    const abierto = document.body.classList.toggle("legend-collapsed") === false;
    leyenda.classList.toggle("is-active", abierto);
  });
}

async function main() {
  const protocolo = new pmtiles.Protocol();
  maplibregl.addProtocol("pmtiles", protocolo.tile);
  const urlTiles = new URL("datos/secciones.pmtiles", window.location.href).href;

  const [metaRes, indiceRes, geomRes] = await Promise.all([
    fetch("datos/meta.json"),
    fetch("datos/indice-municipios.json"),
    // Informativo: si falla, el mapa sigue. No se mete en el Promise.all con
    // `await` directo para que un 404 aquí no impida arrancar.
    fetch("datos/geometria.json").catch(() => null),
  ]);
  meta = await metaRes.json();
  const indice = await indiceRes.json();
  geometria = geomRes && geomRes.ok ? await geomRes.json() : null;

  // Los resultados de la convocatoria que se enseña al abrir. La otra espera a
  // que se pulse su botón.
  await cargarDatos("actual");

  // El subtítulo no lleva coletilla de convocatoria: el conmutador está a la
  // vista y ya dice en qué año estás, así que repetirlo arriba era una segunda
  // voz diciendo lo mismo.

  // Las etiquetas del conmutador salen de la propia metadata: si mañana la
  // convocatoria anterior pasa a ser otra, no hay que tocar el HTML.
  document.querySelector('.conv-btn[data-conv="actual"]').textContent = meta.convocatoria;
  document.querySelector('.conv-btn[data-conv="anterior"]').textContent = meta.convocatoriaAnterior;

  pintarLeyenda();
  actualizarAviso();

  const map = new maplibregl.Map({
    container: "map",
    style: {
      version: 8,
      sources: {
        basemap: {
          type: "raster",
          tiles: [BASEMAP_URL],
          tileSize: 256,
          attribution: "Tiles &copy; Esri · Seccionado INE 2025 · Resultados Ministerio del Interior",
        },
        secciones: {
          type: "vector",
          url: `pmtiles://${urlTiles}`,
          promoteId: "cusec",
        },
        provincias: { type: "geojson", data: "datos/provincias.geojson" },
      },
      layers: [
        { id: "basemap", type: "raster", source: "basemap" },
        {
          id: "secciones-fill",
          type: "fill",
          source: "secciones",
          "source-layer": "secciones",
          paint: { "fill-color": colorDeVista(), "fill-opacity": 0.82 },
        },
        {
          // El filete neutro que pide el AGENTS.md para marcas pequeñas: a
          // nivel nacional las secciones son casi subpíxel y un borde siempre
          // visible se comería el relleno, así que aparece al acercarse.
          id: "secciones-linea",
          type: "line",
          source: "secciones",
          "source-layer": "secciones",
          paint: {
            "line-color": "rgba(73, 73, 73, 0.6)",
            "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0, 10, 0.4, 13, 1],
          },
        },
        {
          // Las provincias dan la referencia que un mar de 36.000 secciones no
          // da por sí solo. Van encima del relleno y debajo del hover.
          id: "provincias-linea",
          type: "line",
          source: "provincias",
          paint: {
            "line-color": esOscuro ? "rgba(255,255,255,0.5)" : "rgba(11,11,11,0.45)",
            "line-width": ["interpolate", ["linear"], ["zoom"], 4, 0.5, 8, 1, 12, 1.4],
          },
        },
        {
          id: "secciones-hover",
          type: "line",
          source: "secciones",
          "source-layer": "secciones",
          paint: {
            "line-color": esOscuro ? "#ffffff" : "#0b0b0b",
            "line-width": ["case", ["boolean", ["feature-state", "hover"], false], 2, 0],
          },
        },
      ],
    },
    bounds: BOUNDS_ESPANA,
    fitBoundsOptions: { padding: 20 },
    // Arranca en el mínimo de los tiles y `limitarAlejamiento()` lo sube al
    // encaje real de España en cuanto el mapa sabe su tamaño. No se pone un
    // número fijo aquí porque el zoom al que cabe el país depende de la
    // pantalla: 3,4 en un móvil y 5,5 en una pantalla ancha.
    minZoom: 3,
    maxZoom: 15,
    attributionControl: true,
  });

  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");

  // Hover por feature-state, que solo toca la GPU. Hacerlo con setFilter en
  // cada mousemove recompila el estilo en cada píxel y con 36.000 polígonos se
  // nota muchísimo.
  const objetivo = { source: "secciones", sourceLayer: "secciones", id: null };
  let activo = null;

  function marcar(id, valor) {
    if (id == null) return;
    objetivo.id = id;
    map.setFeatureState(objetivo, { hover: valor });
  }

  map.on("mousemove", "secciones-fill", (e) => {
    if (!e.features.length) return;
    const id = e.features[0].id;
    if (id === activo) return;
    map.getCanvas().style.cursor = "pointer";
    marcar(activo, false);
    activo = id;
    marcar(activo, true);
  });

  map.on("mouseleave", "secciones-fill", () => {
    map.getCanvas().style.cursor = "";
    marcar(activo, false);
    activo = null;
  });

  map.on("click", "secciones-fill", (e) => {
    const props = e.features[0].properties;
    const popup = new maplibregl.Popup(POPUP_OPTIONS)
      .setLngLat(e.lngLat)
      .setHTML(popupHtml(props))
      .addTo(map);

    // El filete de 3px de la cabecera, con el color del partido más votado en
    // esta sección: el mismo con el que está pintado el polígono que se acaba
    // de pulsar, así que la tarjeta y el mapa concuerdan sin leer nada. En un
    // empate `color` ya es el gris neutro —igual que el relleno—, y sin datos
    // va el gris de "sin datos". Se pone en el elemento del popup y no en el
    // HTML porque el borde vive en `.maplibregl-popup-content`, que lo crea
    // MapLibre; la variable CSS hereda hasta ahí.
    const s = seccion(props.cusec);
    popup
      .getElement?.()
      ?.style.setProperty("--filete-popup", s ? s.color : meta.grisSinDatos);
  });

  map.on("load", () => {
    aplicarEstado(map, "actual");
    buscador(map, indice);
    cambioDeVista(map);
    togglesMovil();
    limitarAlejamiento(map);
  });

}

main();
