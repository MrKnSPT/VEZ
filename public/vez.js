// Vez — funções partilhadas
const params = new URLSearchParams(location.search);
const LOJA = params.get('loja') || 'demo';
const $ = id => document.getElementById(id);

async function api(caminho, corpo) {
  const url = caminho.startsWith('/') ? caminho : `/api/loja/${encodeURIComponent(LOJA)}${caminho ? '/' + caminho : ''}`;
  const r = await fetch(url, corpo !== undefined
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) } : undefined);
  if (r.status === 401 && !/^\/(login|kiosk|entrar|s|tv|player)/.test(location.pathname)) {
    location.href = '/login?voltar=' + encodeURIComponent(location.pathname + location.search + location.hash);
    throw new Error('Sessão terminada');
  }
  const d = await r.json();
  if (!r.ok) throw new Error(d.erro || 'Erro');
  return d;
}

// Tempo real com reconexão automática
function ouvir(url, handlers, onLigacao) {
  let es, t;
  const abrir = () => {
    es = new EventSource(url);
    Object.entries(handlers).forEach(([ev, fn]) => es.addEventListener(ev, e => fn(JSON.parse(e.data))));
    es.onopen = () => { if (onLigacao) onLigacao(true); };
    es.onerror = () => { if (onLigacao) onLigacao(false); if (es.readyState === 2) { clearTimeout(t); t = setTimeout(abrir, 3000); } };
  };
  abrir();
}
function indicadorLigacao() {
  const d = document.createElement('div'); d.className = 'ligacao'; d.textContent = 'A religar ao servidor…';
  document.body.appendChild(d);
  return ok => d.classList.toggle('off', !ok);
}

// Cor da marca do cliente em todos os ecrãs
function aplicarMarca(loja) {
  if (!loja || !loja.corMarca) return;
  const r = document.documentElement.style;
  r.setProperty('--brand', loja.corMarca);
  const [h, s, l] = hexParaHsl(loja.corMarca);
  r.setProperty('--brand-h', h); r.setProperty('--brand-s', s + '%'); r.setProperty('--brand-l', l + '%');
  r.setProperty('--brand-soft', `hsla(${h}, ${s}%, ${l}%, .14)`);
  r.setProperty('--brand-ink', l > 62 ? '#111' : '#fff');
  const tc = document.querySelector('meta[name=theme-color]'); if (tc) tc.setAttribute('content', loja.corMarca);
}
function hexParaHsl(hex) {
  let [r, g, b] = hex.replace('#', '').match(/.{2}/g).map(x => parseInt(x, 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b); let h = 0, s = 0; const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min; s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60;
  }
  return [Math.round(h), Math.round(s * 100), Math.round(l * 100)];
}

function fmtTempo(seg) {
  seg = Math.round(seg || 0);
  if (seg < 60) return seg + 's';
  const m = Math.floor(seg / 60), s = seg % 60;
  return m < 60 ? `${m}m ${String(s).padStart(2, '0')}s` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}
const fmtMin = seg => seg < 60 ? '<1 min' : Math.round(seg / 60) + ' min';

