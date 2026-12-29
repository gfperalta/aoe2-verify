// =============================
// Tu jugador, tu clan y quién está jugando ahora
// =============================
// - La primera vez se pregunta "¿Quién eres?" y el jugador elegido se guarda en
//   este navegador. De su perfil sale el clan.
// - "En vivo": una sola conexión en tiempo real con AoE2 Companion avisa qué
//   partidas hay en curso entre los jugadores vigilados (tú, tu clan y tus
//   búsquedas recientes). Si esa conexión no funciona, se consultan las
//   búsquedas recientes una por una, como antes.
// La página de Partidas (scriptCasterBuscar.js) se entera de los cambios con la
// función alCambiarEnVivo().

const API_JUGADOR = "https://data.aoe2companion.com/api";
const MI_JUGADOR_KEY = "aoe2verify_miJugador";
const CLAN_CACHE_KEY = "aoe2verify_clan";
const OMITIR_KEY = "aoe2verify_quienEresOmitido"; // "Ahora no": no insistir en esta visita
const CLAN_VIGENCIA_MS = 6 * 3600000;
const CLAN_MAX_PAGINAS = 15; // 20 jugadores por página
const PARTIDA_MAX_HORAS = 4; // una partida "sin fin" más vieja se considera abandonada

let miembrosClan = []; // [{ profileId, name }]
const enVivo = new Map(); // profileId (texto) -> { started, matchId }
let enVivoListo = false; // ya se sabe quién está jugando (o se dejó de esperar)

function leerJSON(almacen, clave) {
  try {
    return JSON.parse(almacen.getItem(clave));
  } catch {
    return null;
  }
}

function guardarJSON(almacen, clave, valor) {
  try {
    almacen.setItem(clave, JSON.stringify(valor));
  } catch {
    /* sin almacenamiento */
  }
}

const obtenerMiJugador = () => leerJSON(localStorage, MI_JUGADOR_KEY);

function esDeMiClan(profileId) {
  const id = String(profileId);
  return miembrosClan.some((m) => String(m.profileId) === id);
}

function avisarCambio() {
  if (typeof alCambiarEnVivo === "function") alCambiarEnVivo();
}

// ---------- Clan ----------

async function cargarClan() {
  const yo = obtenerMiJugador();
  if (!yo?.clan) {
    miembrosClan = [];
    return;
  }

  const cache = leerJSON(localStorage, CLAN_CACHE_KEY);
  if (cache && cache.clan === yo.clan) {
    miembrosClan = cache.miembros || [];
    avisarCambio();
    if (Date.now() - cache.t < CLAN_VIGENCIA_MS) return;
  }

  try {
    const miembros = [];
    for (let pagina = 1; pagina <= CLAN_MAX_PAGINAS; pagina++) {
      const datos = await fetchJsonApi(`${API_JUGADOR}/profiles?clan=${encodeURIComponent(yo.clan)}&page=${pagina}`);
      for (const p of datos.profiles || []) {
        if (String(p.clan || "").toLowerCase() === yo.clan.toLowerCase()) {
          miembros.push({ profileId: p.profileId, name: p.name });
        }
      }
      if (!datos.hasMore) break;
    }
    // Si mientras tanto se cambió de jugador, este resultado ya no sirve
    if (obtenerMiJugador()?.clan !== yo.clan) return;
    miembrosClan = miembros;
    guardarJSON(localStorage, CLAN_CACHE_KEY, { clan: yo.clan, t: Date.now(), miembros });
    avisarCambio();
  } catch (err) {
    console.error("No se pudo cargar la lista del clan:", err);
  }
}

// El clan puede cambiar: se vuelve a leer del perfil en cada visita
async function refrescarMiPerfil() {
  const yo = obtenerMiJugador();
  if (!yo) return;
  try {
    const p = await fetchJsonApi(`${API_JUGADOR}/profiles/${encodeURIComponent(yo.profileId)}?language=es&page=1`);
    const actual = { profileId: yo.profileId, name: p.name || yo.name, clan: p.clan || "" };
    if (obtenerMiJugador()?.profileId !== yo.profileId) return;
    if (actual.clan !== yo.clan || actual.name !== yo.name) {
      guardarJSON(localStorage, MI_JUGADOR_KEY, actual);
      pintarMiJugador();
    }
  } catch (err) {
    console.error("No se pudo actualizar tu perfil:", err);
  }
}

