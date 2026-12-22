// Simulador de carga do Vez: simula um dia de movimento numa loja (kiosks a tirar senhas, balcões a chamar,
// TVs ligadas em tempo real e telemóveis a acompanhar a senha) e mede tempos de resposta e erros.
//
// Uso:
//   node simulador.js --url http://localhost:3000 --loja demo --pass demo1234
//   node simulador.js --url https://vez.suaempresa.pt --loja cliente1 --pass ... --minutos 30 --senhas-hora 400 --balcoes 4 --tvs 12
//
// Opções (todas opcionais):
//   --url            servidor a testar                         (http://localhost:3000)
//   --loja           identificador da loja                     (demo)
//   --user / --pass  utilizador fornecedor do backoffice       (admin / demo1234)
//   --minutos        duração do teste                          (5)
//   --senhas-hora    ritmo de senhas, como numa hora de ponta  (300)
//   --balcoes        balcões a atender ao mesmo tempo          (3)
//   --tvs            TVs ligadas em tempo real                 (10)
//   --telemoveis     % de senhas acompanhadas no telemóvel     (40)
//   --atendimento    tempo médio de atendimento em segundos    (40)
// Atenção: cria senhas a sério na loja indicada. Use uma loja de testes (ou "Apagar senhas de hoje" no fim).
const http = require('http'), https = require('https');

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const URL_ = arg('url', 'http://localhost:3000').replace(/\/$/, ''), LOJA = arg('loja', 'demo');
const MIN = +arg('minutos', 5), PH = +arg('senhas-hora', 300), NB = +arg('balcoes', 3), NTV = +arg('tvs', 10);
const PTEL = +arg('telemoveis', 40) / 100, ATEND = +arg('atendimento', 40);
let cookie = '';
const met = {}; // ação -> { t: [ms], erros, ultimoErro }
const reg = (a, ms, erro) => { const m = met[a] = met[a] || { t: [], erros: 0 }; if (erro) { m.erros++; m.ultimoErro = erro; } else m.t.push(ms); };
const esperar = ms => new Promise(r => setTimeout(r, ms));
const aleat = (a, b) => a + Math.random() * (b - a);
const exp = media => -Math.log(1 - Math.random()) * media; // intervalos aleatórios realistas (Poisson)

