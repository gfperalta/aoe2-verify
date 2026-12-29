// =============================
// Lógica de la sección: Partidas (página principal)
// =============================

let casterInput = null;
let casterResults = null;
let casterContainer = null;
let selectedCasterProfileId = null;

let currentMatches = [];
let currentPage = 0;
let monitorInterval = null;
let monitorActive = false;
let monitorDelay = 5;

// 🔹 Ficha de la última petición de partidas lanzada (ver obtenerPartidasCaster).
// Sirve para descartar una respuesta que llega tarde y "atrasada": si el
// usuario busca un jugador y luego, antes de que responda, busca otro, la
// respuesta del primero no debe pisar lo que ya se está mostrando del segundo.
let obtenerPartidasRequestId = 0;

// 🔹 Recuerda la última búsqueda (jugador) para poder restaurarla al volver
// desde el dashboard con el botón "Volver". No se limpia al destruir la sección.
let lastCasterSearch = null;

// =============================
// Inicializar la sección
// =============================
function initCasterBuscarSection() {
  const section = document.getElementById("casterBuscar");
  if (!section) return;

  section.innerHTML = `
    <div class="caster-layout">
      <aside class="caster-side">
        <div class="field caster-search">
          ${icono("search", 20)}
          <input type="text" id="casterInput" class="input" placeholder="Buscar un jugador…" aria-label="Buscar un jugador" autocomplete="off" />
        </div>
        <div id="casterResults" class="card caster-results"></div>
        <section id="listaEnVivo" class="card lista-vivo"></section>
        <section class="card lista-resto"><div id="listaResto"></div></section>
      </aside>

      <section class="card caster-main sin-partida">
        <div id="casterMatchesContainer" class="caster-matches-container" style="display:none;"></div>
        <div class="caster-empty">Busca o elige un jugador para ver aquí su partida.</div>
        <div class="match-foot">
          <div id="casterPaginacion"></div>
          <div class="auto-monitor">
            <label>
              <input type="checkbox" id="autoMonitorCheck" disabled />
              <span>Buscar <span class="largo">nuevas partidas </span>cada</span>
            </label>
            <select id="autoMonitorSelect" aria-label="Intervalo de búsqueda" disabled>
              <option value="5" selected>5 s</option>
              <option value="10">10 s</option>
              <option value="20">20 s</option>
              <option value="30">30 s</option>
              <option value="60">60 s</option>
            </select>
            <div id="autoMonitorIndicator" class="auto-monitor-indicator" style="display:none;">
              <div class="spinner-circle"></div>
              <span class="countdown">0</span>
            </div>
          </div>
          <div id="casterAccion"></div>
        </div>
      </section>
    </div>
  `;

  casterInput = document.querySelector("#casterInput");
  casterResults = document.querySelector("#casterResults");
  casterContainer = document.querySelector("#casterMatchesContainer");
  monitorDelay = 5;

  casterInput.addEventListener("input", handleCasterInput);
  casterInput.addEventListener("focus", () => casterInput.select());
  document.getElementById("autoMonitorCheck").addEventListener("change", toggleAutoMonitor);
  document.getElementById("autoMonitorSelect").addEventListener("change", updateMonitorDelay);

  pintarListas();
}

// =============================
// Búsquedas recientes (se guardan en el navegador)
// =============================
const RECENT_SEARCHES_KEY = "aoe2verify_casterRecentSearches";
const MAX_RECENT_SEARCHES = 20;

function obtenerBusquedasRecientes() {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
    const lista = raw ? JSON.parse(raw) : [];
    return Array.isArray(lista) ? lista : [];
  } catch {
    return [];
  }
}

function guardarBusquedaReciente(profileId, playerName) {
  if (!profileId || !playerName) return;
  try {
    let recientes = obtenerBusquedasRecientes();
    // Quitar si ya estaba (para subirlo al tope, sin duplicarlo)
    recientes = recientes.filter((r) => r.profileId !== profileId);
    recientes.unshift({ profileId, name: playerName });
    recientes = recientes.slice(0, MAX_RECENT_SEARCHES);
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(recientes));
  } catch (e) {
    console.error("No se pudo guardar la búsqueda reciente:", e);
  }
}

// Quita una búsqueda del historial (para las que se hicieron solo por curiosidad)
function eliminarBusquedaReciente(profileId) {
  try {
    const recientes = obtenerBusquedasRecientes().filter((r) => r.profileId !== profileId);
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(recientes));
  } catch (e) {
    console.error("No se pudo eliminar la búsqueda reciente:", e);
  }
}

// =============================
// Listas: "En vivo" y "El resto" (recientes y tu clan)
// =============================
// Cada jugador sale una sola vez y con un solo icono: el escudo si es de tu clan
// (manda sobre lo demás) y el reloj si es una búsqueda reciente.
function marcaJugador(profileId) {
  if (esDeMiClan(profileId)) {
    return `<span class="marca clan" title="Jugador de tu clan" role="img" aria-label="Jugador de tu clan">${icono("shield", 16)}</span>`;
  }
  const reciente = obtenerBusquedasRecientes().some((r) => String(r.profileId) === String(profileId));
  return reciente
    ? `<span class="marca reciente" title="Búsqueda reciente" role="img" aria-label="Búsqueda reciente">${icono("clock", 15)}</span>`
    : `<span class="marca reciente" title="Tu jugador" role="img" aria-label="Tu jugador">${icono("user", 15)}</span>`;
}

function filaJugador(j, { conQuitar = false, alHistorial = false } = {}) {
  const fila = document.createElement("div");
  fila.className = "fila-jugador";
  fila.dataset.profileId = j.profileId;
  fila.title = `ID ${j.profileId}`;
  if (String(j.profileId) === String(selectedCasterProfileId)) fila.classList.add("sel");
  fila.innerHTML = `
    ${marcaJugador(j.profileId)}
    <button type="button" class="nick">${escapeHtml(j.name)}</button>
    ${conQuitar ? `<button type="button" class="recent-delete-btn" title="Quitar del historial" aria-label="Quitar ${escapeHtml(j.name)} del historial">×</button>` : ""}
  `;
  fila.addEventListener("click", () => {
    registrarBusqueda(j.profileId, j.name);
    seleccionarJugadorCaster(j.profileId, j.name, { historial: alHistorial });
  });
  // El botón "×" elimina la entrada sin seleccionar al jugador
  fila.querySelector(".recent-delete-btn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    eliminarBusquedaReciente(j.profileId);
    pintarListas();
    conectarEnVivo();
  });
  return fila;
}

// Recientes y Tu clan se abren y se cierran por separado; se recuerda en el navegador
const LISTAS_ABIERTAS_KEY = "aoe2verify_listasAbiertas";
let listasAbiertas = null; // se lee al dibujar (leerJSON vive en scriptJugador.js)