// ---------- En vivo (conexión en tiempo real) ----------

let socket = null;
let socketIds = ""; // jugadores vigilados por la conexión actual
let socketFallos = 0;
let reintento = null;
let respaldo = null; // consultas una a una cuando la conexión no funciona
const partidasEnCurso = new Map(); // matchId -> partida

function idsVigilados() {
  const yo = obtenerMiJugador();
  const ids = [
    ...(yo ? [yo.profileId] : []),
    ...miembrosClan.map((m) => m.profileId),
    ...obtenerBusquedasRecientes().map((r) => r.profileId),
  ].map(String);
  return [...new Set(ids)].sort();
}

function recalcularEnVivo(vigilados) {
  const conjunto = new Set(vigilados);
  enVivo.clear();
  for (const partida of partidasEnCurso.values()) {
    const inicio = new Date(partida.started).getTime();
    if (partida.finished || (Date.now() - inicio) / 3600000 > PARTIDA_MAX_HORAS) continue;
    const jugadores = partida.players || (partida.teams || []).flatMap((t) => t.players || []);
    for (const j of jugadores) {
      const id = String(j.profileId);
      if (conjunto.has(id) && !(enVivo.get(id)?.started > inicio)) enVivo.set(id, { started: inicio, matchId: partida.matchId });
    }
  }
}

function marcarListo() {
  if (enVivoListo) return;
  enVivoListo = true;
  avisarCambio();
}

// Abre (o renueva, si cambió a quién vigilar) la conexión en tiempo real
function conectarEnVivo() {
  const ids = idsVigilados();
  const clave = ids.join(",");
  if (socket && clave === socketIds) return;

  clearTimeout(reintento);
  const anterior = socket;
  socket = null;
  if (anterior) anterior.close();
  socketIds = clave;

  if (!ids.length) {
    enVivo.clear();
    marcarListo();
    avisarCambio();
    return;
  }

  let ws;
  try {
    ws = new WebSocket(`wss://socket.aoe2companion.com/listen?handler=ongoing-matches&language=es&profile_ids=${clave}`);
  } catch (err) {
    console.error("No se pudo abrir la conexión en vivo:", err);
    iniciarRespaldo();
    return;
  }
  socket = ws;
  let primera = true;
  let espera = null;

  // Si el servidor tarda demasiado en responder: no dejar la página esperando
  // y, si tampoco abre, cerrar para reintentar (o pasar al respaldo)
  setTimeout(() => {
    if (socket === ws) marcarListo();
  }, 6000);
  const limite = setTimeout(() => {
    if (socket === ws && ws.readyState !== 1) ws.close();
  }, 10000);

  // Cada conexión empieza de cero: hasta que responda se muestra lo anterior
  const empezar = () => {
    if (!primera) return;
    primera = false;
    partidasEnCurso.clear();
  };

  ws.onopen = () => {
    if (socket !== ws) return;
    clearTimeout(limite);
    detenerRespaldo();
    // Si nadie está jugando no llega ningún mensaje: tras un momento se da por sabido
    espera = setTimeout(() => {
      if (socket !== ws) return;
      socketFallos = 0;
      empezar();
      recalcularEnVivo(ids);
      enVivoListo = true;
      avisarCambio();
    }, 3500);
  };

  ws.onmessage = (mensaje) => {
    if (socket !== ws) return;
    let eventos;
    try {
      eventos = JSON.parse(mensaje.data);
    } catch {
      return;
    }
    if (!Array.isArray(eventos)) return;
    socketFallos = 0;
    empezar();
    for (const ev of eventos) {
      const id = ev.data?.matchId;
      if (id === undefined) continue;
      if (ev.type === "matchRemoved") partidasEnCurso.delete(id);
      else partidasEnCurso.set(id, { ...partidasEnCurso.get(id), ...ev.data });
    }
    recalcularEnVivo(ids);
    enVivoListo = true;
    avisarCambio();
  };

  ws.onclose = () => {
    clearTimeout(espera);
    clearTimeout(limite);
    if (socket !== ws) return; // la cerramos nosotros
    socket = null;
    socketFallos++;
    if (socketFallos >= 3) iniciarRespaldo();
    reintento = setTimeout(conectarEnVivo, Math.min(30000, 2000 * socketFallos));
  };
}

// ---------- Respaldo: preguntar por cada búsqueda reciente ----------

