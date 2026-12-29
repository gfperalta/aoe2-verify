// =============================
// Panel oculto: quién está en sala
// =============================
// No aparece en ningún menú: se abre y se cierra con Ctrl+F9 (también se cierra
// con Esc). Vigila tus búsquedas recientes y tu clan y marca quién está en una
// sala esperando empezar, y quién ya está jugando.
// Las salas llegan por una conexión en tiempo real de AoE2 Companion que solo
// está abierta mientras el panel está abierto. El tipo (ranked o no) es el que
// informa AoE2 Companion.

const SALAS_URL = "wss://socket.aoe2companion.com/listen?handler=lobbies&language=es";

let panelSalas = null;
let socketSalas = null;
let reintentoSalas = null;
let relojSalas = null;
let salasRecibidas = false; // ya llegó la primera lista de salas
const salas = new Map(); // matchId -> { info, puestos: Map(puesto -> jugador) }
const salasVistas = new Map(); // "profileId:matchId" -> sala en la que se vio a alguien vigilado

// ---------- Conexión de salas ----------

function aplicarEventosSalas(eventos) {
  for (const ev of eventos) {
    const datos = ev.data;
    const id = datos?.matchId;
    if (id === undefined) continue;
    if (ev.type === "lobbyRemoved") {
      salas.delete(id);
      continue;
    }
    const sala = salas.get(id) || { info: null, puestos: new Map() };
    salas.set(id, sala);
    if (ev.type.startsWith("lobby")) sala.info = { ...sala.info, ...datos };
    else if (ev.type === "slotRemoved") sala.puestos.delete(datos.slot);
    else sala.puestos.set(datos.slot, { ...sala.puestos.get(datos.slot), ...datos });
  }
}

function conectarSalas() {
  clearTimeout(reintentoSalas);
  if (!panelSalas) return;

  let ws;
  try {
    ws = new WebSocket(SALAS_URL);
  } catch (err) {
    console.error("No se pudo abrir la conexión de salas:", err);
    reintentoSalas = setTimeout(conectarSalas, 5000);
    return;
  }
  socketSalas = ws;

  ws.onmessage = (mensaje) => {
    if (socketSalas !== ws) return;
    let eventos;
    try {
      eventos = JSON.parse(mensaje.data);
    } catch {
      return;
    }
    if (!Array.isArray(eventos)) return;
    aplicarEventosSalas(eventos);
    if (!salasRecibidas) {
      salasRecibidas = true;
      dibujarSalas();
    }
  };

  ws.onclose = () => {
    if (socketSalas !== ws) return; // la cerramos nosotros
    socketSalas = null;
    salas.clear();
    salasRecibidas = false;
    reintentoSalas = setTimeout(conectarSalas, 3000);
    dibujarSalas();
  };
}

// ---------- Estado de cada jugador ----------

function esRanked(tipo) {
  return !!tipo && (/^(rm|ew|ror|dm)_/.test(tipo.leaderboardId || "") || /automatch/i.test(tipo.name || ""));
}

// profileId (texto) -> sala en la que está ahora
function jugadoresEnSala() {
  const mapa = new Map();
  for (const [matchId, sala] of salas) {
    const jugadores = [...sala.puestos.values()];
    const ocupados = jugadores.filter((p) => p.status === "player" || p.status === "ai").length;
    for (const p of jugadores) {
      if (p.profileId > 0 && p.status === "player") mapa.set(String(p.profileId), { matchId, info: sala.info, ocupados });
    }
  }
  return mapa;
}

function estadoDeJugador(jugador, enSala) {
  const id = String(jugador.profileId);
  const sala = enSala.get(id);
  if (sala) {
    salasVistas.set(`${id}:${sala.matchId}`, sala.info);
    return { orden: 0, sala };
  }
  const vivo = enVivo.get(id);
  if (vivo) {
    return {
      orden: 1,
      partida: partidasEnCurso.get(vivo.matchId) || null,
      veniaDeSala: salasVistas.has(`${id}:${vivo.matchId}`),
    };
  }
  return { orden: 2 };
}

// ---------- Dibujo ----------

function etiquetaTipo(datos) {
  if (!datos?.leaderboardName) return "";
  const ranked = esRanked(datos);
  return `<span class="tipo${ranked ? " ranked" : ""}" title="${escapeHtml(datos.leaderboardName)}">${ranked ? "Ranked" : "No ranked"}</span>`;
}

function filaSala(jugador, estado) {
  const nombre = `<a class="companion-link" href="https://aoe2companion.com/profile/${encodeURIComponent(jugador.profileId)}" target="_blank" rel="noopener noreferrer"><strong>${escapeHtml(jugador.name)}</strong></a>`;
  let marca = `<span class="vacio">—</span>`;
  let detalle = "";
  let clase = "";

  if (estado.sala) {
    const { info, ocupados } = estado.sala;
    const cupo = info?.totalSlotCount ? `${ocupados}/${info.totalSlotCount}` : "";
    const texto = [cupo, info?.name, info?.mapName, info?.gameModeName].filter(Boolean).join(" · ");
    clase = "en-sala";
    marca = `<span class="estado sala">En sala</span>`;
    detalle = `${etiquetaTipo(info)} <span title="${escapeHtml(texto)}">${escapeHtml(texto)}</span>`;
  } else if (estado.orden === 1) {
    const p = estado.partida;
    const texto = [estado.veniaDeSala ? "venía de sala" : "", p?.mapName, p?.leaderboardName].filter(Boolean).join(" · ");
    marca = `<span class="estado jugando">Jugando</span>`;
    detalle = `${etiquetaTipo(p)} <span title="${escapeHtml(texto)}">${escapeHtml(texto)}</span>`;
  }

  return `<tr class="${clase}"><td title="${escapeHtml(jugador.name)}">${nombre}</td><td>${marca}</td><td>${detalle}</td></tr>`;
}