function bloqueLista(titulo, icon, clase, jugadores, opciones) {
  listasAbiertas ||= { reciente: true, clan: false, ...leerJSON(localStorage, LISTAS_ABIERTAS_KEY) };
  const bloque = document.createElement("div");
  bloque.className = "bloque";
  bloque.innerHTML = `
    <button type="button" class="bloque-titulo acordeon" aria-controls="lista-${clase}">
      <span class="marca ${clase}">${icono(icon, 14)}</span><span class="label">${titulo}</span><b class="num">${jugadores.length}</b>${icono("chevR", 14, 'class="flecha" aria-hidden="true"')}
    </button>
    <div class="rejilla" id="lista-${clase}"></div>`;
  const boton = bloque.querySelector(".acordeon");
  const rejilla = bloque.querySelector(".rejilla");
  jugadores.forEach((j) => rejilla.appendChild(filaJugador(j, opciones)));

  const aplicar = () => {
    boton.setAttribute("aria-expanded", String(listasAbiertas[clase]));
    rejilla.hidden = !listasAbiertas[clase];
  };
  boton.addEventListener("click", () => {
    listasAbiertas[clase] = !listasAbiertas[clase];
    guardarJSON(localStorage, LISTAS_ABIERTAS_KEY, listasAbiertas);
    aplicar();
  });
  aplicar();
  return bloque;
}

function pintarListas() {
  const vivoCaja = document.getElementById("listaEnVivo");
  const restoCaja = document.getElementById("listaResto");
  if (!vivoCaja || !restoCaja) return;

  const yo = obtenerMiJugador();
  const recientes = obtenerBusquedasRecientes();
  const conocidos = new Map();
  for (const j of [...miembrosClan, ...recientes, ...(yo ? [yo] : [])]) conocidos.set(String(j.profileId), j);

  // En vivo: primero tú; después, las partidas que empezaron más recientemente
  const miId = String(yo?.profileId ?? "");
  const vivos = [...enVivo.entries()]
    .filter(([id]) => conocidos.has(id))
    .sort(([a, x], [b, y]) => (b === miId) - (a === miId) || y.started - x.started || conocidos.get(a).name.localeCompare(conocidos.get(b).name))
    .map(([id]) => conocidos.get(id));

  vivoCaja.innerHTML = `<div class="bloque-titulo vivo"><span class="punto" aria-hidden="true"></span><span class="label">En vivo</span><b class="num">${vivos.length || ""}</b></div>`;
  if (vivos.length) {
    const lista = document.createElement("div");
    lista.className = "vivo-lista";
    vivos.forEach((j) => lista.appendChild(filaJugador(j)));
    vivoCaja.appendChild(lista);
  } else {
    vivoCaja.insertAdjacentHTML("beforeend", `<p class="vacio">${enVivoListo ? "Nadie está jugando ahora." : "Buscando partidas…"}</p>`);
  }

  // El resto: recientes (la más reciente primero) y tu clan (por nick), sin repetir
  const enJuego = new Set(vivos.map((j) => String(j.profileId)));
  const resto = recientes.filter((r) => !enJuego.has(String(r.profileId)));
  const idsRecientes = new Set(recientes.map((r) => String(r.profileId)));
  const clan = miembrosClan
    .filter((m) => !enJuego.has(String(m.profileId)) && !idsRecientes.has(String(m.profileId)))
    .sort((a, b) => a.name.localeCompare(b.name, "es", { sensitivity: "base" }));

  const desplazado = restoCaja.scrollTop;
  const enfocado = document.activeElement?.closest("#listaResto .acordeon")?.getAttribute("aria-controls");
  restoCaja.innerHTML = "";
  if (resto.length) restoCaja.appendChild(bloqueLista("Recientes", "clock", "reciente", resto, { conQuitar: true, alHistorial: true }));
  if (clan.length) restoCaja.appendChild(bloqueLista("Tu clan · A–Z", "shield", "clan", clan));
  if (!resto.length && !clan.length) {
    restoCaja.innerHTML = `<p class="vacio">${yo ? "Aquí aparecerán tus búsquedas y tu clan." : "Aquí aparecerán tus búsquedas recientes."}</p>`;
  }
  if (enfocado) restoCaja.querySelector(`[aria-controls="${enfocado}"]`)?.focus({ preventScroll: true });
  restoCaja.scrollTop = desplazado;
}

// Lo llama scriptJugador.js cuando cambia quién está jugando o la lista del clan
function alCambiarEnVivo() {
  pintarListas();
  mostrarPartidaInicial();
  abrirMiPartidaEnVivo();
}

// Al entrar: tu partida si estás jugando; si no, la de quien empezó más
// recientemente; si nadie está jugando, tu última partida. Solo una vez, y nunca
// si ya elegiste a alguien.
let partidaInicialMostrada = false;

function mostrarPartidaInicial() {
  if (partidaInicialMostrada || lastCasterSearch || !enVivoListo || !casterContainer) return;
  if (document.querySelector(".quien-overlay")) return;

  const yo = obtenerMiJugador();
  let elegido = yo && enVivo.has(String(yo.profileId)) ? yo : null;
  if (!elegido) {
    const conocidos = [...miembrosClan, ...obtenerBusquedasRecientes()];
    const reciente = [...enVivo.entries()].sort(([, x], [, y]) => y.started - x.started);
    for (const [id] of reciente) {
      elegido = conocidos.find((j) => String(j.profileId) === id);
      if (elegido) break;
    }
  }
  elegido = elegido || yo;
  if (!elegido) return;

  partidaInicialMostrada = true;
  seleccionarJugadorCaster(elegido.profileId, elegido.name, { historial: false, escribirNombre: false });
}

// Al elegir (o cambiar) "quién eres" se vuelve a mostrar la partida que toca
function alCambiarMiJugador() {
  partidaInicialMostrada = false;
  lastCasterSearch = null;
}

// =============================
// Si tú estás jugando, se abre el dashboard de tu partida
// =============================
// Una vez por partida: si vuelves a Partidas no se abre de nuevo. No interrumpe
// las herramientas (Smurf, Extraer datos): se abre al volver a Partidas.
const misPartidasAtendidas = new Set(); // matchId ya abiertos (o que no se pueden abrir)
const MAX_INTENTOS_MI_PARTIDA = 12;     // la API puede tardar en publicar la partida
let buscandoMiPartida = false;
let reintentoMiPartida = null;
let intentosMiPartida = { id: null, n: 0 };

function puedeAbrirMiPartida() {
  if (document.querySelector(".quien-overlay")) return false;
  const seccion = document.querySelector(".content-section.active")?.id;
  return seccion === "casterBuscar" || seccion === "caster";
}

function reintentarMiPartida(id) {
  if (intentosMiPartida.id !== id) intentosMiPartida = { id, n: 0 };
  if (++intentosMiPartida.n >= MAX_INTENTOS_MI_PARTIDA) {
    misPartidasAtendidas.add(id); // se deja de insistir
    return;
  }
  reintentoMiPartida = setTimeout(() => {
    reintentoMiPartida = null;
    abrirMiPartidaEnVivo();
  }, 5000);
}

