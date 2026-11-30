// Mapa de resultados por sección censal.
//
// Dos vistas sobre la misma capa de tiles:
//
//   "ganador"       — categórica **en el tono** y secuencial **en la
//                     intensidad**: el tono dice quién gana y lo oscuro que
//                     está dice con qué porcentaje. Los tonos no son una paleta
//                     que podamos elegir: el PP es azul y el PSOE rojo, se
//                     salgan o no de la banda de luminosidad que pide el skill
//                     `dataviz`. Lo que sí está en nuestra mano, y es lo que se
//                     hace aquí, es (1) el filete neutro que separa polígonos
//                     minúsculos y (2) la codificación secundaria: leyenda
//                     siempre visible y popup con siglas, para que la identidad
//                     nunca dependa solo del color.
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

// --- Intensidad del ganador -------------------------------------------------
//
// El tono es del partido y la intensidad es su porcentaje: un azul pálido es un
// PP que gana con el 28 % y un azul pleno es un PP que pasa del 50. Antes las
// dos cosas se pintaban igual, y "gana el PP" en una sección donde saca el 27 %
// de los votos con cuatro listas detrás no es el mismo dato que una mayoría
// absoluta.
//
// Los cortes son **fijos y compartidos por las dos convocatorias**, igual que
// la escala de participación: si cada año tuviera los suyos, el mismo tono
// significaría porcentajes distintos y el conmutador dejaría de servir para
// comparar. No son cuantiles a propósito, porque hay un umbral que sí significa
// algo —el 50 %, mayoría absoluta de la sección— y un cuantil lo partiría por
// donde caiga el reparto de ese año. Con estos tres cortes los cuatro tramos
// salen además razonablemente poblados en las dos: 22/35/30/13 % de las
// secciones en 2026 y 13/34/37/16 % en 2023.
const INTENSIDAD_CORTES = [33, 40, 50];

// Cuatro pasos y no más: son escalones de luminosidad dentro de un mismo tono,
// y a cinco los adyacentes dejan de distinguirse a tamaño de sección censal.
const INTENSIDAD_PASOS = 4;

// La ventana de luminosidad de la rampa, en OKLab.
//
// `TOPE_OSCURO` es lo que resuelve el problema de los colores de partido
// claros: el paso más oscuro es el color de la marca tal cual **si su
// luminosidad ya está en 0,60 o por debajo** —PP, PSOE, Junts, PNV, Podemos y
// Sumar lo cumplen, que son los que pintan el 99 % del mapa—, y para los que no
// (el amarillo de CCa, el naranja de ERC, el lima de Bildu) la rampa se desliza
// hacia abajo para tener recorrido. Un amarillo no tiene versión oscura que
// siga pareciendo amarillo, así que esos tonos se oscurecen un poco respecto a
// su color de marca; el tono se conserva exacto y las siglas siguen con su
// color literal en el popup y en la leyenda de la tabla.
//
// `SPAN` sale de medir: 0,27 de luminosidad repartidos en cuatro pasos dan
// ΔE ≈ 9 entre adyacentes para **todos** los partidos, por encima del umbral
// de 8 del skill `dataviz`. Y es la misma distancia en todos, así que "más
// oscuro" significa lo mismo en el azul que en el rojo.
const TOPE_OSCURO = 0.6;
const SPAN = 0.27;
// Los pasos claros pierden saturación, pero menos que luminosidad: bajarla a la
// par deja pasteles grises que se confunden entre partidos y con el gris de
// "sin datos".
const BAJADA_CHROMA = 0.45;

const srgbALineal = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const linealASrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