async function consultarRecientes() {
  if (document.hidden) return;
  const yo = obtenerMiJugador(); // tú también, para abrir tu partida cuando empiece
  const lista = [...(yo ? [yo] : []), ...obtenerBusquedasRecientes().filter((r) => r.profileId !== yo?.profileId)];
  for (const r of lista) {
    if (!respaldo) return;
    const id = String(r.profileId);
    try {
      const url = `${API_JUGADOR}/matches?direction=forward&profile_ids=${encodeURIComponent(id)}&page=1&per_page=1&language=es&_=${Date.now()}`;
      const res = await fetch(url, { cache: "no-store" });
      if (res.status === 429) break; // límite de la API: se sigue en la próxima vuelta
      if (!res.ok) continue;
      const m = (await res.json()).matches?.[0];
      const inicio = m ? new Date(m.started).getTime() : 0;
      if (m && !m.finished && (Date.now() - inicio) / 3600000 <= PARTIDA_MAX_HORAS) enVivo.set(id, { started: inicio, matchId: m.matchId });
      else enVivo.delete(id);
    } catch {
      /* sin conexión: se reintenta en la próxima vuelta */
    }
    await new Promise((resolver) => setTimeout(resolver, 750));
  }
  enVivoListo = true;
  avisarCambio();
}

function iniciarRespaldo() {
  if (respaldo) return;
  respaldo = setInterval(consultarRecientes, 30000);
  consultarRecientes();
}

function detenerRespaldo() {
  clearInterval(respaldo);
  respaldo = null;
}

// ---------- Barra superior: quién eres ----------

function pintarMiJugador() {
  const caja = document.getElementById("miJugador");
  if (!caja) return;
  const yo = obtenerMiJugador();
  caja.innerHTML = yo
    ? `<span class="mi-nombre">
         ${yo.clan ? `<span class="marca clan" title="Clan ${escapeHtml(yo.clan)}" role="img" aria-label="Clan">${icono("shield", 18)}</span>` : ""}
         ${escapeHtml(yo.name)}
         ${yo.clan ? `<small>${escapeHtml(yo.clan)}</small>` : ""}
       </span>
       <button type="button" class="btn btn-ghost sm" data-quien>Cambiar</button>`
    : `<button type="button" class="btn btn-ghost sm" data-quien>¿Quién eres?</button>`;
  caja.querySelector("[data-quien]").addEventListener("click", abrirQuienEres);
}

// ---------- Ventana "¿Quién eres?" ----------