async function abrirMiPartidaEnVivo() {
  const yo = obtenerMiJugador();
  const enCurso = yo && enVivo.get(String(yo.profileId));
  if (!enCurso || misPartidasAtendidas.has(String(enCurso.matchId))) return;
  if (buscandoMiPartida || reintentoMiPartida || cargandoDashboard || !puedeAbrirMiPartida()) return;

  const id = String(enCurso.matchId);
  // Si ya se está viendo esa partida no hay nada que hacer
  if (document.getElementById("caster").classList.contains("active") && String(window.dashboardData?.matchId) === id) {
    misPartidasAtendidas.add(id);
    return;
  }

  buscandoMiPartida = true;
  let match = null;
  try {
    const datos = await fetchJsonApi(
      `https://data.aoe2companion.com/api/matches?direction=forward&profile_ids=${yo.profileId}&page=1&language=es&_=${Date.now()}`,
      2
    );
    match = (datos.matches || []).find((m) => String(m.matchId) === id && !m.finished) || null;
  } catch (err) {
    console.error("No se pudo cargar tu partida en vivo:", err);
  } finally {
    buscandoMiPartida = false;
  }

  if (!match) return reintentarMiPartida(id);
  if (!puedeAbrirMiPartida()) return; // mientras tanto se pasó a otra herramienta
  // El dashboard solo admite partidas de dos equipos; las demás quedan en Partidas
  if ((match.teams || []).length !== 2) {
    misPartidasAtendidas.add(id);
    return;
  }

  misPartidasAtendidas.add(id);
  // Tu partida pasa a ser "lo que se está viendo": los rivales se calculan
  // respecto a ti y "Volver a Partidas" regresa a tu partida
  lastCasterSearch = { profileId: yo.profileId, playerName: yo.name };
  partidaInicialMostrada = true;
  clearInterval(toastTimer);
  document.getElementById("toastOverlay")?.remove();

  if (!(await abrirDashboard(match, { silencioso: true }))) {
    misPartidasAtendidas.delete(id);
    reintentarMiPartida(id);
  }
}

// =============================
// Buscar jugador (con debounce)
// =============================
let casterDebounceTimer = null;
function handleCasterInput(e) {
  const query = e.target.value.trim();
  clearTimeout(casterDebounceTimer);
  casterDebounceTimer = setTimeout(() => buscarJugadoresCaster(query), 400);
}

function mostrarResultados(html) {
  casterResults.innerHTML = html;
  casterResults.closest(".caster-side").classList.toggle("buscando", !!html);
}

async function buscarJugadoresCaster(query) {
  if (!query) {
    mostrarResultados(""); // campo vacío: volver a las listas
    return;
  }
  if (query.length < 3) {
    mostrarResultados(`<div class="hint">Escribe 3 o más caracteres para buscar.</div>`);
    return;
  }
  mostrarResultados(`<div class="hint">Buscando... <span class="loader-circle"></span></div>`);

  try {
    const url = `https://data.aoe2companion.com/api/profiles?search=${encodeURIComponent(query)}`;
    const res = await fetch(url);
    const data = await res.json();
    if (!casterInput || casterInput.value.trim() !== query) return; // ya se escribió otra cosa
    renderCasterSearchResults(data.profiles || []);
  } catch (e) {
    if (casterResults) mostrarResultados(`<div class="hint error">Error: ${escapeHtml(e.message)}</div>`);
  }
}

// =============================
// Render resultados búsqueda
// =============================
function renderCasterSearchResults(profiles) {
  if (!Array.isArray(profiles) || profiles.length === 0) {
    mostrarResultados(`<div class="hint">Jugador no encontrado.</div>`);
    return;
  }

  const frag = document.createDocumentFragment();

  profiles.forEach((p) => {
    const row = document.createElement("div");
    row.className = "search-row";
    row.innerHTML = `
      <div class="sr-left">
        <div class="sr-name">${escapeHtml(p.name)}</div>
        <div class="sr-meta">País: ${escapeHtml(p.country || "-")} • Clan: ${escapeHtml(p.clan || "-")}</div>
      </div>
      <div class="sr-right">ID ${p.profileId}</div>
    `;
    row.addEventListener("click", () => {
      registrarBusqueda(p.profileId, p.name);
      seleccionarJugadorCaster(p.profileId, p.name);
    });
    frag.appendChild(row);
  });

  mostrarResultados(" ");
  casterResults.innerHTML = "";
  casterResults.appendChild(frag);
}