// Por qué OKLab y no aclarar en HSL o mezclar con blanco en RGB: las dos cosas
// giran el tono (el rojo del PSOE aclarado en HSL se va al naranja) y dan pasos
// de tamaño perceptivo distinto en cada tono, que es justo lo que no puede
// pasar si lo oscuro va a leerse como una cifra.
function hexAOklab(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = srgbALineal(((n >> 16) & 255) / 255);
  const g = srgbALineal(((n >> 8) & 255) / 255);
  const b = srgbALineal((n & 255) / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabARgbLineal(L, a, b) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

// Un OKLCh puede caer fuera de sRGB (pasa con los verdes y amarillos
// saturados). Se baja la saturación hasta que el color existe, que **conserva
// el tono**; recortar canal a canal, que es lo que hace el navegador solo, lo
// gira — y aquí el tono es la identidad del partido.
function oklchAHex(L, C, h) {
  let c = C;
  let rgb = oklabARgbLineal(L, c * Math.cos(h), c * Math.sin(h));
  const dentro = () => rgb.every((v) => v >= -0.001 && v <= 1.001);
  for (let i = 0; i < 40 && !dentro(); i++) {
    c *= 0.94;
    rgb = oklabARgbLineal(L, c * Math.cos(h), c * Math.sin(h));
  }
  return (
    "#" +
    rgb
      .map((v) => Math.round(255 * linealASrgb(Math.max(0, Math.min(1, v)))))
      .map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0"))
      .join("")
  );
}

// Los cuatro pasos de un partido, del más claro al más oscuro. Se cachea porque
// esto se pregunta una vez por sección —36.760 veces— y hay 16 marcas
// ganadoras: sin caché son 147.000 conversiones de color al aplicar el estado.
const rampas = new Map();

function rampaPartido(hex) {
  let r = rampas.get(hex);
  if (r) return r;
  const [L, a, b] = hexAOklab(hex);
  const C = Math.hypot(a, b);
  const h = Math.atan2(b, a);
  const base = Math.min(L, TOPE_OSCURO);
  r = [];
  for (let i = 0; i < INTENSIDAD_PASOS; i++) {
    const t = (INTENSIDAD_PASOS - 1 - i) / (INTENSIDAD_PASOS - 1); // i=0 → el claro
    r.push(oklchAHex(base + SPAN * t, C * (1 - BAJADA_CHROMA * t), h));
  }
  rampas.set(hex, r);
  return r;
}

function tramoIntensidad(pct) {
  let i = 0;
  while (i < INTENSIDAD_CORTES.length && pct >= INTENSIDAD_CORTES[i]) i++;
  return i;
}

// Color con el que se pinta el polígono. Sin porcentaje —no debería pasar, pero
// el dato puede venir a `null`— se usa el color de marca sin modular: el tono
// es el dato que sí se tiene, y un tramo inventado diría un porcentaje falso.
function colorGanador(hex, pct) {
  if (pct == null) return hex;
  return rampaPartido(hex)[tramoIntensidad(pct)];
}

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
  // `pctGanador` es el porcentaje de la marca que gana, que es lo que modula la
  // intensidad del relleno. Viene como primer elemento del top (el agregador lo
  // ordena por votos), pero se busca por índice en vez de darlo por hecho: si
  // algún día el orden cambia, esto pinta el tramo equivocado sin avisar.
  const delGanador = top.find(([pi]) => pi === gi) || top[0];
  const pctGanador = delGanador ? delGanador[1] : null;
  return {
    ganador: d.partidos[gi][0],
    color: d.partidos[gi][1],
    // El color de marca sin modular (`color`) sigue siendo el de las siglas; el
    // del polígono (`colorMapa`) lleva ya la intensidad del porcentaje.
    colorMapa: colorGanador(d.partidos[gi][1], pctGanador),
    pctGanador,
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
    const top = s[5];
    const delGanador = top.find(([pi]) => pi === s[0]) || top[0];
    objetivo.id = cusec;
    map.setFeatureState(objetivo, {
      c: colorGanador(d.partidos[s[0]][1], delGanador ? delGanador[1] : null),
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

    // La muestra de cada marca es su rampa entera, no un color plano: es la
    // única forma de que se lea que lo oscuro es el porcentaje y no otro
    // partido. Encima va la escala de tramos, una sola vez y alineada con las
    // cuatro celdas, que es lo que pone cifra a la intensidad.
    el.appendChild(escalaIntensidad());
    cabeza.forEach((m) =>
      el.appendChild(filaLeyenda(rampaPartido(m.color), m.siglas, `${fmt.format(m.secciones)} secc.`))
    );

    if (cola.length) {
      const secciones = cola.reduce((suma, m) => suma + m.secciones, 0);
      el.appendChild(
        filaLeyenda(rampaPartido("#9AA0A6"), `Otras (${cola.length})`, `${fmt.format(secciones)} secc.`)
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

  // La vista de ganador va sin nota: el encabezado ya dice que la intensidad es
  // el % del ganador, la tira lo enseña y el popup da la cifra exacta de la
  // sección, así que un párrafo repitiendo los cortes solo robaba sitio al
  // mapa. Decisión editorial del 30/11/2026 — los cortes están en el README.
  if (vistaActual !== "ganador") {
    const nota = document.createElement("p");
    nota.className = "legend__note";
    // La escala es la misma en las dos convocatorias a propósito: si cada una
    // tuviera la suya, el mismo tono significaría cosas distintas y el
    // conmutador dejaría de servir para comparar.
    nota.textContent =
      `Censo de escrutinio más C.E.R.E. Misma escala en ${meta.convocatoria} y ${meta.convocatoriaAnterior}.`;
    el.appendChild(nota);
  }
}

// `color` es un hex (una muestra plana, como en la rampa de participación o en
// la fila de "sin datos") o un array de hex, y entonces la muestra es una tira
// de celdas: una por tramo de intensidad, de más claro a más pleno.
function filaLeyenda(color, etiqueta, extra) {
  const fila = document.createElement("div");
  fila.className = "legend__row";
  const muestra = Array.isArray(color)
    ? `<span class="legend__swatch legend__swatch--rampa">` +
      color.map((c) => `<i style="background:${c}"></i>`).join("") +
      `</span>`
    : `<span class="legend__swatch" style="background:${color}"></span>`;
  fila.innerHTML =
    muestra +
    `<span class="legend__label">${etiqueta}</span>` +
    (extra ? `<span class="legend__extra">${extra}</span>` : "");
  return fila;
}

// El encabezado que dice qué significa la tira de cuatro celdas. Va en prosa y
// no como un eje con las cifras encima de cada celda: la tira mide 56 px y los
// cuatro rótulos ("menos de 33 %", "33-40"…) no caben debajo sin falsear la
// alineación, que en una leyenda es peor que no ponerlos. Las cifras exactas
// van en la nota del pie, y el porcentaje de la sección concreta en el popup.
function escalaIntensidad() {
  const el = document.createElement("p");
  el.className = "legend__escala";
  el.textContent = "Intensidad: % del ganador";
  return el;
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

// --- Buscador ---------------------------------------------------------------
//
// Dos fuentes, y el orden en pantalla es fijo:
//
//   "Direcciones" — calles y portales, de **CartoCiudad (IGN)**, el callejero
//                   oficial. Es una llamada a un servicio de terceros, que es
//                   el cambio de fondo: hasta el 30/11 el buscador era solo
//                   local y el mapa no pedía nada a nadie. Lo que se gana es lo
//                   que el titular promete —"calle a calle"—, porque buscar
//                   "Madrid" en un mapa de 3,3 millones de habitantes no lleva
//                   a ninguna parte.
//   "Municipios"  — el índice local (`datos/indice-municipios.json`). Se queda,
//                   y de primero en el código: es instantáneo, no sale de la
//                   página, trae el bbox de cada municipio —así el encuadre es
//                   el del municipio entero y no un punto— y solo encuentra lo
//                   que el mapa tiene de verdad. Es además la red de seguridad:
//                   si el IGN no contesta, el buscador sigue sirviendo.
//
// Por qué CartoCiudad y no Nominatim: es el callejero oficial español (IGN),
// responde con `Access-Control-Allow-Origin: *` —así que vale desde un sitio
// estático, sin servidor propio ni clave—, y la política de uso de Nominatim
// prohíbe expresamente el autocompletado al teclear, que es justo esto.
//
// Dos cosas que hay que saber antes de tocarlo:
//
// - **Lo que el lector teclea sale de la página** y llega a los servidores del
//   IGN. Es inevitable en un geocoder remoto, pero conviene saberlo y está
//   dicho en el README y en la atribución del mapa.
// - **El servicio devuelve dos cosas en dos llamadas**: `candidates` da la
//   lista pero con `lat`/`lng` a 0 en calles y municipios, y las coordenadas
//   solo llegan con `find` del candidato elegido. O sea: una petición mientras
//   se teclea (con freno y cancelable) y otra al pulsar un resultado. No hay
//   forma de hacerlo en una.
const CARTOCIUDAD = "https://www.cartociudad.es/geocoder/api/geocoder";

// Mínimo de letras para salir a la red. Dos bastan para filtrar el índice
// local, que es gratis; para el remoto son cuatro, porque "ca" devuelve ruido y
// cada tecla sería una petición al IGN.
const MIN_LOCAL = 2;
const MIN_REMOTO = 4;

// Freno al teclear: 280 ms es el hueco entre palabras de alguien escribiendo
// una dirección. Sin él, "serrano 10" son diez peticiones.
const FRENO_MS = 280;

// Qué tipos de CartoCiudad se enseñan. `portal` es un número de calle y
// `callejero` una vía entera; lo demás —`Municipio` y `poblacion`, que ya los
// da el índice local con bbox, y `toponimo` y `expendeduria`, que son negocios
// y estancos— es ruido para este mapa: buscando "gran via, bilbao" el servicio
// contesta con cuatro clínicas y un estanco antes que con la calle.
const TIPOS_DIRECCION = new Set(["portal", "callejero"]);

const RESULTADOS_DIRECCION = 6;
const RESULTADOS_MUNICIPIO = 6;

// Sin tildes y en minúsculas, para comparar lo que se teclea con lo que
// devuelven las dos fuentes: nadie escribe "Alcalà de Xivert" con el acento
// puesto, y el índice local y CartoCiudad no coinciden ni en eso.
const normalizar = (s) =>
  (s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

// CartoCiudad devuelve el callejero en MAYÚSCULAS ("CALLE SERRANO 10"), y una
// lista entera a voces no se lee. Se pasa a caja baja con inicial, dejando en
// minúscula las partículas y respetando los números y las siglas de una letra.
const PARTICULAS = new Set(["de", "del", "la", "las", "lo", "los", "el", "y", "da", "do", "dos", "i"]);

function bonito(texto) {
  return (texto || "")
    .toLowerCase()
    .split(/(\s+|\/)/)
    .map((p, i) => {
      if (!p.trim() || /^\d/.test(p)) return p;
      if (i > 0 && PARTICULAS.has(p)) return p;
      return p.charAt(0).toUpperCase() + p.slice(1);
    })
    .join("");
}

// El `address` de `candidates` ya trae el municipio pegado detrás ("CALLE
// SERRANO 10, Madrid"), y la segunda línea del resultado lo repite. Se quita.
function sinMunicipio(address, muni) {
  const cola = `, ${muni}`;
  return address.endsWith(cola) ? address.slice(0, -cola.length) : address;
}

// El orden que devuelve CartoCiudad no sirve tal cual: "calle serrano 10,
// madrid" contesta con cuatro portales de la calle Serrans de València antes
// que con el de Madrid. Así que se reordena aquí con lo único que el servicio
// no mira y nosotros sí tenemos: el municipio y la provincia que el lector ha
// escrito en la propia consulta.
function puntuar(r, q) {
  let p = 0;
  if (r.muni && q.includes(normalizar(r.muni))) p += 3;
  if (r.province && q.includes(normalizar(r.province))) p += 2;
  // Si la consulta lleva un número, lo que se busca es un portal concreto.
  if (r.type === "portal") p += /\d/.test(q) ? 2 : 1;
  return p;
}

function buscador(map, indice) {
  const input = document.getElementById("geocoder-input");
  const lista = document.getElementById("geocoder-results");
  const buscables = indice.map((m) => ({
    ...m,
    busca: normalizar(`${m.municipio} ${m.provincia}`),
  }));

  let pendiente = null; // temporizador del freno
  let enVuelo = null; // AbortController de la petición en curso
  let marcador = null; // la chincheta del último resultado localizado

  function cerrar() {
    lista.classList.remove("is-open");
    lista.innerHTML = "";
  }

  // Se cancela la petición anterior en vez de dejarla correr: si no, la
  // respuesta de "serran" puede llegar después que la de "serrano 10" y pintar
  // la lista de la consulta vieja sobre la nueva.
  function abortar() {
    if (enVuelo) enVuelo.abort();
    enVuelo = null;
  }

  async function pedir(ruta, params, señal) {
    const url = `${CARTOCIUDAD}/${ruta}?${new URLSearchParams(params)}`;
    const res = await fetch(url, { signal: señal });
    if (!res.ok) throw new Error(`CartoCiudad ${res.status}`);
    // `find` devuelve un objeto y `candidates` un array: se normaliza a lista.
    const d = await res.json();
    return Array.isArray(d) ? d : [d];
  }

  // Deja el mapa encima de lo que se ha buscado y **abre la ficha de la
  // sección**, que es el dato que el lector venía a ver: sin esto, buscar su
  // calle le deja mirando un polígono que todavía tiene que acertar a pulsar.
  function aterrizar(lngLat, caja) {
    if (caja) {
      map.fitBounds(caja, { maxZoom: 16, padding: 64, duration: 700 });
    } else {
      map.flyTo({ center: lngLat, zoom: 16, duration: 700 });
    }

    if (marcador) marcador.remove();
    marcador = new maplibregl.Marker({ color: "#0e8162" }).setLngLat(lngLat).addTo(map);

    // Hay que esperar a que la cámara llegue y los tiles de esa zona estén
    // dibujados: `queryRenderedFeatures` solo ve lo que hay pintado, así que
    // preguntar antes del `idle` devuelve vacío y no abriría ninguna ficha.
    //
    // Con red de seguridad por tiempo, y no es paranoia: si se elige **la misma
    // dirección dos veces**, la cámara ya está ahí, el mapa no se mueve y el
    // `idle` no vuelve a dispararse nunca — la ficha no se abriría y parecería
    // que el segundo clic no hace nada. El cerrojo impide que se abran dos.
    let abierta = false;
    const abrir = () => {
      if (abierta) return;
      abierta = true;
      const punto = map.project(lngLat);
      const encontradas = map.queryRenderedFeatures(punto, { layers: ["secciones-fill"] });
      if (!encontradas.length) return;
      const props = encontradas[0].properties;
      const popup = new maplibregl.Popup(POPUP_OPTIONS)
        .setLngLat(lngLat)
        .setHTML(popupHtml(props))
        .addTo(map);
      const s = seccion(props.cusec);
      popup
        .getElement?.()
        ?.style.setProperty("--filete-popup", s ? s.colorMapa : meta.grisSinDatos);
    };

    map.once("idle", abrir);
    setTimeout(abrir, 1500);
  }

  // Bbox de una geometría WKT de CartoCiudad. Una calle es una
  // MULTILINESTRING y **puede cruzar varias secciones censales**, así que se
  // encuadra entera en vez de caer en un punto cualquiera de ella; un portal es
  // un POINT y entonces no hay caja y se vuela al punto. Se saca con una
  // expresión regular sobre los pares de coordenadas: no hace falta entender el
  // tipo de geometría para quedarse con sus extremos.
  function cajaDe(wkt) {
    if (!wkt || wkt.startsWith("POINT")) return null;
    const nums = wkt.match(/-?\d+\.?\d*\s+-?\d+\.?\d*/g);
    if (!nums || nums.length < 2) return null;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const par of nums) {
      const [x, y] = par.split(/\s+/).map(Number);
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    return [
      [x0, y0],
      [x1, y1],
    ];
  }

  function recoger() {
    cerrar();
    input.value = "";
    document.body.classList.add("controls-collapsed");
    document.getElementById("controls-toggle")?.classList.remove("is-active");
  }

  function irAMunicipio(m) {
    map.fitBounds(
      [
        [m.bbox[0], m.bbox[1]],
        [m.bbox[2], m.bbox[3]],
      ],
      { maxZoom: 13, padding: 48, duration: 700 }
    );
    recoger();
  }

  // Segunda llamada: `candidates` no trae coordenadas de calles ni municipios
  // (vienen a 0,0), así que el punto se pide con `find` del candidato elegido.
  async function irADireccion(r, fila) {
    fila.classList.add("is-cargando");
    try {
      const [d] = await pedir("find", { q: r.address, id: r.id, type: r.type });
      if (!d || d.lat == null || d.lng == null) throw new Error("sin coordenadas");
      recoger();
      aterrizar([d.lng, d.lat], cajaDe(d.geom));
    } catch (e) {
      fila.classList.remove("is-cargando");
      fila.classList.add("is-error");
      // Sin coordenadas no hay nada que enseñar, y moverse a un sitio
      // equivocado es peor que no moverse: se dice y se deja la lista abierta.
      fila.innerHTML = `<span class="geocoder__aviso">No se ha podido localizar esta dirección</span>`;
    }
  }

  function filaResultado(principal, secundario, alPulsar) {
    const li = document.createElement("li");
    li.className = "geocoder__result";
    li.innerHTML =
      `<span class="muni">${principal}</span>` +
      (secundario ? `<span class="prov">${secundario}</span>` : "");
    li.addEventListener("click", () => alPulsar(li));
    lista.appendChild(li);
    return li;
  }

  function filaTexto(clase, texto) {
    const li = document.createElement("li");
    li.className = `geocoder__${clase}`;
    li.textContent = texto;
    lista.appendChild(li);
    return li;
  }

  // Un solo sitio que pinta la lista entera, y **siempre en el mismo orden**:
  // direcciones arriba, municipios abajo. Las direcciones tardan lo que tarde
  // el IGN, así que mientras llegan ocupan su hueco con un "Buscando…": si se
  // insertaran al llegar, la lista daría un salto justo cuando el lector va a
  // pulsar y acabaría abriendo otra cosa.
  function pintar(direcciones, municipios, estadoRemoto) {
    lista.innerHTML = "";

    if (estadoRemoto === "buscando") {
      filaTexto("grupo", "Direcciones");
      filaTexto("estado", "Buscando en el callejero…");
    } else if (estadoRemoto === "error") {
      filaTexto("grupo", "Direcciones");
      filaTexto("estado", "El callejero del IGN no responde ahora mismo");
    } else if (direcciones.length) {
      filaTexto("grupo", "Direcciones");
      for (const r of direcciones) {
        filaResultado(
          bonito(sinMunicipio(r.address, r.muni)),
          `${r.muni}${r.province && r.province !== r.muni ? ` · ${r.province}` : ""}`,
          (fila) => irADireccion(r, fila)
        );
      }
    }

    if (municipios.length) {
      filaTexto("grupo", "Municipios");
      for (const m of municipios) {
        filaResultado(m.municipio, m.provincia, () => irAMunicipio(m));
      }
    }

    // "Sin resultados" solo cuando las dos fuentes han contestado y ninguna
    // tiene nada: mientras el IGN está en vuelo hay un "Buscando…" en su sitio,
    // y decir "sin resultados" ahí sería mentir durante 300 ms.
    if (!direcciones.length && !municipios.length && estadoRemoto === null) {
      filaTexto("estado", "Sin resultados");
    }
    lista.classList.toggle("is-open", lista.children.length > 0);
  }

  async function buscar(bruto) {
    const q = normalizar(bruto);
    if (q.length < MIN_LOCAL) {
      abortar();
      return cerrar();
    }

    const municipios = buscables.filter((m) => m.busca.includes(q)).slice(0, RESULTADOS_MUNICIPIO);

    if (q.length < MIN_REMOTO) return pintar([], municipios, null);

    abortar();
    pintar([], municipios, "buscando");

    const ctrl = new AbortController();
    enVuelo = ctrl;
    try {
      // Se piden más de los que se enseñan porque al filtrar tipos y reordenar
      // se cae más de la mitad: con limite 6, "gran via bilbao" se quedaba sin
      // una sola calle después de tirar las clínicas y el estanco.
      const crudos = await pedir("candidates", { q: bruto, limit: 15 }, ctrl.signal);
      if (ctrl !== enVuelo) return; // llegó una respuesta vieja: se tira
      const direcciones = crudos
        .filter((r) => TIPOS_DIRECCION.has(r.type) && r.address)
        .map((r, i) => ({ r, i, p: puntuar(r, q) }))
        .sort((a, b) => b.p - a.p || a.i - b.i)
        .slice(0, RESULTADOS_DIRECCION)
        .map((x) => x.r);
      // Que no haya direcciones **no** es un error del servicio: pasa con
      // cualquier texto que no sea una calle. El bloque de direcciones
      // desaparece y los municipios se quedan; el aviso de "no responde" se
      // reserva para cuando de verdad ha fallado la petición.
      pintar(direcciones, municipios, null);
    } catch (e) {
      if (e.name === "AbortError") return;
      // El mapa no se cae porque el IGN esté caído: se dice en la lista y los
      // municipios siguen ahí, que es el buscador que había antes del 30/11.
      if (ctrl === enVuelo) pintar([], municipios, "error");
    }
  }

  input.addEventListener("input", () => {
    const bruto = input.value.trim();
    clearTimeout(pendiente);
    // El índice local es gratis, así que responde sin esperar al freno; el
    // freno solo afecta a la petición al IGN, que es lo que hay que racionar.
    pendiente = setTimeout(() => buscar(bruto), bruto.length < MIN_REMOTO ? 0 : FRENO_MS);
  });

  // Enter abre el primer resultado, que es lo que hace cualquiera que escriba
  // su dirección y no vaya a coger el ratón; Escape cierra sin tocar el mapa.
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") return cerrar();
    if (e.key === "Enter") lista.querySelector(".geocoder__result")?.click();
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
          // CartoCiudad va citado porque el IGN lo pide y porque el lector
          // tiene derecho a saber a quién llega lo que escribe en el buscador.
          attribution:
            "Tiles &copy; Esri · Seccionado INE 2025 · Resultados Ministerio del Interior · " +
            "Direcciones: CartoCiudad (IGN)",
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
    // esta sección **y su intensidad** (`colorMapa`, no el color de marca): es
    // exactamente el del polígono que se acaba de pulsar, así que la tarjeta y
    // el mapa concuerdan sin leer nada —y es lo que permite encontrar en la
    // leyenda el tramo en el que cae esta sección—. En un
    // empate `color` ya es el gris neutro —igual que el relleno—, y sin datos
    // va el gris de "sin datos". Se pone en el elemento del popup y no en el
    // HTML porque el borde vive en `.maplibregl-popup-content`, que lo crea
    // MapLibre; la variable CSS hereda hasta ahí.
    const s = seccion(props.cusec);
    popup
      .getElement?.()
      ?.style.setProperty("--filete-popup", s ? s.colorMapa : meta.grisSinDatos);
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