function abrirQuienEres() {
  if (document.querySelector(".quien-overlay")) return;

  const capa = document.createElement("div");
  capa.className = "quien-overlay";
  capa.innerHTML = `
    <section class="card quien-card" role="dialog" aria-modal="true" aria-labelledby="quienTitulo">
      <div class="quien-head">
        <svg width="52" height="58" viewBox="0 0 32 36" aria-hidden="true"><path d="M8 8.5 10 3l3 3.2L16 1.5l3 4.7L22 3l2 5.5z" fill="#19C8FF"/><path d="M5 11.5c3.8-.8 7.5-2 11-3.6 3.5 1.6 7.2 2.8 11 3.6v8.2c0 6-4.6 10.4-11 13.3C9.6 30.1 5 25.7 5 19.7z" fill="rgba(25,200,255,.10)" stroke="#19C8FF" stroke-width="2.4" stroke-linejoin="round"/><path d="m11 20 4 4 7-8" stroke="#25D79A" stroke-width="2.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <h2 id="quienTitulo">¿Quién eres?</h2>
        <p>Escribe tu nick de Age of Empires II. Con él buscamos a tu clan y te mostramos quién está jugando.</p>
      </div>
      <div class="field">
        ${icono("search", 20)}
        <input type="text" class="input" placeholder="Tu nick…" aria-label="Tu nick de Age of Empires II" autocomplete="off" />
      </div>
      <div class="quien-resultados"></div>
      <div class="quien-acciones">
        <button type="button" class="quien-omitir">Ahora no</button>
        <button type="button" class="btn btn-primary quien-ok" disabled>Soy yo ${icono("arrow", 18)}</button>
      </div>
      <p class="quien-privacidad">Tu nick se guarda solo en este computador. Para conocer el uso de la herramienta se registran los jugadores buscados y el país desde donde se busca. No se guarda tu dirección IP.</p>
    </section>`;
  document.body.appendChild(capa);

  const input = capa.querySelector("input");
  const resultados = capa.querySelector(".quien-resultados");
  const ok = capa.querySelector(".quien-ok");
  let elegido = null;
  let temporizador = null;
  let pedido = 0;

  const cerrar = () => {
    clearTimeout(temporizador);
    document.removeEventListener("keydown", alTeclear);
    capa.remove();
  };
  const omitir = () => {
    guardarJSON(sessionStorage, OMITIR_KEY, true);
    cerrar();
    conectarEnVivo();
  };
  const confirmar = () => {
    if (!elegido) return;
    guardarJSON(localStorage, MI_JUGADOR_KEY, elegido);
    cerrar();
    miembrosClan = [];
    enVivoListo = false;
    const anterior = socket; // se descarta junto con sus temporizadores
    socket = null;
    socketIds = "";
    anterior?.close();
    pintarMiJugador();
    avisarCambio();
    if (typeof alCambiarMiJugador === "function") alCambiarMiJugador();
    cargarClan().then(conectarEnVivo);
  };
  const alTeclear = (e) => {
    if (e.key === "Escape") omitir();
    if (e.key === "Enter" && elegido) {
      e.preventDefault();
      confirmar();
    }
  };

  const elegir = (perfil, fila) => {
    elegido = { profileId: perfil.profileId, name: perfil.name, clan: perfil.clan || "" };
    resultados.querySelectorAll(".quien-fila").forEach((f) => f.classList.toggle("sel", f === fila));
    ok.disabled = false;
  };

  input.addEventListener("input", () => {
    clearTimeout(temporizador);
    elegido = null;
    ok.disabled = true;
    const texto = input.value.trim();
    if (texto.length < 3) {
      resultados.innerHTML = texto ? `<p class="hint">Escribe 3 o más letras.</p>` : "";
      return;
    }
    temporizador = setTimeout(async () => {
      const miPedido = ++pedido;
      resultados.innerHTML = `<p class="hint">Buscando… <span class="loader-circle"></span></p>`;
      try {
        const datos = await fetchJsonApi(`${API_JUGADOR}/profiles?search=${encodeURIComponent(texto)}`);
        if (miPedido !== pedido || !capa.isConnected) return;
        const perfiles = (datos.profiles || []).slice(0, 20);
        resultados.innerHTML = perfiles.length ? "" : `<p class="hint">No se encontró ese nick.</p>`;
        perfiles.forEach((p, i) => {
          const fila = document.createElement("button");
          fila.type = "button";
          fila.className = "quien-fila";
          fila.innerHTML = `
            <span class="nick">${escapeHtml(p.name)}</span>
            ${p.clan ? `<span class="quien-clan">${icono("shield", 15)}${escapeHtml(p.clan)}</span>` : `<span class="quien-sin">sin clan</span>`}
            <span class="quien-pais">${escapeHtml((p.country || "").toUpperCase())}</span>
            <span class="quien-id">ID ${escapeHtml(p.profileId)}</span>`;
          fila.addEventListener("click", () => elegir(p, fila));
          fila.addEventListener("dblclick", confirmar);
          resultados.appendChild(fila);
          if (i === 0) elegir(p, fila);
        });
      } catch {
        if (miPedido === pedido) resultados.innerHTML = `<p class="hint error">La búsqueda no respondió. Intenta de nuevo.</p>`;
      }
    }, 400);
  });

  ok.addEventListener("click", confirmar);
  capa.querySelector(".quien-omitir").addEventListener("click", omitir);
  document.addEventListener("keydown", alTeclear);
  input.focus();
}

// ---------- Arranque ----------

function iniciarJugador() {
  pintarMiJugador();
  if (obtenerMiJugador()) {
    const yo = obtenerMiJugador();
    const cache = leerJSON(localStorage, CLAN_CACHE_KEY);
    const hayCache = !!cache && cache.clan === yo.clan;
    if (hayCache) miembrosClan = cache.miembros || [];
    refrescarMiPerfil().then(cargarClan).then(conectarEnVivo);
    // Si falta la lista del clan se espera a tenerla: conectar antes haría creer
    // que no hay nadie en vivo y se mostraría la partida equivocada
    if (yo.clan && !hayCache) {
      setTimeout(marcarListo, 20000);
      return;
    }
  } else if (!leerJSON(sessionStorage, OMITIR_KEY)) {
    abrirQuienEres();
  }
  conectarEnVivo();
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !socket) conectarEnVivo();
});

window.addEventListener("load", iniciarJugador);