// =============================
// Registro de búsquedas (para el panel oculto del administrador)
// =============================
// Se avisa a una función de Netlify qué jugador se eligió. Es "dispara y
// olvida": si falla (sin internet, o probando en local) no afecta a la búsqueda.
// El servidor guarda además el país de origen; no se envía ni se guarda la IP.
function registrarBusqueda(profileId, nombre) {
  try {
    fetch("/api/registrar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profileId: String(profileId), nombre, herramienta: "caster" }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* sin registro */
  }
}

// =============================
// Seleccionar jugador
// =============================
function seleccionarJugadorCaster(profileId, playerName, { historial = true, escribirNombre = true } = {}) {
  stopAutoMonitorVisual(); // 🟢 Detiene el monitoreo visual y timers previos

  // 🔹 Guardamos esta búsqueda como "la última", para poder restaurarla
  // si el usuario vuelve desde el dashboard.
  lastCasterSearch = { profileId, playerName };
  partidaInicialMostrada = true;

  // 🔹 También la guardamos en el historial de búsquedas recientes
  if (historial) guardarBusquedaReciente(profileId, playerName);

  selectedCasterProfileId = profileId;
  casterInput.value = escribirNombre ? playerName : "";
  mostrarResultados("");
  pintarListas(); // el jugador elegido queda resaltado
  conectarEnVivo(); // si es nuevo en la lista, también se vigila

  const autoMonitorCheck = document.getElementById("autoMonitorCheck");
  const autoMonitorSelect = document.getElementById("autoMonitorSelect");

  // Mostrar la partida y su pie (paginación, monitoreo y dashboard)
  casterContainer.style.display = "flex";
  casterContainer.closest(".caster-main").classList.remove("sin-partida");

  autoMonitorCheck.disabled = false;
  autoMonitorCheck.checked = true; // ✅ marcarlo automáticamente
  autoMonitorSelect.disabled = false;

// 🔹 Dispara manualmente el evento "change" para activar toda la lógica
// 🔹 Dar un breve retardo para asegurar inicialización completa
setTimeout(() => {
  autoMonitorCheck.dispatchEvent(new Event("change"));
}, 200);

  // Llamamos a obtenerPartidasCaster: esta función ya se encarga de mostrar "Buscando..."
  obtenerPartidasCaster(profileId);
}



// =============================
// Obtener partidas del jugador
// =============================
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Resumen corto de una lista de partidas, para saber si cambió algo visible
function firmaPartidas(lista) {
  return (lista || []).map((m) => `${m.matchId}:${m.finished ? 1 : 0}`).join("|");
}

// GET con límite de espera y reintentos ante 429 / errores 5xx / fallos de red
// (respeta Retry-After). Devuelve el JSON o lanza el error si se agotan.
async function fetchJsonApi(url, intentos = 4) {
  for (let i = 1; ; i++) {
    const ctrl = new AbortController();
    const limite = setTimeout(() => ctrl.abort(), 10000);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if ((res.status === 429 || res.status >= 500) && i < intentos) {
        const ra = Number(res.headers.get("Retry-After"));
        await sleep(ra > 0 ? Math.min(ra, 5) * 1000 : i * 1000);
        continue;
      }
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status}`);
        err.sinReintento = true; // p. ej. 404: reintentar no sirve
        throw err;
      }
      return await res.json();
    } catch (e) {
      if (e.sinReintento || i >= intentos) throw e;
      await sleep(i * 1000);
    } finally {
      clearTimeout(limite);
    }
  }
}

async function obtenerPartidasCaster(profileId) {
  if (!profileId) return;

  // Limpiamos timers (si hubiera) para evitar fetchs duplicados en background,
  // pero no tocamos la UI ni ocultamos el contenedor.
  stopAutoMonitorTimers();

  // 🔹 Marcamos esta petición como "la vigente". Si el usuario busca otro
  // jugador antes de que esta responda, ese segundo llamado le asigna un
  // número más alto a obtenerPartidasRequestId — y cuando esta respuesta
  // (la vieja) llegue, la descartamos en vez de pisar lo que ya se ve en
  // pantalla.
  const miRequestId = ++obtenerPartidasRequestId;

  limpiarPiePartida();
  casterContainer.innerHTML = `<div class="hint">Buscando partidas... <span class="loader-circle"></span></div>`;
  casterContainer.style.display = "flex"; // aseguramos que el contenedor esté visible

  // 🔹 La API pública de AoE2 Companion tiene un límite de peticiones bajo
  // (la vimos rechazar con 429 varias veces solo en esta sesión). Antes,
  // un solo 429 dejaba al jugador sin partidas y sin botón "Ver dashboard",
  // sin ninguna forma de recuperarse sola — eso es lo que seguías viendo.
  // Ahora, si la API responde 429 (u otro error de servidor 5xx), esperamos
  // un poco y reintentamos, hasta 4 veces, respetando el header
  // "Retry-After" cuando la API lo manda.
  const MAX_INTENTOS = 4;

  for (let intento = 1; intento <= MAX_INTENTOS; intento++) {
    try {
      // 🔹 "_" es un parámetro anti-caché: el endpoint se sirve detrás de
      // Cloudflare con s-maxage=3600, así que sin esto se puede recibir una
      // respuesta cacheada de hasta 1 hora en vez de las partidas más recientes.
      const url = `https://data.aoe2companion.com/api/matches?direction=forward&profile_ids=${profileId}&search=&leaderboard_ids=&page=1&language=es&_=${Date.now()}`;
      const res = await fetch(url, { cache: "no-store" });

      if (miRequestId !== obtenerPartidasRequestId) return; // ya hay una búsqueda más nueva en curso

      const esErrorTemporal = res.status === 429 || res.status >= 500;
      if (esErrorTemporal && intento < MAX_INTENTOS) {
        const retryAfter = Number(res.headers.get("Retry-After"));
        const espera = (!isNaN(retryAfter) && retryAfter > 0) ? retryAfter * 1000 : intento * 1500;
        casterContainer.innerHTML = `<div class="hint">La API está ocupada, reintentando (${intento}/${MAX_INTENTOS - 1})... <span class="loader-circle"></span></div>`;
        await sleep(espera);
        if (miRequestId !== obtenerPartidasRequestId) return;
        continue; // siguiente intento
      }

      if (!res.ok) {
        // Se agotaron los reintentos, o es un error que no tiene sentido
        // reintentar (4xx distinto de 429): no lo confundimos con "el
        // jugador no tiene partidas".
        casterContainer.innerHTML = `<div class="hint error">La API de AoE2 Companion no respondió (código ${res.status}). Intenta de nuevo en unos segundos.</div>`;
        return;
      }

      const data = await res.json();
      if (miRequestId !== obtenerPartidasRequestId) return; // descartar si ya quedó vieja

      const nuevas = data.matches || [];

      // 🔹 Al volver del dashboard, el monitoreo (que arranca a los 200 ms)
      // puede ganarle a esta petición y dibujar ya la tarjeta. Si lo que llegó
      // es lo mismo, no se vuelve a dibujar: reemplazar el botón "Ver
      // dashboard" justo cuando el usuario lo pulsa hacía que el clic se
      // perdiera y el botón pareciera inactivo.
      if (
        casterContainer.querySelector(".match-head") &&
        firmaPartidas(nuevas) === firmaPartidas(currentMatches)
      ) {
        return;
      }

      currentMatches = nuevas;
      currentPage = 0;
      renderCasterMatch();
      return; // éxito
    } catch (e) {
      if (miRequestId !== obtenerPartidasRequestId) return;
      if (intento >= MAX_INTENTOS) {
        casterContainer.innerHTML = `<div class="hint error">Error al obtener partidas.</div>`;
        return;
      }
      await sleep(intento * 1500);
    }
  }
}


// =============================
// Carga de los datos de una partida
// =============================
// Se hace en dos fases para que el dashboard abra rápido:
//  1) Jugadores (perfil, ELO, estadísticas): una petición por jugador, todas a
//     la vez (alrededor de 1 segundo).
//  2) Cuentas smurf: se buscan en segundo plano y el dashboard las va mostrando
//     a medida que llegan (ver alActualizarSmurfs en scriptCaster.js).
// Cada perfil se pide una sola vez: lo que trae la fase 1 se reutiliza en la 2,
// y las cuentas vinculadas se piden en paralelo, por niveles. Antes se pedía dos
// veces a cada jugador y las vinculadas una tras otra, lo que además hacía
// saltar el límite de peticiones de la API y obligaba a esperar reintentos.
const API_AOE = "https://data.aoe2companion.com/api";
const urlJugador = (id) =>
  `${API_AOE}/profiles/${encodeURIComponent(id)}?language=es&extend=stats%2Cprofiles.avatar_medium_url%2Cprofiles.avatar_full_url&page=1`;
const urlCuenta = (id) =>
  `${API_AOE}/profiles/${encodeURIComponent(id)}?language=es&extend=stats&page=1`;

// Limita cuántas peticiones van a la vez (la API corta si se piden demasiadas juntas)
function crearLimitador(maximo) {
  let activas = 0;
  const cola = [];
  const siguiente = () => {
    if (activas >= maximo || !cola.length) return;
    activas++;
    const { tarea, resolver, rechazar } = cola.shift();
    tarea().then(resolver, rechazar).finally(() => {
      activas--;
      siguiente();
    });
  };
  return (tarea) =>
    new Promise((resolver, rechazar) => {
      cola.push({ tarea, resolver, rechazar });
      siguiente();
    });
}