function columnaSalas(titulo, jugadores, enSala, vacio) {
  const filas = jugadores
    .map((j) => ({ j, estado: estadoDeJugador(j, enSala) }))
    .sort((a, b) => a.estado.orden - b.estado.orden); // en sala, jugando, el resto
  const cuerpo = filas.length
    ? `<table class="smurf-table admin-tabla sala-tabla">
         <colgroup><col class="c-jugador"><col class="c-estado"><col></colgroup>
         <thead><tr><th>Jugador</th><th>Estado</th><th>Detalle</th></tr></thead>
         <tbody>${filas.map(({ j, estado }) => filaSala(j, estado)).join("")}</tbody>
       </table>`
    : `<p class="hint">${vacio}</p>`;
  return { html: `<div class="admin-col"><h3 class="label">${titulo}</h3><div class="yscroll">${cuerpo}</div></div>`, filas };
}

function dibujarSalas() {
  const cuerpo = panelSalas?.querySelector(".admin-cuerpo");
  if (!cuerpo) return;

  const yo = obtenerMiJugador();
  const propios = [...(yo ? [yo] : []), ...obtenerBusquedasRecientes().filter((r) => r.profileId !== yo?.profileId)];
  const idsPropios = new Set(propios.map((j) => String(j.profileId)));
  const clan = miembrosClan
    .filter((m) => !idsPropios.has(String(m.profileId))) // cada jugador aparece una sola vez
    .sort((a, b) => a.name.localeCompare(b.name, "es", { sensitivity: "base" }));

  const enSala = salasRecibidas ? jugadoresEnSala() : new Map();
  const izquierda = columnaSalas("Tú y tus recientes", propios, enSala, "Todavía no tienes búsquedas recientes.");
  const derecha = columnaSalas("Tu clan", clan, enSala, yo ? "No hay más jugadores de tu clan." : "Di quién eres (arriba a la derecha) para ver a tu clan.");
  const todos = [...izquierda.filas, ...derecha.filas];
  const contar = (orden) => todos.filter((f) => f.estado.orden === orden).length;

  const html = `
    <div class="admin-resumen">
      <div class="chip gold"><b class="num">${salasRecibidas ? contar(0) : "…"}</b> en sala</div>
      <div class="chip cy"><b class="num">${contar(1)}</b> jugando</div>
      <span class="admin-nota">${salasRecibidas ? `${salas.size} salas abiertas en todo el juego · se actualiza solo` : "Conectando con las salas…"}</span>
    </div>
    <div class="admin-columnas">${izquierda.html}${derecha.html}</div>
  `;
  if (cuerpo.dataset.html === html) return; // nada cambió: no mover el desplazamiento

  const desplazado = [...cuerpo.querySelectorAll(".yscroll")].map((c) => c.scrollTop);
  cuerpo.innerHTML = html;
  cuerpo.dataset.html = html;
  cuerpo.querySelectorAll(".yscroll").forEach((c, i) => (c.scrollTop = desplazado[i] || 0));
}

// ---------- Abrir y cerrar ----------

function abrirPanelSalas() {
  if (panelSalas) return;
  if (typeof cerrarPanelAdmin === "function") cerrarPanelAdmin();

  panelSalas = document.createElement("div");
  panelSalas.className = "admin-overlay";
  panelSalas.innerHTML = `
    <section class="card admin-panel" role="dialog" aria-modal="true" aria-label="Quién está en sala">
      <div class="admin-head">
        <h2>Quién está en sala</h2>
        <div class="admin-acciones">
          <button type="button" class="btn btn-ghost sm" data-accion="cerrar" aria-label="Cerrar">${icono("x", 16)}Cerrar</button>
        </div>
      </div>
      <div class="admin-cuerpo"></div>
    </section>
  `;
  document.body.appendChild(panelSalas);

  panelSalas.addEventListener("click", (e) => {
    if (e.target === panelSalas || e.target.closest('[data-accion="cerrar"]')) cerrarPanelSalas();
  });
  panelSalas.querySelector('[data-accion="cerrar"]').focus();

  dibujarSalas();
  conectarSalas();
  relojSalas = setInterval(dibujarSalas, 1000);
}

function cerrarPanelSalas() {
  if (!panelSalas) return;
  clearInterval(relojSalas);
  clearTimeout(reintentoSalas);
  const ws = socketSalas;
  socketSalas = null;
  ws?.close();
  salas.clear();
  salasRecibidas = false;
  panelSalas.remove();
  panelSalas = null;
}

document.addEventListener("keydown", (e) => {
  const soloCtrl = e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey;
  if (soloCtrl && e.key === "F9") {
    e.preventDefault();
    if (panelSalas) cerrarPanelSalas();
    else abrirPanelSalas();
  } else if (panelSalas && (e.key === "Escape" || (soloCtrl && e.key === "F10"))) {
    cerrarPanelSalas(); // con Ctrl+F10 queda solo el otro panel
  }
});