async function pedir(acao, caminho, corpo) {
  const t0 = performance.now();
  try {
    const r = await fetch(URL_ + caminho, { method: corpo ? 'POST' : 'GET', headers: { 'content-type': 'application/json', cookie }, body: corpo && JSON.stringify(corpo), signal: AbortSignal.timeout(15000) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { reg(acao, 0, `${r.status} ${d.erro || ''}`); return null; }
    reg(acao, performance.now() - t0); return d;
  } catch (e) { reg(acao, 0, e.name === 'TimeoutError' ? 'sem resposta em 15 s' : e.message); return null; }
}

// TV: ligação em tempo real (SSE); mede quanto tempo cada chamada demora a chegar ao ecrã
const chamadasEnviadas = new Map(); let tvsLigadas = 0, eventosTv = 0;
function ligarTv(n) {
  const u = new URL(`${URL_}/api/loja/${LOJA}/eventos?tv=1&preview=1`), mod = u.protocol === 'https:' ? https : http;
  const req = mod.get(u, { headers: { cookie } }, res => {
    if (res.statusCode !== 200) { reg('tv: ligar', 0, 'HTTP ' + res.statusCode); return; }
    tvsLigadas++; let buf = '';
    res.on('data', c => {
      buf += c; let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const bloco = buf.slice(0, i); buf = buf.slice(i + 2); eventosTv++;
        if (/^event: chamada/m.test(bloco)) {
          try { const d = JSON.parse(bloco.split('\n').find(l => l.startsWith('data: ')).slice(6)); const t = chamadasEnviadas.get(d.codigo); if (t && n === 0) reg('tv: chamada chega ao ecrã', performance.now() - t); } catch {}
        }
      }
    });
    res.on('close', () => { tvsLigadas--; if (!fim) setTimeout(() => ligarTv(n), 2000); });
  });
  req.on('error', e => { reg('tv: ligar', 0, e.message); if (!fim) setTimeout(() => ligarTv(n), 3000); });
  tvs.push(req);
}
const tvs = []; let fim = false, emitidas = 0, atendidas = 0, tvsNoFim = null;

async function kiosk(filas) {
  while (!fim) {
    await esperar(exp(3600e3 / PH));
    const f = filas[Math.floor(Math.random() * filas.length)];
    const s = await pedir('kiosk: tirar senha', `/api/loja/${LOJA}/senha`, { fila: f.id, pessoas: f.modoMesa ? Math.ceil(aleat(1, 6)) : undefined });
    if (!s) continue; emitidas++;
    if (Math.random() < PTEL) telemovel(s.id);
  }
}
async function telemovel(id) { // acompanha a senha como a página do telemóvel faria
  for (let i = 0; i < 40 && !fim; i++) {
    const s = await pedir('telemóvel: ver senha', `/api/senha/${id}`); if (!s || !['espera', 'chamada'].includes(s.estado)) return;
    await esperar(aleat(4000, 8000));
  }
}
async function balcao(id) {
  while (!fim) {
    const t0 = performance.now();
    const s = await pedir('balcão: chamar seguinte', `/api/loja/${LOJA}/chamar`, { balcao: id });
    if (!s || !s.codigo) { await esperar(aleat(2000, 5000)); continue; }
    chamadasEnviadas.set(s.codigo, t0);
    await esperar(exp(ATEND * 1000));
    await pedir('balcão: terminar', `/api/loja/${LOJA}/terminar`, { balcao: id }); atendidas++;
  }
}
const pct = (a, p) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
function relatorio(final) {
  const linhas = Object.entries(met).map(([a, m]) => [a, m.t.length, m.erros, Math.round(pct(m.t, .5)), Math.round(pct(m.t, .95)), Math.round(Math.max(0, ...m.t))]);
  console.log(`\n${final ? '══ RESULTADO FINAL' : '── ponto de situação'} · ${emitidas} senhas emitidas · ${atendidas} atendidas · ${tvsNoFim ?? tvsLigadas}/${NTV} TVs ligadas · ${eventosTv} atualizações enviadas às TVs`);
  console.log('ação'.padEnd(30) + 'pedidos'.padStart(9) + 'erros'.padStart(7) + 'mediana'.padStart(10) + '95%'.padStart(8) + 'máx'.padStart(8) + '   (ms)');
  linhas.forEach(l => console.log(String(l[0]).padEnd(30) + String(l[1]).padStart(9) + String(l[2]).padStart(7) + String(l[3]).padStart(10) + String(l[4]).padStart(8) + String(l[5]).padStart(8)));
  if (final) {
    const erros = linhas.reduce((t, l) => t + l[2], 0), total = linhas.reduce((t, l) => t + l[1] + l[2], 0), p95 = Math.max(0, ...linhas.filter(l => !l[0].startsWith('tv:')).map(l => l[4]));
    Object.entries(met).filter(([, m]) => m.erros).forEach(([a, m]) => console.log(`  ⚠ ${a}: último erro → ${m.ultimoErro}`));
    const ok = erros / Math.max(1, total) < .005 && p95 < 500 && tvsNoFim >= NTV;
    console.log(ok ? `\n✅ APROVADO: ${(100 * erros / Math.max(1, total)).toFixed(2)}% erros, 95% dos pedidos abaixo de ${p95} ms, todas as TVs ligadas.`
      : `\n❌ REPROVADO: ${(100 * erros / Math.max(1, total)).toFixed(2)}% erros (máx. 0,5%), 95% abaixo de ${p95} ms (máx. 500), ${tvsNoFim}/${NTV} TVs ligadas.`);
  }
}

(async () => {
  console.log(`Simulador Vez → ${URL_} · loja "${LOJA}" · ${MIN} min · ${PH} senhas/hora · ${NB} balcões · ${NTV} TVs · ${Math.round(PTEL * 100)}% no telemóvel`);
  const r = await fetch(URL_ + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ utilizador: arg('user', 'admin'), password: arg('pass', 'demo1234') }) });
  if (!r.ok) { console.log('Não consegui entrar: ' + ((await r.json().catch(() => ({}))).erro || r.status)); process.exit(1); }
  cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  const e = await (await fetch(`${URL_}/api/loja/${LOJA}`, { headers: { cookie } })).json();
  if (!e.filas) { console.log('Loja não encontrada: ' + LOJA); process.exit(1); }
  const filas = e.filas.filter(f => f.ativa !== false && !f.indisponivel), balcoes = e.balcoes.slice(0, NB);
  if (!filas.length) { console.log('A loja não tem filas disponíveis (fechada ou fora de horário?)'); process.exit(1); }
  if (balcoes.length < NB) console.log(`(a loja só tem ${balcoes.length} balcões: uso esses)`);
  for (let i = 0; i < NTV; i++) { ligarTv(i); await esperar(50); }
  balcoes.forEach(b => { pedir('balcão: retomar', `/api/loja/${LOJA}/pausa`, { balcao: b.id, pausa: false }); balcao(b.id); });
  kiosk(filas);
  const intervalo = setInterval(() => relatorio(false), 30000);
  await esperar(MIN * 60e3);
  tvsNoFim = tvsLigadas; fim = true; clearInterval(intervalo); tvs.forEach(t => t.destroy());
  await esperar(500); relatorio(true); process.exit(0);
})();