function idsJugadoresDePartida(match) {
  return (match?.teams || [])
    .flatMap((team) => team?.players || [])
    .map((player) => player?.profileId)
    .filter(Boolean);
}

// Avisa al dashboard (si está abierto) que llegaron más datos de smurfs
function avisarSmurfs(match) {
  try {
    if (typeof alActualizarSmurfs === "function") alActualizarSmurfs(match);
  } catch (err) {
    console.error("Error actualizando las cuentas smurf:", err);
  }
}

// Fase 1: los jugadores de la partida. Devuelve los perfiles ya cargados.
async function cargarJugadoresPartida(match) {
  if (!match?.teams || !Array.isArray(match.teams)) {
    throw new Error("La partida no tiene equipos o jugadores válidos.");
  }

  const ids = idsJugadoresDePartida(match);
  const perfiles = new Map();
  const respuestas = await Promise.all(
    ids.map(async (id) => {
      try {
        const datos = await fetchJsonApi(urlJugador(id));
        perfiles.set(String(id), datos);
        return datos;
      } catch (err) {
        console.error("Error obteniendo jugador real:", id, err);
        return null;
      }
    })
  );

  const jugadoresReales = respuestas.filter(Boolean);
  if (jugadoresReales.length < ids.length) {
    // Mejor avisar que abrir un dashboard con jugadores faltantes
    throw new Error("No se pudieron cargar todos los jugadores de la partida.");
  }

  match.jugadoresReales = jugadoresReales;
  match.Smurf = [];
  match.smurfPendiente = true; // el dashboard muestra "Buscando…" hasta que llegan
  return perfiles;
}

function filaCuenta(datos, pid, padre, n) {
  const lb1v1 = datos.leaderboards?.find((l) => l.leaderboardId === "rm_1v1") || {};
  const lbTG = datos.leaderboards?.find((l) => l.leaderboardId === "rm_team") || {};
  return {
    n,
    padre: padre || datos.name || "Principal",
    nombre: datos.name || "Desconocido",
    pais: datos.countryName || "",
    id: pid,
    elo1v1: lb1v1.rating ?? 0,
    max1v1: lb1v1.maxRating ?? 0,
    juegos1v1: lb1v1.games ?? 0,
    eloTG: lbTG.rating ?? 0,
    maxTG: lbTG.maxRating ?? 0,
    juegosTG: lbTG.games ?? 0,
  };
}

// Fase 2: cuentas smurf de todos los jugadores, en segundo plano.
// match.Smurf se va llenando (un jugador a la vez) y match.smurfPendiente pasa a
// false al terminar. Si ya hay una búsqueda en marcha para esta partida, la reutiliza.
const smurfsEnCurso = new Map(); // matchId -> promesa

function cargarSmurfsPartida(match, perfiles = new Map()) {
  if (smurfsEnCurso.has(match.matchId)) return smurfsEnCurso.get(match.matchId);
  if (!Array.isArray(match.Smurf)) match.Smurf = [];

  const promesa = (async () => {
    const limitar = crearLimitador(6);

    const obtener = async (pid) => {
      if (perfiles.has(pid)) return perfiles.get(pid);
      try {
        const datos = await limitar(() => fetchJsonApi(urlCuenta(pid)));
        perfiles.set(pid, datos);
        return datos;
      } catch {
        return null;
      }
    };

    const vinculadas = (datos) =>
      (datos?.linkedProfiles || datos?.params?.linkedProfiles || [])
        .map((l) => String(l?.profileId ?? l?.id ?? "").trim())
        .filter(Boolean);

    // La cuenta del jugador y todas las vinculadas, nivel por nivel (cada nivel en paralelo)
    async function familia(raiz) {
      const matriz = [];
      const visitados = new Set([String(raiz)]);
      let nivel = [{ pid: String(raiz), padre: null }];
      while (nivel.length) {
        const datos = await Promise.all(nivel.map(({ pid }) => obtener(pid)));
        const siguiente = [];
        datos.forEach((d, i) => {
          if (!d) return;
          matriz.push(filaCuenta(d, nivel[i].pid, nivel[i].padre, matriz.length + 1));
          for (const hijo of vinculadas(d)) {
            if (!visitados.has(hijo)) {
              visitados.add(hijo);
              siguiente.push({ pid: hijo, padre: d.name });
            }
          }
        });
        nivel = siguiente;
      }
      return matriz;
    }

    const hechos = new Set(match.Smurf.map((s) => String(s.jugadorId)));
    const pendientes = idsJugadoresDePartida(match).filter((id) => !hechos.has(String(id)));

    await Promise.all(
      pendientes.map(async (id) => {
        let cuentas = [];
        try {
          cuentas = await familia(id);
        } catch (err) {
          console.error("Error buscando cuentas smurf de", id, err);
        }
        match.Smurf.push({ jugadorId: id, cuentas });
        avisarSmurfs(match); // este jugador ya se puede mostrar
      })
    );
  })()
    .catch((err) => console.error("Error buscando cuentas smurf:", err))
    .finally(() => {
      match.smurfPendiente = false;
      smurfsEnCurso.delete(match.matchId);
      try {
        if (window.dashboardData === match) sessionStorage.setItem("dashboardData", JSON.stringify(match));
      } catch {
        /* sin sessionStorage */
      }
      avisarSmurfs(match); // terminó: el dashboard copia el texto de los rivales
    });

  smurfsEnCurso.set(match.matchId, promesa);
  return promesa;
}

// =============================
// Abrir el dashboard de una partida
// =============================
// La carga puede empezar antes (precarga) mientras el aviso de "partida nueva"
// cuenta hacia atrás; así, al abrir ya está lista o casi.
const PRECARGA_VIGENCIA_MS = 60000; // pasado este tiempo se vuelve a cargar
let cargaPartida = null;            // { matchId, desde, fase1 }
let cargandoDashboard = false;      // evita lanzar la carga dos veces con doble clic

// Empieza (o reutiliza) la carga de una partida. fase1 se resuelve con los
// jugadores cargados; las cuentas smurf siguen buscándose en segundo plano.
function iniciarCargaPartida(match) {
  const c = cargaPartida;
  if (c && c.matchId === match.matchId && Date.now() - c.desde < PRECARGA_VIGENCIA_MS) return c;

  const nueva = { matchId: match.matchId, desde: Date.now() };
  nueva.fase1 = (async () => {
    const perfiles = await cargarJugadoresPartida(match);
    cargarSmurfsPartida(match, perfiles); // en segundo plano: no se espera
    return match;
  })();
  // Si falla, se descarta para que el siguiente intento cargue de nuevo
  nueva.fase1.catch(() => {
    if (cargaPartida === nueva) cargaPartida = null;
  });
  cargaPartida = nueva;
  return nueva;
}