function toast(msg, erro) {
  let t = $('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.className = 'show' + (erro ? ' erro' : '');
  clearTimeout(t._h); t._h = setTimeout(() => (t.className = ''), 2600);
}
const esc = s => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Voz pt-PT
// ---- Símbolos de atendimento prioritário (pessoas com deficiência, idosos, grávidas, pessoas com crianças de colo)
// Desenhos simples e próprios do Vez, no estilo da sinalética de atendimento prioritário.
const SIMBOLOS_PRI = [
  ['Pessoas com deficiência', '<circle cx="14" cy="6" r="4.6" fill="currentColor" stroke="none"/><path d="M14 14v12h10l5 11" stroke-width="6"/><path d="M14 19h8" stroke-width="4.5"/><path d="M9.5 24.5a11 11 0 1 0 15.5 13" stroke-width="4"/>'],
  ['Pessoas idosas', '<circle cx="23" cy="6" r="4.6" fill="currentColor" stroke="none"/><path d="M22 14c-4 5-6 9-7 14" stroke-width="7.5"/><path d="M15 28l-3 17M15 28l5 17" stroke-width="5.5"/><path d="M20 18l7 7" stroke-width="4.5"/><path d="M27 25l2 20M27 25c1-3 4-3 5 0" stroke-width="3"/>'],
  ['Grávidas', '<circle cx="18" cy="6" r="4.6" fill="currentColor" stroke="none"/><path d="M18 14v16" stroke-width="7.5"/><path d="M19 15c11 1 12 15 0 16z" fill="currentColor" stroke-width="2"/><path d="M17 30l-3 15M19 30l3 15" stroke-width="5.5"/>'],
  ['Pessoas com crianças de colo', '<circle cx="16" cy="6" r="4.6" fill="currentColor" stroke="none"/><path d="M16 14v16" stroke-width="7.5"/><path d="M15 30l-3 15M17 30l3 15" stroke-width="5.5"/><ellipse cx="25" cy="21" rx="5.5" ry="3.6" fill="currentColor" stroke="none" transform="rotate(-25 25 21)"/><circle cx="30.5" cy="15.5" r="2.8" fill="currentColor" stroke="none"/><path d="M16 17c3 8 11 9 15 4" stroke-width="4"/>'],
];
const htmlSimbolosPri = () => `<span class="simb-pri" title="Atendimento prioritário">${SIMBOLOS_PRI.map(([t, d]) => `<svg viewBox="0 0 40 48" role="img" aria-label="${t}"><title>${t}</title><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">${d}</g></svg>`).join('')}</span>`;

// ---- Voz das chamadas
// Sintetizada: escolhe a voz mais natural disponível no aparelho (ex.: vozes "Natural" do Edge em pt-PT: Raquel, Duarte)
const VOZ_F = /raquel|fernanda|joana|catarina|in[eê]s|francisca|h[eé]lia|luciana|maria|female|feminin|mulher/i;
const VOZ_M = /duarte|cristiano|tiago|daniel|ant[oó]nio|male|masculin|homem/i;
function escolherVoz(genero) {
  if (!('speechSynthesis' in window)) return null;
  let melhor = null, ponto = -1e9;
  speechSynthesis.getVoices().forEach(v => {
    const l = String(v.lang || '').replace('_', '-').toLowerCase(); if (l.indexOf('pt') !== 0) return;
    let p = l === 'pt-pt' ? 100 : 20;
    if (/natural|neural|online|premium|enhanced|wavenet|studio/i.test(v.name)) p += 60;
    if (genero === 'feminina') p += VOZ_F.test(v.name) ? 25 : VOZ_M.test(v.name) ? -25 : 0;
    if (genero === 'masculina') p += VOZ_M.test(v.name) ? 25 : VOZ_F.test(v.name) ? -25 : 0;
    if (p > ponto) { ponto = p; melhor = v; }
  });
  return melhor;
}
if ('speechSynthesis' in window) { speechSynthesis.getVoices(); speechSynthesis.onvoiceschanged = () => speechSynthesis.getVoices(); }
function falar(texto, op) {
  op = op || {};
  if (!('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(texto);
  u.voice = escolherVoz(op.genero || 'feminina');
  u.lang = u.voice ? u.voice.lang : 'pt-PT'; u.rate = (op.velocidade || 92) / 100; u.pitch = op.tom || 1;
  speechSynthesis.cancel(); speechSynthesis.speak(u);
}
// Letras ditas como em português ("pê doze" e não "p doze")
const LETRAS_PT = { A: 'á', B: 'bê', C: 'cê', D: 'dê', E: 'é', F: 'éfe', G: 'guê', H: 'agá', I: 'i', J: 'jota', K: 'capa', L: 'éle', M: 'éme', N: 'éne', O: 'ó',
  P: 'pê', Q: 'quê', R: 'érre', S: 'ésse', T: 'tê', U: 'u', V: 'vê', W: 'dâblio', X: 'xis', Y: 'ípsilon', Z: 'zê' };
const codigoFalado = c => { const n = parseInt(String(c).replace(/\D/g, ''), 10);
  return (String(c).replace(/\d+/g, '').split('').map(x => LETRAS_PT[x.toUpperCase()] || x).join(' ') + ' ' + (isNaN(n) ? '' : n)).trim(); };

// Voz online (neuronal, gerada no servidor e guardada em cache). Se falhar, usa a voz do aparelho.
function falarOnline(loja, texto, op, fim) {
  op = op || {};
  const q = `t=${encodeURIComponent(texto)}&g=${op.genero || 'feminina'}&v=${op.velocidade || 92}${op.equip ? '&equip=' + encodeURIComponent(op.equip) : ''}`;
  const a = new Audio(`/api/loja/${encodeURIComponent(loja)}/voz.mp3?${q}`);
  let caiu = false;
  const recurso = () => { if (caiu) return; caiu = true; falar(texto, op); if (fim) setTimeout(fim, 3000); };
  a.onended = () => { if (fim) fim(); };
  a.onerror = recurso;
  const p = a.play(); if (p && p.catch) p.catch(recurso);
  return a;
}

// Sinal sonoro de 3 notas (sintetizado, sem ficheiros)
let _ctx;
function chime(notas = [784, 988, 1319]) {
  try {
    _ctx = _ctx || new (window.AudioContext || window.webkitAudioContext)();
    const t0 = _ctx.currentTime + 0.02;
    notas.forEach((f, i) => {
      const o = _ctx.createOscillator(), g = _ctx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      const t = t0 + i * 0.18;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
      o.connect(g).connect(_ctx.destination); o.start(t); o.stop(t + 1.2);
    });
  } catch {}
}

// Ícones (SVG em linha)
const ICONES = {
  mesa: '<rect x="4" y="8" width="16" height="8" rx="2"/><path d="M8 4v4M16 4v4M8 16v4M16 16v4"/>',
  pico: '<path d="M3 17l6-6 4 4 8-8M15 7h6v6"/>',
  subir: '<path d="M7 17L17 7M8 7h9v9"/>',
  descer: '<path d="M7 7l10 10M17 8v9H8"/>',
  relogio: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  telemovel: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>',
  fila: '<path d="M4 6h16M4 12h10M4 18h6"/>',
  estrela: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.5 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  play: '<path d="M7 5l12 7-12 7z"/>',
  pausa: '<path d="M8 5v14M16 5v14"/>',
  repetir: '<path d="M4 12a8 8 0 0114-5.3L20 9M20 4v5h-5M20 12a8 8 0 01-14 5.3L4 15M4 20v-5h5"/>',
  check: '<path d="M5 12l5 5L20 7"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  seta: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  transferir: '<path d="M4 8h13l-4-4M20 16H7l4 4"/>',
  painel: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  grafico: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  senha: '<path d="M4 7a2 2 0 012-2h12a2 2 0 012 2v2a2 2 0 000 4v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2a2 2 0 000-4z"/>',
  config: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"/>',
  tv: '<rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
  loja: '<path d="M3 9l1.5-5h15L21 9M3 9v11h18V9M3 9h18M9 20v-6h6v6"/>',
  externo: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"/>',
  sino: '<path d="M6 8a6 6 0 1112 0c0 7 3 9 3 9H3s3-2 3-9M10 21a2 2 0 004 0"/>',
  pessoas: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 010 6.8M18 14.8c2 .7 3.2 2.4 3.5 5.2"/>',
  pincel: '<path d="M18.4 2.6a2 2 0 012.9 2.9L11 15.8 8.2 13z"/><path d="M7 14.5c-2 0-3.5 1.6-3.5 3.5 0 1.3-.8 2.2-1.5 2.5 1 .7 2.3 1 3.5 1 2.5 0 4.5-2 4.5-4.5z"/>',
  imagem: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>',
  folha: '<path d="M5 21c0-9 5-15 16-16-1 11-7 16-16 16zM5 21l7-7"/>',
};
const icone = (n, cls = '') => `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONES[n] || ''}</svg>`;

// ---------------------------------------------------------------- Conteúdos TV (partilhado TV + pré-visualização)
const eVideo = m => m.tipo === 'video' || /\.(mp4|webm)$/i.test(m.url || '');
const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

// Está programado para passar agora? (ativo, dia da semana e horário)
function mediaAtiva(m, d = new Date()) {
  if (m.ativo === false) return false;
  if (m.dias && m.dias.length && m.dias.indexOf(d.getDay()) < 0) return false;
  if (m.de && m.ate) {
    const hm = d.toTimeString().slice(0, 5);
    const dentro = m.de <= m.ate ? hm >= m.de && hm < m.ate : hm >= m.de || hm < m.ate; // suporta horários que passam a meia-noite
    if (!dentro) return false;
  }
  return true;
}

// Cria um "slide": imagem com fundo desfocado (nunca fica deformada nem com barras pretas)
function criarSlide(m) {
  const el = document.createElement('div');
  el.className = `slide ${m.ajuste === 'preencher' ? 'preencher' : m.ajuste === 'ajustar' ? 'ajustar' : 'esticar'}`;
  if (m.tipo === 'widget') { montarWidget(el, m); return el; }
  if (m.tipo === 'direto') { montarDireto(el, m); return el; }
  if (eVideo(m)) {
    el.innerHTML = `<video class="fg" src="${esc(m.url)}" muted playsinline preload="auto"></video>`;
    el.classList.add('video');
  } else {
    el.innerHTML = `<img class="bg" src="${esc(m.url)}" alt=""><img class="fg" src="${esc(m.url)}" alt="">`;
  }
  return el;
}

// Emissão em direto (HLS .m3u8 ou vídeo por URL). Usa o leitor nativo do aparelho (Android, Samsung, LG, Safari)
// ou o hls.js (public/lib/hls.min.js) nos browsers que não reproduzem HLS sozinhos.
let _hlsCarregar = null;
function carregarHls() {
  if (window.Hls) return Promise.resolve(window.Hls);
  if (!_hlsCarregar) _hlsCarregar = new Promise(ok => { const sc = document.createElement('script'); sc.src = '/lib/hls.min.js'; sc.onload = () => ok(window.Hls || null); sc.onerror = () => ok(null); document.head.appendChild(sc); });
  return _hlsCarregar;
}
function montarDireto(el, m) {
  el.classList.add('video', 'direto');
  const naTv = /^\/(tv|player)/.test(location.pathname);
  if (!naTv) { el.innerHTML = `<div class="direto-ph"><div>📡</div><b>${esc(m.nome)}</b><span>Emissão em direto</span></div>`; return; }
  el.innerHTML = '<video class="fg" playsinline autoplay preload="none"></video><div class="direto-erro" hidden></div>';
  const v = el.querySelector('video'); v.muted = !m.som;
  const erro = t => { const d = el.querySelector('.direto-erro'); d.textContent = t; d.hidden = false; };
  el.ligar = () => {
    if (el.ligado) { v.play().catch(() => {}); return; }
    el.ligado = true;
    const hls = /\.m3u8(\?|$)/i.test(m.url);
    if (!hls || v.canPlayType('application/vnd.apple.mpegurl')) { v.src = m.url; v.play().catch(() => {}); v.onerror = () => erro('Não foi possível abrir a emissão'); return; }
    carregarHls().then(H => {
      if (!H || !H.isSupported()) return erro('Este aparelho não reproduz emissões em direto (falta o leitor HLS)');
      const h = new H({ lowLatencyMode: false }); h.loadSource(m.url); h.attachMedia(v);
      h.on(H.Events.MANIFEST_PARSED, () => v.play().catch(() => {}));
      h.on(H.Events.ERROR, (e, d) => { if (d && d.fatal) { erro('A emissão falhou: a tentar de novo…'); setTimeout(() => { try { h.loadSource(m.url); } catch (x) {} }, 10000); } });
    });
  };
}

// Roda os conteúdos ativos, respeitando duração, horários e ordem
class Rotador {
  constructor(contentor, antesDe, aoMudar) { this.c = contentor; this.antes = antesDe; this.aoMudar = aoMudar; this.slides = []; this.idx = -1; this.chave = ''; }
  definir(lista) {
    const k = JSON.stringify(lista); if (k === this.chave) return; this.chave = k;
    const atualId = this.slides[this.idx] ? this.slides[this.idx].m.id : null;
    this.slides.forEach(s => s.el.remove());
    this.slides = lista.map(m => ({ m, el: criarSlide(m) }));
    this.slides.forEach(s => this.c.insertBefore(s.el, this.antes || null));
    // Mantém o conteúdo que estava a passar (se ainda existir) para não "saltar" a cada alteração
    const i = this.slides.findIndex(s => s.m.id === atualId);
    if (i >= 0 && mediaAtiva(this.slides[i].m)) { this.idx = i; this.mostrar(this.slides[i], false); }
    else { this.idx = -1; this.proximo(); }
  }
  proximo() {
    clearTimeout(this.t);
    const ativos = this.slides.filter(s => mediaAtiva(s.m));
    if (this.aoMudar) this.aoMudar(ativos.length);
    if (!ativos.length) { this.slides.forEach(s => s.el.classList.remove('on')); this.t = setTimeout(() => this.proximo(), 30000); return; }
    const i = ativos.indexOf(this.slides[this.idx]);
    const s = ativos[(i + 1) % ativos.length];
    // Só um conteúdo (ex.: emissão em direto): continua a passar sem recomeçar
    if (s === this.slides[this.idx] && s.el.classList.contains('on')) { this.t = setTimeout(() => this.proximo(), (s.m.duracao || 10) * 1000); return; }
    this.idx = this.slides.indexOf(s);
    this.mostrar(s, true);
  }
  mostrar(s, reiniciar) {
    clearTimeout(this.t);
    this.slides.forEach(x => { if (x !== s) { x.el.classList.remove('on'); const vv = x.el.querySelector('video'); if (vv) vv.pause(); } });
    if (reiniciar) { s.el.classList.remove('on'); void s.el.offsetWidth; }
    s.el.classList.add('on');
    if (s.el.atualizar) { s.el.atualizar(); setTimeout(() => escalarWidget(s.el), 30); }
    const v = s.el.querySelector('video');
    if (s.m.tipo === 'direto') { if (s.el.ligar) s.el.ligar(); this.t = setTimeout(() => this.proximo(), (s.m.duracao || 600) * 1000); return; }
    if (v) {
      if (reiniciar) v.currentTime = 0;
      v.play().catch(() => {});
      v.onended = () => this.proximo();
      this.t = setTimeout(() => this.proximo(), 10 * 60e3); // segurança se o vídeo falhar
    } else this.t = setTimeout(() => this.proximo(), (s.m.duracao || 10) * 1000);
  }
  parar() { clearTimeout(this.t); this.slides.forEach(s => { const vv = s.el.querySelector('video'); if (vv) vv.pause(); }); }
}

// Texto que a TV diz. Se o balcão estiver escondido, retira-o da frase.
function textoVoz(tv, c, filaNome = '') {
  let t = tv.textoVoz || 'Senha {senha}. {balcao}.';
  if (tv.mostrarBalcao === false) t = t.replace(/[,.;:]?\s*(dirija-se( ao)?|ao|no)?\s*\{balcao\}\s*/gi, ' ').replace(/\s+([.,])/g, '$1');
  return t.replace(/\{senha\}/g, codigoFalado(c.codigo)).replace(/\{balcao\}/g, c.balcaoNome || '').replace(/\{fila\}/g, filaNome).replace(/\s{2,}/g, ' ').trim();
}

// ---------------------------------------------------------------- Widgets (conteúdos dinâmicos)
// Código propositadamente simples (sem ?., ??, grid) para correr nos browsers antigos das TVs.
const TEMPO_WMO = { 0: ['☀️', 'Céu limpo'], 1: ['🌤️', 'Pouco nublado'], 2: ['⛅', 'Parcialmente nublado'], 3: ['☁️', 'Nublado'], 45: ['🌫️', 'Nevoeiro'], 48: ['🌫️', 'Nevoeiro'],
  51: ['🌦️', 'Chuvisco'], 53: ['🌦️', 'Chuvisco'], 55: ['🌦️', 'Chuvisco'], 56: ['🌧️', 'Chuvisco gelado'], 57: ['🌧️', 'Chuvisco gelado'], 61: ['🌧️', 'Chuva fraca'], 63: ['🌧️', 'Chuva'], 65: ['🌧️', 'Chuva forte'],
  66: ['🌧️', 'Chuva gelada'], 67: ['🌧️', 'Chuva gelada'], 71: ['🌨️', 'Neve fraca'], 73: ['🌨️', 'Neve'], 75: ['❄️', 'Neve forte'], 77: ['🌨️', 'Neve'], 80: ['🌦️', 'Aguaceiros'], 81: ['🌧️', 'Aguaceiros'],
  82: ['⛈️', 'Aguaceiros fortes'], 85: ['🌨️', 'Aguaceiros de neve'], 86: ['🌨️', 'Aguaceiros de neve'], 95: ['⛈️', 'Trovoada'], 96: ['⛈️', 'Trovoada com granizo'], 99: ['⛈️', 'Trovoada com granizo'] };
const tempoDe = c => TEMPO_WMO[c] || ['🌡️', ''];
const REDES = { instagram: ['Instagram', '📸'], facebook: ['Facebook', '👍'], tiktok: ['TikTok', '🎵'], site: ['Website', '🌐'], google: ['Avalie-nos no Google', '⭐'] };
const DIAS_LONGOS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const TIPOS_WIDGET = {
  tempo: ['🌤️', 'Meteorologia', 'Tempo atual e próximos dias de qualquer localidade'],
  noticias: ['📰', 'Notícias', 'Últimas notícias de um jornal (RSS), sempre atualizadas'],
  menu: ['🍽️', 'Menu / Preços', 'Menu do dia, lista de preços ou serviços'],
  anuncio: ['📣', 'Anúncio', 'Promoção ou aviso com as cores da marca'],
  contagem: ['⏳', 'Contagem decrescente', 'Até uma data: promoção, inauguração, evento'],
  social: ['📱', 'Redes sociais', 'QR code para Instagram, Facebook, site ou avaliações'],
  horario: ['🕐', 'Horário', 'Horário de funcionamento com o dia de hoje destacado'],
};
function htmlWidget(w, d) {
  const e = esc;
  if (w.tipo === 'anuncio') return `<div class="wa">${w.etiqueta ? `<span class="etq">${e(w.etiqueta)}</span>` : ''}${w.emoji ? `<div class="emo">${e(w.emoji)}</div>` : ''}
    <h1>${e(w.titulo || 'Título do anúncio')}</h1>${w.texto ? `<p>${e(w.texto)}</p>` : ''}${w.preco ? `<div class="preco">${e(w.preco)}</div>` : ''}</div>`;
  if (w.tipo === 'menu') {
    const it = w.itens || [], duas = it.length > 6;
    return `<div class="cab"><h1>${e(w.titulo || 'Menu do dia')}</h1>${w.subtitulo ? `<p>${e(w.subtitulo)}</p>` : ''}</div>
      <div class="itens ${duas ? 'duas' : ''}">${it.map(i => `<div class="it ${i.destaque ? 'dst' : ''}"><div class="l"><b>${i.destaque ? '★ ' : ''}${e(i.nome)}</b><span class="pt"></span><b class="pr">${e(i.preco)}</b></div>${i.desc ? `<small>${e(i.desc)}</small>` : ''}</div>`).join('')}</div>
      ${w.rodape ? `<div class="rod">${e(w.rodape)}</div>` : ''}`;
  }
  if (w.tipo === 'contagem') {
    const alvo = w.alvo ? new Date(w.alvo).getTime() : 0, falta = Math.max(0, alvo - Date.now());
    if (!alvo) return `<h1>${e(w.titulo || 'Contagem decrescente')}</h1><p>Defina a data no backoffice</p>`;
    if (!falta) return `<h1>${e(w.titulo)}</h1><div class="fim">${e(w.fim || 'Chegou o dia! 🎉')}</div>`;
    const s = Math.floor(falta / 1000), un = [[Math.floor(s / 86400), 'dias'], [Math.floor(s / 3600) % 24, 'horas'], [Math.floor(s / 60) % 60, 'min'], [s % 60, 'seg']];
    return `<h1>${e(w.titulo || 'Faltam')}</h1><div class="cx">${un.map(u => `<div><b>${u[0] < 10 ? '0' + u[0] : u[0]}</b><span>${u[1]}</span></div>`).join('')}</div>
      <p>${new Date(alvo).toLocaleDateString('pt-PT', { weekday: 'long', day: 'numeric', month: 'long' })} · ${new Date(alvo).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' })}</p>`;
  }
  if (w.tipo === 'social') {
    const r = REDES[w.rede] || REDES.instagram;
    const link = w.url || (w.rede === 'instagram' && w.utilizador ? 'https://instagram.com/' + w.utilizador.replace('@', '') : '');
    return `<div class="txt"><div class="rede">${r[1]} ${e(r[0])}</div><h1>${e(w.utilizador || '@asuaempresa')}</h1><p>${e(w.texto || 'Siga-nos e acompanhe as novidades!')}</p><div class="dica">Aponte a câmara do telemóvel →</div></div>
      <div class="qr">${link ? `<img src="/qr.svg?d=${encodeURIComponent(link)}" alt="">` : ''}</div>`;
  }
  if (w.tipo === 'horario') {
    const hojeNome = DIAS_LONGOS[new Date().getDay()];
    return `<h1>${e(w.titulo || 'Horário de funcionamento')}</h1><div class="linhas">${(w.linhas || []).map(l => {
      const ehHoje = l.dia.toLowerCase().indexOf(hojeNome) >= 0;
      return `<div class="ln ${ehHoje ? 'hoje' : ''}"><span>${e(l.dia)}${ehHoje ? ' <i>hoje</i>' : ''}</span><b>${e(l.horas)}</b></div>`; }).join('')}</div>${w.nota ? `<p class="nota">${e(w.nota)}</p>` : ''}`;
  }
  if (w.tipo === 'tempo') {
    if (!d || !d.atual) return `<div class="espera">🌤️<p>${d && d.erro ? e(d.erro) : 'A obter a meteorologia…'}</p></div>`;
    const a = tempoDe(d.atual.codigo);
    return `<div class="wt-agora"><div class="loc">📍 ${e((w.local || w.cidade || '').split(',')[0])}</div><div class="lin"><span class="ico">${a[0]}</span><b>${Math.round(d.atual.temp)}°</b></div>
      <div class="desc">${a[1]}</div><div class="ext">💨 ${Math.round(d.atual.vento)} km/h · 💧 ${Math.round(d.atual.humidade)}%</div></div>
      <div class="dias">${d.dias.slice(0, 4).map((x, i) => { const t = tempoDe(x.codigo), dt = new Date(x.dia + 'T12:00');
        return `<div class="dia"><span>${i === 0 ? 'Hoje' : dt.toLocaleDateString('pt-PT', { weekday: 'short' }).replace('.', '')}</span><i>${t[0]}</i><b>${Math.round(x.max)}°</b><small>${Math.round(x.min)}°</small>${x.chuva ? `<em>☔ ${x.chuva}%</em>` : ''}</div>`; }).join('')}</div>`;
  }
  if (w.tipo === 'noticias') {
    if (!d || !d.itens) return `<div class="espera">📰<p>${d && d.erro ? e(d.erro) : 'A obter notícias…'}</p></div>`;
    const it = d.itens.slice(0, w.quantas || 5);
    return `<div class="cab"><span class="ao">● ÚLTIMAS NOTÍCIAS</span><span class="fonte">${e(w.nomeFonte || d.fonte || '')}</span></div>
      <div class="lista">${it.map((n, i) => `<div class="nt ${i === 0 ? 'on' : ''}"><b>${e(n.titulo)}</b>${n.data ? `<span>${e(horaNoticia(n.data))}</span>` : ''}</div>`).join('')}</div>`;
  }
  return '';
}
function horaNoticia(s) { const d = new Date(s); return isNaN(d) ? '' : d.toLocaleString('pt-PT', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }); }
// Tamanho de letra proporcional ao espaço (funciona do ecrã inteiro à miniatura)
function escalarWidget(el) {
  const wg = el.querySelector('.wg'); if (!wg) return;
  const w = el.clientWidth || el.offsetWidth, h = el.clientHeight || el.offsetHeight; if (!w || !h) return;
  wg.style.fontSize = Math.max(2, Math.min(w / 64, h / 40)) + 'px';
}
function montarWidget(el, m) {
  const w = m.widget || {};
  el.classList.add('widget');
  el.innerHTML = `<div class="wg wg-${w.tipo} t-${w.tema || 'marca'}"></div>`;
  const alvo = el.firstChild;
  let dados = null, ultimo = 0, rodaN = 0;
  const pintar = () => { alvo.innerHTML = htmlWidget(w, dados); escalarWidget(el); };
  el.atualizar = forcar => {
    if (w.tipo !== 'tempo' && w.tipo !== 'noticias') return;
    if (m.id === '__prev') return;
    if (!forcar && Date.now() - ultimo < 5 * 60e3) return; ultimo = Date.now();
    fetch(`/api/loja/${encodeURIComponent(LOJA)}/widget/${encodeURIComponent(m.id)}`).then(r => r.json()).then(d => { dados = d; pintar(); }).catch(() => {});
  };
  pintar(); el.atualizar(true);
  // Contagem ao segundo; notícias com destaque rotativo
  if (w.tipo === 'contagem' || w.tipo === 'noticias') {
    const t = setInterval(() => {
      if (!document.body.contains(el)) return clearInterval(t);
      if (!el.classList.contains('on') && !el.closest('.thumb, .cont-item')) return;
      if (w.tipo === 'contagem') pintar();
      else { const ns = alvo.querySelectorAll('.nt'); if (ns.length) { rodaN = (rodaN + 1) % ns.length; [].forEach.call(ns, (n, i) => n.classList.toggle('on', i === rodaN)); } }
    }, w.tipo === 'contagem' ? 1000 : 6000);
  }
  setTimeout(() => escalarWidget(el), 50);
}
window.addEventListener('resize', () => { [].forEach.call(document.querySelectorAll('.slide.widget'), escalarWidget); });

// ---- Mesas (restaurantes): pergunta "Quantas pessoas?" antes de tirar a senha
function escolherPessoas(fila, opc = {}) {
  return new Promise(resolve => {
    const max = fila.maxPessoas || 10, el = document.createElement('div');
    el.className = 'pessoas-ov' + (opc.grande ? ' grande' : '');
    el.style.setProperty('--c', fila.cor || '#0f766e');
    el.innerHTML = `<div class="pessoas-box"><div class="pessoas-t">${esc(fila.nome)}</div><h2>Quantas pessoas são?</h2>
      <div class="pessoas-g">${Array.from({ length: max }, (_, i) => `<button data-n="${i + 1}">${i + 1}</button>`).join('')}</div>
      <button class="pessoas-x">Cancelar</button></div>`;
    const fim = v => { el.remove(); clearTimeout(t); resolve(v); };
    el.onclick = ev => { const b = ev.target.closest('[data-n]'); if (b) fim(+b.dataset.n); else if (ev.target.closest('.pessoas-x') || ev.target === el) fim(null); };
    const t = setTimeout(() => fim(null), (opc.timeout || 30) * 1000);
    document.body.appendChild(el);
  });
}
const textoPessoas = n => n ? `Mesa para ${n} ${n === 1 ? 'pessoa' : 'pessoas'}` : '';

// ---- Efeitos modernos partilhados
// Fundo ambiente animado (manchas de cor da marca)
function fundoAmbiente(alvo = document.body) {
  if (document.querySelector('.ambiente')) return;
  const d = document.createElement('div'); d.className = 'ambiente'; d.innerHTML = '<i></i><i></i><i></i>'; alvo.prepend(d);
}
// Ondulação no ponto onde se toca (para elementos com a classe .tocavel)
document.addEventListener('pointerdown', ev => {
  const el = ev.target.closest && ev.target.closest('.tocavel'); if (!el || el.disabled) return;
  const r = el.getBoundingClientRect(), t = Math.max(r.width, r.height) * 2.2, o = document.createElement('span');
  o.className = 'vz-onda'; o.style.cssText = `width:${t}px;height:${t}px;left:${ev.clientX - r.left - t / 2}px;top:${ev.clientY - r.top - t / 2}px`;
  el.appendChild(o); setTimeout(() => o.remove(), 650);
}, { passive: true });