function precargarDashboard(match) {
  if ((match?.teams || []).length > 2) return; // esas partidas no abren dashboard
  iniciarCargaPartida(match).fase1.catch(() => {}); // el error se muestra al abrirlo
}

async function abrirDashboard(match, { silencioso = false } = {}) {
  if (cargandoDashboard) return false;

  const equipos = match?.teams || [];
  if (equipos.length > 2) {
    alert(
      "⚠️ El sistema actualmente está diseñado para partidas de dos equipos.\n\n" +
      "La partida que está intentando abrir tiene más de dos equipos,\n" +
      "por lo tanto, el Dashboard no se abrirá."
    );
    return false;
  }

  cargandoDashboard = true;
  const loader = document.getElementById("loader-screen");
  loader.classList.add("active"); // ventana de carga con spinner

  try {
    // Solo se espera a los jugadores: las cuentas smurf llegan después
    const matchCompleto = await iniciarCargaPartida(match).fase1;

    // 🔹 Guardamos el match (con jugadoresReales) en memoria global
    window.dashboardData = matchCompleto;

    // 🔹 También lo guardamos en sessionStorage por si recargas la página
    sessionStorage.setItem("dashboardData", JSON.stringify(matchCompleto));

    loader.classList.remove("active");

    // 🔹 Disparamos el cambio de sección hacia "caster"
    document.dispatchEvent(new CustomEvent("sectionChange", { detail: "caster" }));
    return true;
  } catch (err) {
    console.error("Error general al obtener datos de jugadores reales y smurfs:", err);
    if (!silencioso) alert("❌ Error al obtener los datos. Inténtalo de nuevo.");
    return false;
  } finally {
    // Pase lo que pase, la pantalla de carga no puede quedar pegada
    loader.classList.remove("active");
    cargandoDashboard = false;
  }
}

// =============================
// Render una partida con paginación
// =============================
function limpiarPiePartida() {
  const paginacion = document.getElementById("casterPaginacion");
  const accion = document.getElementById("casterAccion");
  if (paginacion) paginacion.innerHTML = "";
  if (accion) accion.innerHTML = "";
}

function renderCasterMatch() {
  if (!casterContainer) return;
  casterContainer.innerHTML = "";
  limpiarPiePartida();
  if (!Array.isArray(currentMatches) || currentMatches.length === 0) {
    casterContainer.innerHTML = `<div class="hint">No se encontraron partidas recientes.</div>`;
    return;
  }

  const match = currentMatches[currentPage];
  if (!match) return;

  const teams = match.teams || [];
  let team1 = teams[1]?.players || [];
  let team2 = teams[0]?.players || [];

  // 🔹 Determinar equipo ganador
  let winnerTeam = null;
  if (team1[0]?.won === true) {
    winnerTeam = "team1";
  } else if (team2[0]?.won === true) {
    winnerTeam = "team2";
  }

  // 🔹 Ordenar equipos por color numérico
  team1 = team1.sort((a, b) => (a.color ?? 0) - (b.color ?? 0));
  team2 = team2.sort((a, b) => (a.color ?? 0) - (b.color ?? 0));

  const partidaEnVivo = !match.finished && currentPage === 0;
  const verEnElJuego = !match.finished && !match.abandoned && match.matchId ? botonVerEnElJuego(match.matchId) : "";
  const modo = [match.leaderboardName, match.gameModeName].filter(Boolean).join(" · ");

  casterContainer.innerHTML = `
    <div class="match-head">
      <div class="map-thumb">${match.mapImageUrl ? `<img src="${match.mapImageUrl}" alt="${escapeHtml(match.mapName || "")}" />` : icono("map", 34)}</div>
      <div class="match-info">
        <div class="match-title">
          <h2>${escapeHtml(match.mapName || "-")}</h2>
          ${partidaEnVivo ? `<span class="live">${icono("wave", 15, 'class="w"')}EN VIVO</span>` : ""}
        </div>
        <span class="match-sub">${escapeHtml(modo)}</span>
        <span class="match-date">Inicio: ${formatearFechaLocal(match.started)}</span>
      </div>
      ${verEnElJuego}
    </div>
    <div class="match-teams"></div>
  `;

  const equipos = casterContainer.querySelector(".match-teams");
  equipos.appendChild(createTeamBox("Equipo 1", team1, winnerTeam === "team1"));
  equipos.insertAdjacentHTML("beforeend", `<span class="vs">VS</span>`);
  equipos.appendChild(createTeamBox("Equipo 2", team2, winnerTeam === "team2"));

  // Paginación + botón del dashboard, en el pie de la tarjeta
  const paginacion = document.getElementById("casterPaginacion");
  paginacion.innerHTML = `
    <div class="pagination">
      <button class="btn btn-ghost compact" id="prevPage" aria-label="Partida anterior" ${currentPage === 0 ? "disabled" : ""}>${icono("chevL", 18)}</button>
      <span>Partida <b>${currentPage + 1}</b> de <b>${currentMatches.length}</b></span>
      <button class="btn btn-ghost compact" id="nextPage" aria-label="Partida siguiente" ${currentPage === currentMatches.length - 1 ? "disabled" : ""}>${icono("chevR", 18)}</button>
    </div>
  `;

  const dashboardButton = document.createElement("button");
  dashboardButton.id = "btnDashboard";
  dashboardButton.type = "button";
  dashboardButton.className = "btn btn-primary btn-dashboard";
  dashboardButton.innerHTML = `Ver dashboard ${icono("arrow", 18)}`;
  dashboardButton.addEventListener("click", () => abrirDashboard(match));
  document.getElementById("casterAccion").appendChild(dashboardButton);

  document.getElementById("prevPage")?.addEventListener("click", () => {
    if (currentPage > 0) {
      currentPage--;
      renderCasterMatch();
    }
  });
  document.getElementById("nextPage")?.addEventListener("click", () => {
    if (currentPage < currentMatches.length - 1) {
      currentPage++;
      renderCasterMatch();
    }
  });
}

// =============================
// Crear columna de equipo
// =============================
function createTeamBox(title, players, isWinner = false) {
  const box = document.createElement("div");
  box.className = "team-col";

  // 🔹 Agregar corona si el equipo ganó
  const crown = isWinner ? '<img src="Img/crown.png" alt="Ganador" class="winner-crown">' : "";

  box.innerHTML = `<div class="team-title label">${title}${crown}</div>`;
  players.forEach((p) => {
    const card = document.createElement("div");
    card.className = "team-card";
    card.innerHTML = `
      <div class="player-left">
        <div class="player-color" style="background:${p.colorHex}"></div>
        <span class="civ">${p.civImageUrl ? `<img src="${p.civImageUrl}" alt="${escapeHtml(p.civName || "")}" class="civ-logo" title="${escapeHtml(p.civName || "")}" />` : ""}</span>
        <div class="player-meta">
          <div class="player-name">${escapeHtml(p.name)}</div>
          <div class="player-clan">${escapeHtml(p.clan || "")}</div>
        </div>
      </div>
      <div class="player-elo" title="Elo partida">${escapeHtml(p.rating)}</div>
    `;
    box.appendChild(card);
  });
  return box;
}

// =============================
// Monitoreo automático
// =============================
function toggleAutoMonitor(e) {
  if (!casterContainer || !document.getElementById("autoMonitorIndicator")) return; // ya no está la página
  monitorActive = e.target.checked;

  clearInterval(monitorInterval);
  clearInterval(window.countdownTimer);

  const autoMonitorSelect = document.getElementById("autoMonitorSelect");
  const indicator = document.getElementById("autoMonitorIndicator");
  const countdownText = indicator.querySelector(".countdown");

  // Si el check se apaga → detener todo y ocultar
  if (!monitorActive) {
    indicator.style.display = "none";
    indicator.classList.remove("spinning");
    countdownText.textContent = "0";
    autoMonitorSelect.disabled = true;
    return;
  }

  // Si se enciende → activar monitoreo
  autoMonitorSelect.disabled = false;
  indicator.style.display = "flex";
  indicator.classList.add("spinning");

  startCountdownAnimation(monitorDelay, countdownText, indicator);
  checkForUpdates(); // ejecución inmediata
  monitorInterval = setInterval(checkForUpdates, monitorDelay * 1000);
}






function updateMonitorDelay(e) {
  monitorDelay = Number(e.target.value);

  const indicator = document.getElementById("autoMonitorIndicator");
  const countdownText = indicator.querySelector(".countdown");

  if (monitorActive) {
    // 🔹 Detenemos los timers actuales
    clearInterval(monitorInterval);
    clearInterval(window.countdownTimer);

    // 🔹 Reiniciamos todo con el nuevo valor
    startCountdownAnimation(monitorDelay, countdownText, indicator);
    checkForUpdates(); // Hace una búsqueda inmediata
    monitorInterval = setInterval(checkForUpdates, monitorDelay * 1000);
  }
}


function startCountdownAnimation(seconds, countdownText, indicator) {
  let remaining = seconds;
  countdownText.textContent = remaining;
  indicator.classList.add("spinning");

  window.countdownTimer = setInterval(() => {
    remaining--;
    countdownText.textContent = remaining;

    if (remaining <= 0) {
      remaining = seconds; // reinicia el contador
    }
  }, 1000);
}




async function checkForUpdates() {
  if (!selectedCasterProfileId) return;

  // 🔹 Igual que en obtenerPartidasCaster: si mientras esta petición está en
  // vuelo el usuario busca otro jugador (obtenerPartidasCaster incrementa
  // obtenerPartidasRequestId), esta respuesta ya quedó vieja y no debe
  // pisar lo que se está mostrando. Antes checkForUpdates no respetaba
  // esto — podía correr en paralelo con obtenerPartidasCaster (dispara a
  // los 200ms de cada búsqueda/restauración) y ganarle la carrera,
  // dejando la tarjeta y el botón "Ver dashboard" en un estado inconsistente.
  const miRequestId = obtenerPartidasRequestId;

  try {
    // 🔹 Anti-caché: ver nota en obtenerPartidasCaster().
    const url = `https://data.aoe2companion.com/api/matches?direction=forward&profile_ids=${selectedCasterProfileId}&search=&leaderboard_ids=&page=1&language=es&_=${Date.now()}`;
    const res = await fetch(url, { cache: "no-store" });

    if (miRequestId !== obtenerPartidasRequestId) return; // hay una búsqueda más nueva en curso
    if (!res.ok) return; // p. ej. 429: no hay nada nuevo que mostrar, reintentará en el próximo ciclo

    const data = await res.json();
    if (miRequestId !== obtenerPartidasRequestId) return;

    const matches = data.matches || [];

    if (!matches.length) return;

    const lastKnown = currentMatches[0];
    const latest = matches[0];

    // 🔹 0️⃣ Si currentMatches está vacío, todavía no tenemos una "línea
    // base" con qué comparar (por ejemplo, justo después de restaurar la
    // búsqueda al volver del dashboard, donde currentMatches se resetea a
    // []). Ojo: esto NO es que haya una partida nueva de verdad — es sólo
    // la primera vez que este monitor ve datos. Antes, este caso caía en
    // "isNewMatch" por accidente y mostraba el aviso de "¡partida nueva!",
    // que si no se cerraba a tiempo, autoclickeaba "Ver dashboard" a los
    // 10 segundos y devolvía al usuario al dashboard sin que lo pidiera
    // — eso es lo que se veía como "el botón queda inactivo".
    const esPrimeraObservacion = !lastKnown;

    // 🔹 1️⃣ Si hay una nueva partida, refrescar
    const isNewMatch = !esPrimeraObservacion && latest.matchId !== lastKnown.matchId;

    // 🔹 2️⃣ Si es la misma partida pero cambió de estado (por ejemplo terminó), refrescar también
    const matchStateChanged =
      !esPrimeraObservacion &&
      latest.matchId === lastKnown.matchId &&
      lastKnown.finished !== latest.finished;

    if (esPrimeraObservacion || isNewMatch || matchStateChanged) {
      currentMatches = matches;
      currentPage = 0;
      renderCasterMatch();

      // El aviso de "partida nueva" (con su autoclick a los 10s) sólo
      // tiene sentido cuando de verdad hay algo nuevo que comparar contra
      // lo anterior — nunca en la primera observación.
      // (tu propia partida se abre sola: ver abrirMiPartidaEnVivo)
      const esMiJugador = String(selectedCasterProfileId) === String(obtenerMiJugador()?.profileId);
      // Respaldo por si la conexión en vivo no avisó de tu partida nueva
      if (esMiJugador && isNewMatch && !latest.finished) {
        enVivo.set(String(selectedCasterProfileId), { started: new Date(latest.started).getTime(), matchId: latest.matchId });
        abrirMiPartidaEnVivo();
      }
      if ((isNewMatch || matchStateChanged) && !esMiJugador) {
        // Mientras corre la cuenta regresiva del aviso, se va cargando en
        // segundo plano la información del dashboard.
        precargarDashboard(latest);

        // Esperar un pequeño retardo para que el botón "Ver dashboard" exista en el DOM
        setTimeout(() => {
          if (miRequestId !== obtenerPartidasRequestId) return; // ya se buscó otro jugador mientras tanto
          const btn = document.getElementById("btnDashboard");
          if (btn) showNewMatchToast(btn);
        }, 400);
      }
    }

  } catch (err) {
    console.error("Error en checkForUpdates:", err);
  }
}



// Sólo detiene timers y resetea estado lógico — NO modifica la UI
function stopAutoMonitorTimers() {
  if (monitorInterval) {
    clearInterval(monitorInterval);
    monitorInterval = null;
  }
  if (window.countdownTimer) {
    clearInterval(window.countdownTimer);
    window.countdownTimer = null;
  }
  monitorActive = false;
}

// Detiene timers y además limpia la UI del indicador (usar sólo cuando realmente quieres ocultar la UI)
function stopAutoMonitorVisual() {
  stopAutoMonitorTimers();

  const check = document.getElementById("autoMonitorCheck");
  const select = document.getElementById("autoMonitorSelect");
  const indicator = document.getElementById("autoMonitorIndicator");

  if (check) check.checked = false;
  if (select) select.disabled = true;

  if (indicator) {
    indicator.style.display = "none";
    indicator.classList.remove("spinning");
    const countdown = indicator.querySelector(".countdown");
    if (countdown) countdown.textContent = "0";
  }
}




// =============================
// Destruir sección
// =============================
function destroyCasterBuscarSection() {
  clearInterval(monitorInterval);
  clearInterval(window.countdownTimer);
  clearTimeout(casterDebounceTimer);
  obtenerPartidasRequestId++; // las respuestas en camino ya no se dibujan

  const indicator = document.getElementById("autoMonitorIndicator");
  if (indicator) {
    indicator.style.display = "none";
    indicator.classList.remove("spinning");
  }

  const check = document.getElementById("autoMonitorCheck");
  const select = document.getElementById("autoMonitorSelect");
  if (check) check.checked = false;
  if (select) select.disabled = true;

  casterInput = null;
  casterResults = null;
  casterContainer = null;
  selectedCasterProfileId = null;
  currentMatches = [];
  currentPage = 0;
  monitorActive = false;
}


// =============================
// Listener de cambio de sección
// =============================
document.addEventListener("sectionChange", (e) => {
  if (e.detail === "casterBuscar") {
    initCasterBuscarSection();
    const volviendoDelDashboard = window.__regresarCasterBuscar;
    window.__regresarCasterBuscar = false;

    if (lastCasterSearch) {
      // Se vuelve a mostrar lo que se estaba viendo (sin moverlo en el historial)
      seleccionarJugadorCaster(lastCasterSearch.profileId, lastCasterSearch.playerName, { historial: false });
      if (volviendoDelDashboard) {
        // Foco en el campo de búsqueda con el nick seleccionado: basta con
        // Supr y escribir el siguiente jugador.
        casterInput.focus();
        casterInput.select();
      }
    } else {
      mostrarPartidaInicial();
    }
    abrirMiPartidaEnVivo();
  } else {
    destroyCasterBuscarSection();
  }
});



// =============================
// Notificación de nueva partida (toast centrado)
// =============================
let toastTimer = null;
let tickAudioCtx = null;

function showNewMatchToast(dashboardButton) {
  // Evitar duplicados
  if (document.getElementById("newMatchToast")) return;

  // Crear capa de fondo oscurecida
  const overlay = document.createElement("div");
  overlay.id = "toastOverlay";
  Object.assign(overlay.style, {
    position: "fixed",
    top: 0,
    left: 0,
    width: "100vw",
    height: "100vh",
    backgroundColor: "rgba(0,0,0,0.6)",
    zIndex: 9999,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    backdropFilter: "blur(3px)"
  });

  // Crear toast
  const toast = document.createElement("div");
  toast.id = "newMatchToast";
  Object.assign(toast.style, {
    background: "#1c1c1c",
    color: "#fff",
    padding: "24px 32px",
    borderRadius: "12px",
    boxShadow: "0 0 20px rgba(0,0,0,0.5)",
    textAlign: "center",
    fontSize: "16px",
    maxWidth: "400px",
    lineHeight: "1.6",
    border: "1px solid #333",
  });

  const countdown = document.createElement("span");
  countdown.style.fontWeight = "bold";
  countdown.style.fontSize = "18px";

  let remaining = 5;
  countdown.textContent = remaining;

  toast.innerHTML = `
    <div>⚡ Se encontró una nueva partida.<br>Se abrirá el dashboard en <span id="toastCountdown">${remaining}</span> segundos.</div>
    <br>
  `;

  const cancelBtn = document.createElement("button");
  cancelBtn.textContent = "Cancelar";
  Object.assign(cancelBtn.style, {
    background: "#333",
    color: "#fff",
    border: "none",
    padding: "8px 16px",
    borderRadius: "6px",
    cursor: "pointer",
  });
  cancelBtn.addEventListener("mouseenter", () => cancelBtn.style.background = "#555");
  cancelBtn.addEventListener("mouseleave", () => cancelBtn.style.background = "#333");

  cancelBtn.addEventListener("click", () => {
    clearInterval(toastTimer);
    overlay.remove();
    cargaPartida = null; // se canceló: se descarta lo precargado
  });

  toast.appendChild(cancelBtn);
  overlay.appendChild(toast);
  document.body.appendChild(overlay);

  // Reproducir tick cada segundo (Web Audio API)
  tickAudioCtx = tickAudioCtx || new (window.AudioContext || window.webkitAudioContext)();

  function playTick() {
    const osc = tickAudioCtx.createOscillator();
    const gain = tickAudioCtx.createGain();
    osc.type = "square";
    osc.frequency.setValueAtTime(900, tickAudioCtx.currentTime);
    gain.gain.setValueAtTime(0.05, tickAudioCtx.currentTime);
    osc.connect(gain);
    gain.connect(tickAudioCtx.destination);
    osc.start();
    osc.stop(tickAudioCtx.currentTime + 0.05);
  }

  // Iniciar cuenta regresiva
  toastTimer = setInterval(() => {
    remaining--;
    document.getElementById("toastCountdown").textContent = remaining;
    playTick();

    if (remaining <= 0) {
      clearInterval(toastTimer);
      overlay.remove();
      if (dashboardButton) dashboardButton.click();
    }
  }, 1000);
}





// =============================
// Utilidad
// =============================
function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (m) => {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[
      m
    ];
  });
}


// =============================
// Formatear fecha a hora local del usuario (dd/mm/aaaa hh:mm am/pm)
// =============================
function formatearFechaLocal(fechaISO) {
  if (!fechaISO) return "-";

  const fecha = new Date(fechaISO);

  const opciones = {
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  };

  // Convertimos la fecha al formato local
  let texto = fecha.toLocaleString("es-ES", opciones);

  // Eliminamos la coma entre fecha y hora
  texto = texto.replace(",", "");

  // Reemplazamos "a. m." y "p. m." por "am" / "pm"
  texto = texto
    .replace(/\s*a\.?\s*m\.?/i, " am")
    .replace(/\s*p\.?\s*m\.?/i, " pm");

  return texto.trim();
}


// =============================
// Control visual de cambio de secciones
// =============================
document.addEventListener("sectionChange", (e) => {
  const target = e.detail; // ejemplo: "caster" o "casterBuscar"
  const sections = document.querySelectorAll(".content-section");

  sections.forEach(sec => {
    if (sec.id === target) {
      sec.classList.add("active");
    } else {
      sec.classList.remove("active");
    }
  });
});
