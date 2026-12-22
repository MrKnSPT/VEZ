// Vez — Gestão inteligente de filas
// Servidor sem dependências externas (Node.js >= 18). Tempo real via Server-Sent Events.

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const QRCode = require('./lib/qrcode');
const QRLevel = require('./lib/qrcode/QRErrorCorrectLevel');

const PORT = +process.env.PORT || 3000;
// VEZ_DADOS: pasta dos dados (usada pela app Windows para as atualizações não apagarem nada)
const DADOS_DIR = process.env.VEZ_DADOS ? path.resolve(process.env.VEZ_DADOS) : __dirname;
fs.mkdirSync(DADOS_DIR, { recursive: true });
const DATA_FILE = path.join(DADOS_DIR, 'data.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const MEDIA_DIR = process.env.VEZ_DADOS ? path.join(DADOS_DIR, 'media') : path.join(PUBLIC_DIR, 'media');
// Modo loja: servidor instalado no PC do kiosk (uma só loja, sem lojas de demonstração)
const MODO_LOJA = process.env.VEZ_MODO_LOJA === '1';
const LICENCA_URL = String(process.env.VEZ_LICENCA_URL || '').replace(/\/+$/, '');
fs.mkdirSync(MEDIA_DIR, { recursive: true });

// Endereço que os telemóveis usam (QR codes). Em produção: PUBLIC_URL=https://vez.empresa.pt
function urlPublica() {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  for (const lista of Object.values(os.networkInterfaces()))
    for (const i of lista || []) if (i.family === 'IPv4' && !i.internal) return `http://${i.address}:${PORT}`;
  return `http://localhost:${PORT}`;
}

// ---------------------------------------------------------------- dados
// Normaliza um conteúdo de TV (imagem/vídeo) — garante todos os campos
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
function normMedia(m) {
  const ehWidget = m.tipo === 'widget', ehDireto = m.tipo === 'direto';
  const url = ehDireto ? (/^https?:\/\/\S+$/i.test(m.url || '') ? String(m.url).slice(0, 500) : '') : String(m.url || '');
  return {
    ...(ehWidget ? { widget: normWidget(m.widget || {}) } : {}),
    ...(ehDireto ? { som: !!m.som } : {}),
    id: m.id || crypto.randomBytes(6).toString('hex'),
    url: ehWidget ? '' : url, nome: String(m.nome || (ehWidget ? 'Widget' : ehDireto ? 'Emissão em direto' : path.basename(url))).slice(0, 120),
    tipo: m.tipo || (/\.(mp4|webm)$/i.test(url) ? 'video' : 'imagem'),
    duracao: Math.min(ehDireto ? 86400 : 300, Math.max(3, +m.duracao || (ehDireto ? 600 : 10))),
    ajuste: ['preencher', 'ajustar'].includes(m.ajuste) ? m.ajuste : 'esticar',
    ativo: m.ativo !== false,
    de: HORA.test(m.de) ? m.de : '', ate: HORA.test(m.ate) ? m.ate : '',
    dias: Array.isArray(m.dias) ? [...new Set(m.dias.map(Number).filter(d => d >= 0 && d <= 6))] : [],
    largura: +m.largura || 0, altura: +m.altura || 0, bytes: +m.bytes || 0,
  };
}
// Regras de chamada
function normChamada(c = {}) {
  return {
    modo: ['chegada', 'prioridade', 'proporcao'].includes(c.modo) ? c.modo : 'prioridade',
    prioridadeSempre: c.prioridadeSempre !== false, // (antigo) usado só para migrar para "primeiro"
    // Regra personalizada: filas chamadas sempre primeiro (por esta ordem) e depois uma sequência que se repete
    primeiro: Array.isArray(c.primeiro) ? [...new Set(c.primeiro.map(String))] : null,
    sequencia: Array.isArray(c.sequencia) ? c.sequencia.map(x => ({ fila: String(x.fila || ''), n: Math.min(20, Math.max(1, Math.round(+x.n || 1))) })).filter(x => x.fila).slice(0, 30) : null,
    // No tablet, o funcionário pode escolher que fila ou que senha chamar
    escolhaBalcao: c.escolhaBalcao !== false,
    maxEsperaMin: Math.min(240, Math.max(0, Math.round(+c.maxEsperaMin || 0))),
  };
}
// Aspeto e opções do kiosk
const TITULO_KIOSK = 'Olá! 👋\nEm que podemos ajudar?', SUB_KIOSK = 'Toque no serviço pretendido para tirar a sua senha.';
function normKiosk(k = {}) {
  const n = (v, min, max, d) => (Number.isFinite(+v) && v !== '' && v !== null ? Math.min(max, Math.max(min, Math.round(+v))) : d);
  const cor = (v, d) => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : d);
  return {
    mostrarEspera: k.mostrarEspera !== false, mostrarTempo: k.mostrarTempo !== false,
    fundo: ['marca', 'cor', 'imagem'].includes(k.fundo) ? k.fundo : 'marca',
    corFundo: cor(k.corFundo, '#0b0f18'),
    imagem: typeof k.imagem === 'string' && k.imagem.startsWith('/media/') ? k.imagem : '',
    escurecer: n(k.escurecer, 0, 90, 45), desfocar: n(k.desfocar, 0, 20, 0),
    tema: k.tema === 'claro' ? 'claro' : 'escuro',
    titulo: typeof k.titulo === 'string' ? k.titulo.slice(0, 120) : TITULO_KIOSK,
    subtitulo: typeof k.subtitulo === 'string' ? k.subtitulo.slice(0, 160) : SUB_KIOSK,
    botoes: ['vidro', 'solido', 'claro', 'contorno'].includes(k.botoes) ? k.botoes : 'vidro',
    tamanho: ['compacto', 'normal', 'grande'].includes(k.tamanho) ? k.tamanho : 'normal',
    colunas: ['auto', '1', '2', '3'].includes(String(k.colunas)) ? String(k.colunas) : 'auto',
    alinhar: k.alinhar === 'centro' ? 'centro' : 'esquerda',
    mostrarLogo: k.mostrarLogo !== false, mostrarNome: k.mostrarNome !== false, mostrarRelogio: k.mostrarRelogio !== false,
    mostrarDescricao: k.mostrarDescricao !== false, mostrarRodape: k.mostrarRodape !== false,
    layouts: { v: normLayout(k.layouts?.v, k, 'v'), h: normLayout(k.layouts?.h, k, 'h') },
  };
}
// Disposição livre do kiosk (editor arrastar e largar). Posições e tamanhos em % do ecrã;
// tamanho de letra em % da altura do ecrã. Uma disposição para kiosk vertical (v) e outra para horizontal (h).
const TIPOS_EL = ['logo', 'nome', 'relogio', 'texto', 'imagem', 'servicos', 'rodape'];
function elementosPadrao(k, ori) {
  const v = ori === 'v', L = k.alinhar === 'centro' ? 'centro' : 'esquerda';
  return [
    { id: 'logo', tipo: 'logo', x: 4, y: v ? 2.2 : 3.5, w: v ? 16 : 10, h: v ? 5 : 8, visivel: k.mostrarLogo !== false },
    { id: 'nome', tipo: 'nome', x: v ? 21 : 15, y: v ? 3 : 5, w: v ? 52 : 55, h: v ? 3.4 : 6, tam: v ? 1.4 : 2.4, peso: 700, alinhar: 'esquerda', visivel: k.mostrarNome !== false },
    { id: 'relogio', tipo: 'relogio', x: v ? 74 : 80, y: v ? 3 : 5, w: v ? 22 : 16, h: v ? 3.4 : 6, tam: v ? 1.4 : 2.4, peso: 600, alinhar: 'direita', visivel: k.mostrarRelogio !== false },
    { id: 'titulo', tipo: 'texto', texto: typeof k.titulo === 'string' ? k.titulo : TITULO_KIOSK, x: 5, y: v ? 8.5 : 15, w: 90, h: v ? 9 : 16, tam: v ? 3.4 : 6, peso: 800, alinhar: L },
    { id: 'subtitulo', tipo: 'texto', texto: typeof k.subtitulo === 'string' ? k.subtitulo : SUB_KIOSK, x: 5, y: v ? 18 : 32, w: 90, h: v ? 2.6 : 5, tam: v ? 1.35 : 2.3, peso: 400, alinhar: L, opacidade: 75 },
    { id: 'servicos', tipo: 'servicos', x: 5, y: v ? 23 : 40, w: 90, h: v ? 70 : 52, tam: 100, colunas: k.colunas || 'auto', alinhar: L },
    { id: 'rodape', tipo: 'rodape', x: 5, y: v ? 96 : 94, w: 90, h: v ? 2 : 4, tam: v ? 0.8 : 1.4, alinhar: 'centro', opacidade: 55, visivel: k.mostrarRodape !== false },
  ];
}
function normElemento(e = {}, i) {
  const f = (v, min, max, d) => (Number.isFinite(+v) && v !== '' && v !== null ? Math.min(max, Math.max(min, Math.round(+v * 10) / 10)) : d);
  const tipo = TIPOS_EL.includes(e.tipo) ? e.tipo : 'texto';
  return {
    id: String(e.id || `el${i}`).replace(/[^\w-]/g, '').slice(0, 24) || `el${i}`, tipo,
    x: f(e.x, -50, 150, 10), y: f(e.y, -50, 150, 10), w: f(e.w, 1, 200, 30), h: f(e.h, 0.5, 200, 10),
    visivel: e.visivel !== false, tam: f(e.tam, 0.2, tipo === 'servicos' ? 250 : 30, tipo === 'servicos' ? 100 : 2),
    peso: [300, 400, 600, 700, 800, 900].includes(+e.peso) ? +e.peso : 400,
    alinhar: ['esquerda', 'centro', 'direita'].includes(e.alinhar) ? e.alinhar : 'esquerda',
    cor: /^#[0-9a-f]{6}$/i.test(e.cor || '') ? e.cor : '', opacidade: f(e.opacidade, 5, 100, 100),
    texto: typeof e.texto === 'string' ? e.texto.slice(0, 300) : '',
    url: typeof e.url === 'string' && e.url.startsWith('/media/') ? e.url : '',
    ajuste: e.ajuste === 'cover' ? 'cover' : 'contain', raio: f(e.raio, 0, 50, 0),
    colunas: ['auto', '1', '2', '3', '4'].includes(String(e.colunas)) ? String(e.colunas) : 'auto',
  };
}
const normLayout = (l, k, ori) => (Array.isArray(l) && l.length ? l.slice(0, 40).map(normElemento) : elementosPadrao(k, ori).map(normElemento));
// Perfil de uma TV (cada loja pode ter várias)
const bool = (v, d) => (v === undefined ? d : !!v);
function normTv(t = {}, i = 0) {
  const n = (v, min, max, d) => (Number.isFinite(+v) && v !== '' && v !== null ? Math.min(max, Math.max(min, Math.round(+v))) : d);
  return {
    id: String(t.id || i + 1), nome: String(t.nome || (i ? `TV ${i + 1}` : 'TV principal')).slice(0, 60),
    layout: ['dividido', 'senhas', 'conteudos', 'sinalizacao'].includes(t.layout) ? t.layout : 'dividido',
    lado: t.lado === 'esquerda' ? 'esquerda' : 'direita',
    // Ecrã na vertical: 'vertical' = a TV já está rodada nas definições; 'rodar90'/'rodar270' = o Vez roda a imagem (TVs que não rodam)
    orientacao: ['horizontal', 'vertical', 'rodar90', 'rodar270'].includes(t.orientacao) ? t.orientacao : 'horizontal',
    largura: n(t.largura, 25, 50, 36),
    tema: t.tema === 'claro' ? 'claro' : 'escuro',
    filas: Array.isArray(t.filas) ? t.filas.map(String) : [],
    conteudos: Array.isArray(t.conteudos) ? t.conteudos.map(String) : null, // null = todos
    mostrarLista: bool(t.mostrarLista, true), nLista: n(t.nLista, 1, 8, 4),
    mostrarFilas: bool(t.mostrarFilas, true), mostrarPessoas: bool(t.mostrarPessoas, true), mostrarEspera: bool(t.mostrarEspera, true),
    mostrarQr: bool(t.mostrarQr, true), mostrarRelogio: bool(t.mostrarRelogio, true),
    mostrarMensagem: bool(t.mostrarMensagem, true), mostrarMarca: bool(t.mostrarMarca, true),
    mostrarBalcao: bool(t.mostrarBalcao, true),
    destaque: bool(t.destaque, true), destaqueSeg: n(t.destaqueSeg, 2, 20, 6),
    som: bool(t.som, true), voz: bool(t.voz, true), repetirVoz: n(t.repetirVoz, 1, 3, 1),
    textoVoz: String(t.textoVoz ?? 'Senha {senha}. {balcao}.').slice(0, 160),
    vozTipo: t.vozTipo === 'aparelho' ? 'aparelho' : 'online',
    // Vários conteúdos ao mesmo tempo: faixa de texto/notícias em baixo e um "canto" com meteorologia, relógio ou QR
    faixa: { tipo: ['nenhuma', 'mensagem', 'noticias', 'ambos'].includes(t.faixa?.tipo) ? t.faixa.tipo : (t.mostrarMensagem === false ? 'nenhuma' : 'mensagem'),
      fonte: /^https?:\/\//.test(t.faixa?.fonte || '') ? String(t.faixa.fonte).slice(0, 300) : 'https://www.rtp.pt/noticias/rss' },
    canto: { tipo: ['nenhum', 'tempo', 'relogio', 'qr', 'logo'].includes(t.canto?.tipo) ? t.canto.tipo : 'nenhum',
      posicao: ['sup-dir', 'sup-esq', 'inf-dir', 'inf-esq'].includes(t.canto?.posicao) ? t.canto.posicao : 'sup-dir', cidade: String(t.canto?.cidade || '').slice(0, 60) },
    ajusteImagens: ['esticar', 'preencher', 'inteira', 'cada'].includes(t.ajusteImagens) ? t.ajusteImagens : 'esticar', vozGenero: ['feminina', 'masculina'].includes(t.vozGenero) ? t.vozGenero : 'feminina',
    vozVelocidade: n(t.vozVelocidade, 70, 120, 92),
    tituloAtual: String(t.tituloAtual ?? 'A atender').slice(0, 40),
    tituloLista: String(t.tituloLista ?? 'Chamadas anteriores').slice(0, 40),
  };
}
// ================================================================ OPERAÇÃO
// Horários, mensagem urgente, alertas, auditoria, versões (desfazer), relatórios, email, contratos e testes grátis
const FUSO = () => db.config.fuso || 'Europe/Lisbon';
function agoraLocal(t = Date.now()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: FUSO(), weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(t)).map(x => [x.type, x.value]));
  return { dia: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), min: +p.hour * 60 + +p.minute, data: `${p.year}-${p.month}-${p.day}` };
}
const hm = s => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '')); return m ? Math.min(1439, +m[1] * 60 + +m[2]) : null; };
const dentroHorario = (min, de, ate) => (de == null || ate == null || de === ate) ? true : de < ate ? (min >= de && min < ate) : (min >= de || min < ate);
const DIAS_PT = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const horaOk = (v, d) => (hm(v) != null ? String(v).padStart(5, '0') : d);
function normHorario(h = {}) {
  const dias = Array.from({ length: 7 }, (_, i) => { const d = (Array.isArray(h.dias) ? h.dias[i] : null) || {};
    return { aberto: d.aberto === undefined ? i !== 0 : !!d.aberto, de: horaOk(d.de, '09:00'), ate: horaOk(d.ate, '20:00') }; });
  return { ativo: !!h.ativo, dias, foraTv: ['conteudos', 'desligar', 'normal'].includes(h.foraTv) ? h.foraTv : 'conteudos',
    mensagem: typeof h.mensagem === 'string' ? h.mensagem.slice(0, 160) : 'Estamos fechados. Até já!' };
}
function lojaAberta(loja, t) {
  const h = loja.horario; if (!h || !h.ativo) return true;
  const a = agoraLocal(t), d = h.dias[a.dia], ant = h.dias[(a.dia + 6) % 7];
  if (ant.aberto && hm(ant.de) > hm(ant.ate) && a.min < hm(ant.ate)) return true; // horário que passa da meia-noite
  return d.aberto && dentroHorario(a.min, hm(d.de), hm(d.de) > hm(d.ate) ? 1440 : hm(d.ate));
}
function proximaAbertura(loja) {
  const h = loja.horario; if (!h || !h.ativo) return '';
  const a = agoraLocal();
  for (let k = 0; k < 8; k++) {
    const i = (a.dia + k) % 7, d = h.dias[i]; if (!d.aberto || (k === 0 && a.min >= hm(d.de))) continue;
    return `Abrimos ${k === 0 ? 'hoje' : k === 1 ? 'amanhã' : (i === 0 || i === 6 ? 'no ' : 'na ') + DIAS_PT[i]} às ${d.de}`;
  }
  return '';
}
function motivoFila(loja, f, hojeS) {
  if (f.foraServico) return 'Temporariamente indisponível';
  if (f.horarioDe && f.horarioAte && !dentroHorario(agoraLocal().min, hm(f.horarioDe), hm(f.horarioAte))) return `Disponível das ${f.horarioDe} às ${f.horarioAte}`;
  if (f.limiteDia > 0 && (hojeS || senhasHoje(loja.id)).filter(s => (s.origem || s.fila) === f.id).length >= f.limiteDia) return 'Esgotado por hoje';
  return null;
}
const urgenteAtivo = l => (l.urgente && l.urgente.texto && (!l.urgente.ate || l.urgente.ate > Date.now()) ? l.urgente : null);
function normAlertasLoja(a = {}) {
  const n = (v, max) => Math.min(max, Math.max(0, Math.round(+v || 0)));
  return { esperaMin: n(a.esperaMin, 240), filaMax: n(a.filaMax, 500), ecras: a.ecras !== false,
    canal: ['nenhum', 'sms', 'whatsapp'].includes(a.canal) ? a.canal : 'nenhum', telefone: String(a.telefone || '').slice(0, 20), email: String(a.email || '').slice(0, 200) };
}
const dataISO = v => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '');
const precoOuNull = v => (v === null || v === undefined || v === '' ? null : Math.max(0, +v || 0));
function normContrato(c = {}) {
  const p = c.precos || {};
  return { inicio: dataISO(c.inicio), renovacao: dataISO(c.renovacao), notas: String(c.notas || '').slice(0, 500),
    precos: { tv: precoOuNull(p.tv), kiosk: precoOuNull(p.kiosk), servidor: precoOuNull(p.servidor) } };
}
function normFila(f) {
  return { ...f, horarioDe: hm(f.horarioDe) != null ? horaOk(f.horarioDe) : '', horarioAte: hm(f.horarioAte) != null ? horaOk(f.horarioAte) : '',
    limiteDia: Math.min(9999, Math.max(0, Math.round(+f.limiteDia || 0))), foraServico: !!f.foraServico, simbolos: f.simbolos !== false,
    // Fila de mesas (restaurantes): o cliente indica quantas pessoas são; a sala chama a senha que melhor cabe na mesa livre
    modoMesa: !!f.modoMesa, maxPessoas: Math.min(30, Math.max(2, Math.round(+f.maxPessoas || 10))) };
}

// ---- Mesas: grupos por tamanho e escolha da senha que melhor ocupa uma mesa livre
const grupoMesa = n => (n <= 2 ? '1-2' : n <= 4 ? '3-4' : n <= 6 ? '5-6' : '7+');
function esperaMesaHistorica(loja, filaId, pessoas) {
  const desde = diaDe(Date.now() - 28 * 864e5), g = grupoMesa(pessoas);
  const v = db.senhas.filter(x => x.loja === loja.id && x.fila === filaId && x.dia >= desde && x.chamada && x.pessoas && grupoMesa(x.pessoas) === g).map(x => (x.chamada - x.criada) / 60000).sort((a, b) => a - b);
  return v.length >= 5 ? Math.round(v[Math.floor(v.length / 2)]) : null;
}
function escolherMesa(loja, lugares, filasPermitidas) {
  const agora = Date.now(), maxMin = loja.chamada.maxEsperaMin || 30;
  const cand = senhasHoje(loja.id).filter(x => x.estado === 'espera' && x.pessoas && x.pessoas <= lugares
    && loja.filas.some(f => f.id === x.fila && f.modoMesa) && (!filasPermitidas || filasPermitidas.includes(x.fila)));
  if (!cand.length) return null;
  // 1) quem já espera há demasiado tempo e cabe na mesa (o mais antigo); 2) o grupo que ocupa mais lugares (menos lugares vazios); 3) o mais antigo
  const atrasados = cand.filter(x => agora - x.criada > maxMin * 60e3).sort((a, b) => a.criada - b.criada);
  if (atrasados.length) return atrasados[0];
  return cand.sort((a, b) => (b.pessoas - a.pessoas) || (a.criada - b.criada))[0];
}

// ---- Auditoria e versões (desfazer)
function auditar(eu, lojaId, acao, detalhe = '') {
  db.auditoria = db.auditoria || [];
  const ult = db.auditoria[0], quem = eu ? `${eu.nome} (${eu.utilizador})` : 'Sistema';
  // Gravações automáticas seguidas (ex.: editor das TVs) ficam numa só linha
  if (ult && ult.quem === quem && ult.loja === (lojaId || null) && ult.acao === acao && Date.now() - ult.data < 120e3) {
    ult.data = Date.now(); ult.detalhe = [...new Set([...String(ult.detalhe).split(', '), ...String(detalhe).split(', ')])].filter(Boolean).join(', ').slice(0, 240); return;
  }
  db.auditoria.unshift({ data: Date.now(), quem: eu ? `${eu.nome} (${eu.utilizador})` : 'Sistema', loja: lojaId || null, acao, detalhe: String(detalhe).slice(0, 240) });
  if (db.auditoria.length > 5000) db.auditoria.length = 5000;
}
const CAMPOS_VERSAO = ['vozGravada', 'nome', 'setor', 'mensagem', 'filas', 'balcoes', 'corMarca', 'logo', 'talao', 'senhaRemota', 'balcaoCliente', 'chamada', 'kiosk', 'tvs', 'media', 'horario', 'alertas', 'avisos'];
const NOMES_CAMPOS = { nome: 'Marca', setor: 'Marca', mensagem: 'Mensagem das TVs', filas: 'Filas', balcoes: 'Balcões', corMarca: 'Marca', logo: 'Logótipo', talao: 'Talão',
  senhaRemota: 'Experiência do cliente', balcaoCliente: 'Experiência do cliente', chamada: 'Regras de chamada', kiosk: 'Kiosk', tvs: 'Ecrãs TV', media: 'Conteúdos TV',
  horario: 'Horário', alertas: 'Alertas', relatorio: 'Relatórios', avisos: 'Avisos SMS/WhatsApp' };
const resumoCampos = (b, loja) => [...new Set(Object.keys(b).filter(k => !loja || JSON.stringify(b[k]) !== JSON.stringify(k === 'kiosk' ? Object.fromEntries(Object.keys(b.kiosk || {}).map(x => [x, loja.kiosk[x]])) : loja[k]))
  .map(k => NOMES_CAMPOS[k]).filter(Boolean))].join(', ');
function guardarVersao(loja, eu, resumo, forcar) {
  if (!resumo) return;
  db.versoes = db.versoes || {};
  const l = db.versoes[loja.id] = db.versoes[loja.id] || [];
  const ult = l[0];
  // Edições seguidas da mesma pessoa (ex.: a mexer no editor) ficam numa só versão: a de antes de começar
  if (!forcar && ult && ult.quem === (eu?.id || '') && Date.now() - ult.ultima < 120e3) { ult.ultima = Date.now(); ult.resumo = [...new Set([...ult.resumo.split(', '), ...resumo.split(', ')])].join(', '); return; }
  l.unshift({ id: rid(), data: Date.now(), ultima: Date.now(), quem: eu?.id || '', quemNome: eu?.nome || 'Sistema', resumo,
    dados: JSON.parse(JSON.stringify(Object.fromEntries(CAMPOS_VERSAO.map(k => [k, loja[k]])))) });
  if (l.length > 40) l.length = 40;
}
const ficheiroEmVersoes = url => Object.values(db.versoes || {}).some(vs => vs.some(v => JSON.stringify(v.dados).includes(url)));

// ---- Várias lojas: copiar configurações de uma loja para outras
const PARTES_COPIA = { marca: ['corMarca', 'logo', 'mensagem'], atendimento: ['filas', 'balcoes', 'chamada', 'talao', 'senhaRemota', 'balcaoCliente'],
  kiosk: ['kiosk'], tvs: ['tvs'], conteudos: ['media'], horario: ['horario'], alertas: ['alertas'], avisos: ['avisos'] };
const NOMES_PARTES = { marca: 'Marca', atendimento: 'Filas, balcões e regras', kiosk: 'Kiosk', tvs: 'Ecrãs TV', conteudos: 'Conteúdos TV', horario: 'Horário', alertas: 'Alertas', avisos: 'Avisos SMS/WhatsApp' };
function copiarConfig(origem, destino, partes, eu) {
  const ps = partes.filter(x => PARTES_COPIA[x]); if (!ps.length) throw new Error('Escolha o que quer copiar');
  guardarVersao(destino, eu, 'Antes de copiar de ' + origem.nome, true);
  const permitido = destino.avisos.permitido;
  ps.forEach(x => PARTES_COPIA[x].forEach(k => { destino[k] = JSON.parse(JSON.stringify(origem[k])); }));
  if (ps.includes('atendimento')) destino.balcoes.forEach(b => { b.pausa = false; });
  Object.assign(destino, lojaBase(destino)); destino.avisos.permitido = permitido; destino.ciclo = 0;
  auditar(eu, destino.id, 'Copiou configurações de outra loja', `${origem.nome}: ${ps.map(x => NOMES_PARTES[x]).join(', ')}`);
}

// ---- Alertas
const subsAdmin = new Map(); // lojaId -> Set(res) (só backoffice com sessão)
const ultimoAlerta = new Map();
function emitirAlerta(lojaId, tipo, texto, chave, intervaloMin = 30) {
  const k = chave || `${lojaId}|${tipo}`;
  if (Date.now() - (ultimoAlerta.get(k) || 0) < intervaloMin * 60e3) return null;
  ultimoAlerta.set(k, Date.now());
  db.alertas = db.alertas || [];
  const a = { id: rid(), loja: lojaId || null, tipo, texto, data: Date.now(), lido: false };
  db.alertas.unshift(a); if (db.alertas.length > 2000) db.alertas.length = 2000; save();
  if (lojaId) {
    subsAdmin.get(lojaId)?.forEach(r => enviar(r, 'alerta', a));
    const l = getLoja(lojaId), c = l.alertas;
    if (c.canal !== 'nenhum' && c.telefone && l.avisos.permitido) { const t = normalizarTelefone(c.telefone); if (t) enviarMensagem(l, t, c.canal, `Vez · ${l.nome}: ${texto}`).catch(() => {}); }
    if (c.email) enviarEmail(c.email, `Alerta · ${l.nome}`, `<p style="font-family:Arial">${texto.replace(/</g, '&lt;')}</p>`).catch(e => console.error('[email]', e.message));
  } else {
    const c = db.config.alertas;
    if (c.canal !== 'nenhum' && c.telefone) { const t = normalizarTelefone(c.telefone); if (t) enviarMensagem({ id: '__fornecedor', nome: 'Fornecedor' }, t, c.canal, `Vez: ${texto}`).catch(() => {}); }
    if (c.email) enviarEmail(c.email, 'Alerta Vez', `<p style="font-family:Arial">${texto.replace(/</g, '&lt;')}</p>`).catch(e => console.error('[email]', e.message));
  }
  return a;
}
function verificarOperacao() {
  const agora = Date.now(), offMin = db.config.alertas.offlineMin || 10;
  for (const l of db.lojas) {
    // Teste grátis: aviso 3 dias antes e suspensão automática no fim
    if (l.teste?.ate && !l.suspensa) {
      if (agora > l.teste.ate) {
        l.suspensa = true; l.motivoSuspensao = 'teste'; auditar(null, l.id, 'Teste grátis terminou', 'Cliente suspenso automaticamente');
        emitirAlerta(null, 'teste', `O período de teste de ${l.nome} terminou: o cliente foi suspenso.`, `${l.id}|teste-fim`, 1e7);
        save(); difundirEquipsLoja(l.id); difundir(l.id); continue;
      }
      const d = Math.ceil((l.teste.ate - agora) / 864e5);
      if (d <= 3) emitirAlerta(null, 'teste', `O teste grátis de ${l.nome} termina em ${d} dia${d > 1 ? 's' : ''}.`, `${l.id}|teste-aviso`, 24 * 60);
    }
    if (l.contrato?.renovacao) {
      const d = Math.ceil((new Date(l.contrato.renovacao + 'T12:00:00') - agora) / 864e5);
      if (d >= 0 && d <= 30) emitirAlerta(null, 'contrato', `O contrato de ${l.nome} renova em ${d} dia${d === 1 ? '' : 's'} (${l.contrato.renovacao}).`, `${l.id}|renov`, 7 * 24 * 60);
    }
    if (l.suspensa) continue;
    const aberta = lojaAberta(l), hojeS = senhasHoje(l.id), esp = hojeS.filter(s => s.estado === 'espera');
    if (aberta && l.alertas.esperaMin && esp.length) {
      const velha = esp.reduce((a, b) => (a.criada < b.criada ? a : b)), m = (agora - velha.criada) / 60000;
      if (m > l.alertas.esperaMin) emitirAlerta(l.id, 'espera', `A senha ${velha.codigo} está à espera há mais de ${Math.max(l.alertas.esperaMin, Math.floor(m))} min.`);
    }
    if (aberta && l.alertas.filaMax) l.filas.forEach(f => {
      const n = esp.filter(s => s.fila === f.id).length;
      if (n >= l.alertas.filaMax) emitirAlerta(l.id, 'fila', `A fila ${f.nome} tem ${n} pessoas à espera.`, `${l.id}|fila|${f.id}`);
    });
    // Ecrãs desligados (TVs e kiosks) durante o horário de abertura
    db.equipamentos.filter(e => e.loja === l.id && e.estado === 'ativo' && e.funcao !== 'servidor').forEach(e => {
      if (onlineEquip(e.id)) { if (e.alertaOffline) { e.alertaOffline = null; save(); } return; }
      const min = (agora - (e.visto || agora)) / 60000;
      if (!aberta || e.alertaOffline || !e.visto || min < offMin) return;
      e.alertaOffline = agora; save();
      const txt = `${e.funcao === 'kiosk' ? 'O kiosk' : 'A TV'} "${e.nome || e.codigo}" está desligad${e.funcao === 'kiosk' ? 'o' : 'a'} há ${Math.round(min)} min.`;
      if (l.alertas.ecras) emitirAlerta(l.id, 'ecra', txt, `${e.id}|off`, 0);
      if (db.config.alertas.ecras !== false) emitirAlerta(null, 'ecra', `${l.nome}: ${txt}`, `${e.id}|offF`, 0);
    });
    // Resumo semanal por email (segunda-feira, a partir das 8h)
    const a = agoraLocal();
    if (l.relatorio?.semanal && l.relatorio.email && db.config.smtp?.host && a.dia === 1 && a.min >= 480 && l.relatorio.ultimo !== a.data) {
      l.relatorio.ultimo = a.data; save();
      enviarEmail(l.relatorio.email, `Resumo semanal · ${l.nome}`, relatorioHtml(l.id, 7)).then(() => auditar(null, l.id, 'Resumo semanal enviado', l.relatorio.email))
        .catch(e => emitirAlerta(l.id, 'email', `Não foi possível enviar o resumo semanal: ${e.message}`));
    }
  }
}
// Mudanças de horário, mensagens urgentes que expiram e filas que abrem/fecham chegam aos ecrãs sozinhas
const assinaturas = new Map();
function verificarEcras() {
  db.lojas.forEach(l => {
    const a = [lojaAberta(l), !!urgenteAtivo(l), proximaAbertura(l), ...l.filas.map(f => motivoFila(l, f) || '')].join('|');
    if (assinaturas.has(l.id) && assinaturas.get(l.id) !== a) difundir(l.id);
    assinaturas.set(l.id, a);
  });
}

// ---- Contratos, preços por tipo de equipamento, descontos e testes grátis
function precoEquip(l, funcao) {
  const c = l.contrato?.precos || {};
  if (c[funcao] != null) return c[funcao];
  if (funcao === 'tv' && l.precoLicenca != null) return l.precoLicenca;
  return db.config.precos?.[funcao] ?? db.config.precoPadrao;
}
const emTeste = l => !!(l.teste?.ate && l.teste.ate > Date.now());
function faturaLoja(l) {
  const ativos = db.equipamentos.filter(e => e.loja === l.id && e.estado === 'ativo');
  const linhas = [];
  ativos.forEach(e => {
    linhas.push({ nome: e.nome || e.codigo, funcao: e.funcao || 'tv', plataforma: e.plataforma || '', modelo: e.modelo || '', ativado: e.ativado, tvNome: l.tvs.find(t => t.id === e.tv)?.nome || '' });
    if (e.funcao === 'servidor') (e.locais || []).forEach(x => linhas.push({ nome: `${x.nome} (no servidor da loja)`, funcao: x.funcao, plataforma: x.plataforma, modelo: x.modelo, ativado: x.ativado, local: true }));
  });
  linhas.forEach(x => { x.preco = precoEquip(l, x.funcao); });
  const subtotal = linhas.reduce((s, x) => s + x.preco, 0);
  const pct = (db.config.descontos || []).filter(d => linhas.length >= d.min).reduce((m, d) => Math.max(m, d.pct), 0);
  const desconto = +(subtotal * pct / 100).toFixed(2);
  const nMsg = db.usoMensagens[`${l.id}|${mesAtual()}`] || 0, msgs = +(nMsg * db.config.mensagens.precoMensagem).toFixed(2);
  const gratis = l.suspensa || emTeste(l);
  return { linhas, subtotal, pct, desconto, nMsg, msgs, teste: emTeste(l), total: gratis ? 0 : +(subtotal - desconto + msgs).toFixed(2) };
}

// ---- Relatórios
const fmtMin = s => (s ? `${Math.max(1, Math.round(s / 60))} min` : '—');
function relatorioHtml(lojaId, dias = 7) {
  const l = getLoja(lojaId), e = estatisticas(lojaId, dias), esc2 = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pico = e.porHora.reduce((a, b) => (b.senhas > a.senhas ? b : a), { hora: 0, senhas: 0 });
  const ant = estatisticasPeriodo(lojaId, dias, dias);
  const var_ = (a, b) => (b ? `${a >= b ? '▲' : '▼'} ${Math.abs(Math.round((a - b) / b * 100))}%` : '');
  const kpi = (t, v, s) => `<td style="padding:14px;background:#f6f7f9;border-radius:12px;width:25%"><div style="font-size:12px;color:#6b7280">${t}</div><div style="font-size:24px;font-weight:800;margin-top:4px">${v}</div><div style="font-size:12px;color:#6b7280">${s || ''}</div></td>`;
  return `<!doctype html><html lang="pt-PT"><head><meta charset="utf-8"><title>Relatório · ${esc2(l.nome)}</title>
<style>body{font-family:Segoe UI,Arial,sans-serif;color:#0f1420;max-width:760px;margin:0 auto;padding:24px}h1{font-size:24px;margin:0}h2{font-size:16px;margin:28px 0 10px}
table.t{width:100%;border-collapse:collapse;font-size:14px}table.t td,table.t th{padding:8px;border-bottom:1px solid #e6e9ef;text-align:left}table.t th{font-size:12px;color:#6b7280;text-transform:uppercase}
.bar{height:10px;border-radius:5px;background:${esc2(l.corMarca)}}@media print{.np{display:none}}</style></head><body>
<div style="border-left:6px solid ${esc2(l.corMarca)};padding-left:14px"><h1>${esc2(l.nome)}</h1><div style="color:#6b7280">Resumo dos últimos ${dias} dias · ${new Date().toLocaleDateString('pt-PT')}</div></div>
<p class="np"><button onclick="print()">🖨️ Imprimir / guardar PDF</button></p>
<table style="width:100%;border-spacing:8px;margin:14px -8px"><tr>${kpi('Clientes atendidos', e.atendidas, var_(e.atendidas, ant.atendidas) + ' vs. período anterior')}${kpi('Espera média', fmtMin(e.esperaMedia), 'máx. ' + fmtMin(e.esperaMax))}
${kpi('Tempo de atendimento', fmtMin(e.atendMedio), '')}${kpi('Satisfação', e.satisfacao ? e.satisfacao.toFixed(1) + ' / 5' : '—', e.avaliacoes + ' avaliações')}</tr></table>
<p>Senhas emitidas: <b>${e.total}</b> · Ausências: <b>${e.ausentes}</b> · Desistências: <b>${e.desistencias}</b> · Senhas no telemóvel: <b>${e.total ? Math.round(e.digitais / e.total * 100) : 0}%</b> · Hora de maior movimento: <b>${pico.senhas ? pico.hora + 'h' : '—'}</b></p>
<h2>Por fila</h2><table class="t"><tr><th>Fila</th><th>Senhas</th><th>Espera média</th><th>Atendimento</th></tr>${e.porFila.map(f => `<tr><td>${esc2(f.fila)}</td><td>${f.total}</td><td>${fmtMin(f.esperaMedia)}</td><td>${fmtMin(f.atendMedio)}</td></tr>`).join('')}</table>
<h2>Por balcão</h2><table class="t"><tr><th>Balcão</th><th>Atendidos</th><th>Atendimento médio</th><th>Satisfação</th></tr>${e.porBalcao.map(b => `<tr><td>${esc2(b.balcao)}</td><td>${b.atendidas}</td><td>${fmtMin(b.atendMedio)}</td><td>${b.satisfacao ? b.satisfacao.toFixed(1) : '—'}</td></tr>`).join('')}</table>
<h2>Movimento por hora</h2><table class="t">${e.porHora.filter(h => h.senhas).map(h => `<tr><td style="width:60px">${h.hora}h</td><td><div class="bar" style="width:${Math.round(h.senhas / Math.max(1, pico.senhas) * 100)}%"></div></td><td style="width:50px">${h.senhas}</td></tr>`).join('') || '<tr><td>Sem movimento.</td></tr>'}</table>
${e.comentarios.length ? `<h2>Comentários dos clientes</h2>${e.comentarios.slice(0, 6).map(c => `<p style="background:#f6f7f9;padding:10px 14px;border-radius:10px">${'★'.repeat(c.nota)}${'☆'.repeat(5 - c.nota)} ${esc2(c.comentario)}<br><small style="color:#6b7280">${esc2(c.codigo)} · ${esc2(c.dia)}</small></p>`).join('')}` : ''}
<p style="color:#9aa3b2;font-size:12px;margin-top:30px">Gerado automaticamente pelo Vez.</p></body></html>`;
}
// Estatísticas de um período anterior (para comparar com o atual)
function estatisticasPeriodo(lojaId, dias, desvio) {
  const ate = diaDe(Date.now() - desvio * 864e5), desde = diaDe(Date.now() - (desvio + dias - 1) * 864e5);
  const l = db.senhas.filter(s => s.loja === lojaId && s.dia >= desde && s.dia <= ate);
  return { total: l.length, atendidas: l.filter(s => s.estado === 'atendida').length };
}
function csvSenhas(lojaId, dias) {
  const l = getLoja(lojaId), desde = diaDe(Date.now() - (dias - 1) * 864e5);
  const lin = [['Data', 'Hora', 'Senha', 'Fila', 'Canal', 'Estado', 'Balcão', 'Espera (min)', 'Atendimento (min)', 'Avaliação', 'Comentário']];
  const min = (a, b) => (a && b ? String(+((b - a) / 60000).toFixed(1)).replace('.', ',') : '');
  const nomes = { espera: 'Em espera', chamada: 'Chamada', atendida: 'Atendida', ausente: 'Ausente', desistiu: 'Desistiu' };
  db.senhas.filter(s => s.loja === lojaId && s.dia >= desde).sort((a, b) => a.criada - b.criada).forEach(s => {
    const d = new Date(s.criada);
    lin.push([s.dia, d.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' }), s.codigo, l.filas.find(f => f.id === s.fila)?.nome || s.fila,
      s.canal === 'remoto' ? 'Telemóvel' : s.canal === 'whatsapp' ? 'WhatsApp' : 'Kiosk', nomes[s.estado] || s.estado, s.balcao ? nomeBalcao(l, s.balcao) : '',
      min(s.criada, s.chamada), s.estado === 'atendida' ? min(s.chamada, s.fim) : '', s.nota || '', s.comentario || '']);
  });
  return '﻿' + lin.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n');
}

// ---- Email (SMTP sem dependências: SSL na porta 465, STARTTLS na 587, ou sem cifra para servidores internos)
function enviarEmail(para, assunto, html) {
  const c = db.config.smtp || {};
  const lista = String(para || '').split(/[,;\s]+/).filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)).slice(0, 10);
  if (!c.host) return Promise.reject(new Error('Email por configurar (Painel do fornecedor → Definições)'));
  if (!lista.length) return Promise.reject(new Error('Endereço de email inválido'));
  const net = require('net'), tls = require('tls'), b64 = s => Buffer.from(String(s)).toString('base64');
  const porta = +c.porta || 587, seg = c.seguranca || (porta === 465 ? 'ssl' : 'starttls');
  return new Promise((ok, falha) => {
    let sock = seg === 'ssl' ? tls.connect({ host: c.host, port: porta, servername: c.host }) : net.connect({ host: c.host, port: porta });
    let buf = '', espera = null, acabou = false;
    const fim = (e, r) => { if (acabou) return; acabou = true; clearTimeout(to); if (e) { sock.destroy(); falha(e); } else ok(r); };
    const to = setTimeout(() => fim(new Error('O servidor de email não respondeu')), 25000);
    const onData = d => { buf += d; if (espera) { const f = espera; espera = null; f(); } };
    const ligar = s => { s.on('data', onData); s.on('error', e => fim(e)); };
    ligar(sock);
    const resposta = () => new Promise(res => {
      const tentar = () => { const ls = buf.split(/\r?\n/); for (let i = 0; i < ls.length - 1; i++) if (/^\d{3} /.test(ls[i])) { buf = ls.slice(i + 1).join('\r\n'); return res({ codigo: +ls[i].slice(0, 3), txt: ls[i] }); } espera = tentar; };
      tentar();
    });
    const cmd = async (linha, aceita) => { if (linha != null) sock.write(linha + '\r\n'); const r = await resposta(); if (!aceita.includes(r.codigo)) throw new Error('Servidor de email: ' + r.txt); return r; };
    (async () => {
      await cmd(null, [220]); await cmd('EHLO vez', [250]);
      if (seg === 'starttls') {
        await cmd('STARTTLS', [220]);
        sock.removeListener('data', onData);
        sock = tls.connect({ socket: sock, servername: c.host }); ligar(sock);
        await new Promise((r, j) => { sock.once('secureConnect', r); sock.once('error', j); });
        await cmd('EHLO vez', [250]);
      }
      if (c.utilizador) { await cmd('AUTH LOGIN', [334]); await cmd(b64(c.utilizador), [334]); await cmd(b64(c.password || ''), [235]); }
      const de = c.remetente || c.utilizador;
      await cmd(`MAIL FROM:<${de}>`, [250]);
      for (const p of lista) await cmd(`RCPT TO:<${p}>`, [250, 251]);
      await cmd('DATA', [354]);
      const corpo = [`From: =?UTF-8?B?${b64(db.config.nomeEmpresa || 'Vez')}?= <${de}>`, `To: ${lista.join(', ')}`, `Subject: =?UTF-8?B?${b64(assunto)}?=`,
        `Date: ${new Date().toUTCString()}`, `Message-ID: <${rid()}@vez>`, 'MIME-Version: 1.0', 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
        b64(html).replace(/.{76}/g, '$&\r\n'), '.'].join('\r\n');
      await cmd(corpo, [250]);
      sock.write('QUIT\r\n'); sock.end(); fim(null, { para: lista });
    })().catch(e => fim(e));
  });
}
const configSmtpPublica = () => { const c = db.config.smtp || {}; return { ...c, password: c.password ? '••••••••' : '' }; };

// ---- Controlo remoto dos equipamentos
const capturas = new Map(); // id -> { html, data, largura, altura }
function comandoEquip(id, acao, extra = {}) {
  const set = conexoesEquip.get(id); if (!set || !set.size) throw new Error('O equipamento não está ligado neste momento');
  set.forEach(c => enviar(c.res, 'cmd', { acao, ...extra })); return set.size;
}

const lojaBase = (o) => {
  const l = { mensagem: '', media: [], logo: '', corMarca: '#ff5a1f', talao: 'pedir', senhaRemota: true, balcaoCliente: true, ciclo: 0, ...o };
  l.modulos = { senhas: o.modulos?.senhas !== false }; // cliente "só TVs com conteúdos" (sinalização digital): sem senhas, kiosk nem balcões
  l.kiosk = normKiosk(l.kiosk || {});
  l.media = (l.media || []).filter(m => m && (m.url || m.tipo === 'widget')).map(normMedia).filter(m => m.url || m.tipo === 'widget');
  l.filas = (l.filas || []).map(f => normFila({ ...f, peso: Math.min(20, Math.max(0, Math.round(f.peso ?? 1))) }));
  l.horario = normHorario(l.horario || {});
  l.alertas = normAlertasLoja(l.alertas || {});
  l.contrato = normContrato(l.contrato || {});
  l.vozGravada = { clips: Object.fromEntries(Object.entries(l.vozGravada?.clips || {}).filter(([k, v]) => /^[\w:-]{1,24}$/.test(k) && typeof v === 'string' && v.startsWith('/media/'))) };
  l.relatorio = { email: String(l.relatorio?.email || '').slice(0, 200), semanal: !!l.relatorio?.semanal, ultimo: l.relatorio?.ultimo || '' };
  l.chamada = normChamada(l.chamada);
  // Migração das regras antigas (peso por fila + "prioritárias sempre à frente")
  if (!l.chamada.primeiro) l.chamada.primeiro = l.chamada.prioridadeSempre ? l.filas.filter(f => f.prioridade).map(f => f.id) : [];
  if (!l.chamada.sequencia) l.chamada.sequencia = l.filas.filter(f => !l.chamada.primeiro.includes(f.id) && f.peso > 0).map(f => ({ fila: f.id, n: f.peso }));
  const ids = new Set(l.filas.map(f => f.id));
  l.chamada.primeiro = l.chamada.primeiro.filter(id => ids.has(id));
  l.chamada.sequencia = l.chamada.sequencia.filter(x => ids.has(x.fila));
  delete l.sala; delete l.salaEstado;
  l.balcoes = (l.balcoes || []).map(b => ({ ...b, pausa: !!b.pausa, mesas: !!b.mesas, filas: Array.isArray(b.filas) ? b.filas.map(String) : [] }));
  l.tvs = (Array.isArray(l.tvs) && l.tvs.length ? l.tvs : [{}]).map(normTv);
  if (typeof normAvisos === 'function') l.avisos = normAvisos(l.avisos);
  return l;
};
const SEED = {
  lojas: [
    lojaBase({
      id: 'demo', nome: 'Churrasqueira O Brasido', setor: 'restauracao', corMarca: '#ff5a1f',
      mensagem: '🔥 Frango no carvão · Próxima fornada às 12h40 · Encomendas: 912 345 678',
      filas: [
        { id: 'A', nome: 'Take-away', descricao: 'Levantar ao balcão', prefixo: 'A', cor: '#ff7a3d', prioridade: false, ativa: true },
        { id: 'E', nome: 'Encomendas', descricao: 'Pedidos por telefone', prefixo: 'E', cor: '#4c8dff', prioridade: false, ativa: true },
        { id: 'P', nome: 'Prioritário', descricao: 'Grávidas, idosos, mobilidade reduzida', prefixo: 'P', cor: '#22c55e', prioridade: true, ativa: true },
      ],
      balcoes: [{ id: '1', nome: 'Balcão 1', pausa: false }, { id: '2', nome: 'Balcão 2', pausa: false }],
    }),
    lojaBase({
      id: 'farmacia', nome: 'Farmácia Central', setor: 'farmacia', corMarca: '#10b981',
      mensagem: 'Medição de tensão arterial gratuita às quartas-feiras',
      filas: [
        { id: 'R', nome: 'Receitas', descricao: 'Aviar receita médica', prefixo: 'R', cor: '#10b981', prioridade: false, ativa: true },
        { id: 'C', nome: 'Aconselhamento', descricao: 'Falar com o farmacêutico', prefixo: 'C', cor: '#4c8dff', prioridade: false, ativa: true },
        { id: 'P', nome: 'Prioritário', descricao: 'Atendimento prioritário', prefixo: 'P', cor: '#ec4899', prioridade: true, ativa: true },
      ],
      balcoes: [{ id: '1', nome: 'Balcão 1', pausa: false }, { id: '2', nome: 'Balcão 2', pausa: false }, { id: '3', nome: 'Balcão 3', pausa: false }],
    }),
    lojaBase({
      id: 'stand', nome: 'Silva Automóveis', setor: 'automovel', corMarca: '#6366f1',
      mensagem: 'Campanha de inverno: verificação gratuita de pneus',
      filas: [
        { id: 'V', nome: 'Vendas', descricao: 'Viaturas novas e usadas', prefixo: 'V', cor: '#6366f1', prioridade: false, ativa: true },
        { id: 'O', nome: 'Oficina', descricao: 'Receção de viaturas', prefixo: 'O', cor: '#f59e0b', prioridade: false, ativa: true },
        { id: 'T', nome: 'Test drive', descricao: 'Com marcação', prefixo: 'T', cor: '#14b8a6', prioridade: false, ativa: true },
      ],
      balcoes: [{ id: '1', nome: 'Comercial 1', pausa: false }, { id: '2', nome: 'Comercial 2', pausa: false }, { id: '3', nome: 'Receção Oficina', pausa: false }],
    }),
    lojaBase({
      id: 'boutique', nome: 'Boutique Lumière', setor: 'outro', corMarca: '#8b5cf6',
      mensagem: 'Nova coleção de inverno · Saldos até 40% em artigos selecionados',
      filas: [{ id: 'A', nome: 'Atendimento', descricao: '', prefixo: 'A', cor: '#8b5cf6', prioridade: false, ativa: true, peso: 1 }], balcoes: [{ id: '1', nome: 'Caixa', pausa: false }],
      tvs: [{ id: '1', nome: 'Montra', layout: 'sinalizacao', mostrarRelogio: false }, { id: '2', nome: 'Caixa', layout: 'sinalizacao' }],
    }),
  ],
  senhas: [],
};

let db;
// Armazenamento: SQLite (vez.db) com escrita transacional; recorre ao data.json se o Node não tiver SQLite
const { armazem, migrado: armazemMigrado } = require('./lib/armazem').abrir(DADOS_DIR);
console.log(`  Dados:      ${armazem.ficheiro} (${armazem.tipo === 'sqlite' ? 'SQLite' : 'JSON'})${armazemMigrado ? ' · importados do data.json' : ''}`);
function load() {
  const lido = armazem.carregar();
  if (lido && Array.isArray(lido.lojas)) { db = lido; db.senhas = db.senhas || []; db.lojas = db.lojas.map(l => lojaBase(l)); }
  else {
    db = MODO_LOJA ? { lojas: [lojaBase({ id: 'loja', nome: process.env.VEZ_LOJA_NOME || 'A minha loja', setor: 'outro', corMarca: '#ff5a1f',
      filas: [{ id: 'A', nome: 'Atendimento geral', descricao: '', prefixo: 'A', cor: '#ff5a1f', prioridade: false, ativa: true, peso: 1 }],
      balcoes: [{ id: '1', nome: 'Balcão 1', pausa: false }] })], senhas: [] } : JSON.parse(JSON.stringify(SEED));
    save(true);
  }
}
// save(): agrupa as alterações (150 ms) e grava numa transação só o que mudou.
// save(true): verificação completa (também apaga senhas removidas) — usada ao limpar histórico, restaurar cópias, etc.
let saveTimer = null, saveCompleto = false;
function gravarAgora() {
  clearTimeout(saveTimer); saveTimer = null;
  const completo = saveCompleto; saveCompleto = false;
  try { armazem.guardar(db, completo, diaDe(Date.now() - 864e5)); }
  catch (e) { console.error('[dados] erro a gravar:', e.message); saveCompleto = true; saveTimer = setTimeout(gravarAgora, 2000); }
}
function save(completo) {
  if (completo) saveCompleto = true;
  clearTimeout(saveTimer); saveTimer = setTimeout(gravarAgora, 150);
}
setInterval(() => save(true), 5 * 60e3); // verificação completa periódica
const fecharDados = () => { try { saveCompleto = true; gravarAgora(); armazem.fechar(); } catch {} };
['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'].forEach(sig => { try { process.on(sig, () => { fecharDados(); process.exit(0); }); } catch {} });
load();

const diaDe = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const hoje = () => diaDe(Date.now());
const getLoja = id => db.lojas.find(l => l.id === id);
const senhasHoje = lojaId => db.senhas.filter(s => s.loja === lojaId && s.dia === hoje());
const media = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const nomeBalcao = (loja, id) => loja.balcoes.find(b => b.id === id)?.nome || id;

function limparHistorico() {
  const limite = diaDe(Date.now() - 120 * 864e5);
  const n = db.senhas.length;
  db.senhas = db.senhas.filter(s => s.dia >= limite);
  if (n !== db.senhas.length) save(true);
}
limparHistorico();
setInterval(limparHistorico, 6 * 3600e3);

// ---------------------------------------------------------------- lógica de filas
function tempoAtendimento(lojaId, filaId) {
  const t = senhasHoje(lojaId).filter(s => s.fila === filaId && s.fim && s.chamada && s.estado === 'atendida')
    .slice(-20).map(s => (s.fim - s.chamada) / 1000);
  return t.length >= 3 ? media(t) : 180;
}
const balcoesAtivos = loja => Math.max(1, loja.balcoes.filter(b => !b.pausa).length);

// Ordem de atendimento: filas prioritárias primeiro, depois por ordem de chegada
// ---- Motor de chamada ----------------------------------------------------
// Sequência de "lugares" para o modo proporção: ex. pesos A=3, E=2 → [A,A,A,E,E]
function slotsProporcao(loja) {
  const slots = [];
  (loja.chamada.sequencia || []).forEach(x => { for (let i = 0; i < x.n; i++) slots.push(x.fila); });
  return slots;
}
// Escolhe a próxima senha. filas: Map(filaId -> [senhas por ordem de chegada]); devolve { s, ciclo }
function escolherProxima(loja, filas, ciclo, permitidas) {
  const cfg = loja.chamada, agora = Date.now();
  const ok = id => (!permitidas?.length || permitidas.includes(id)) && filas.get(id)?.length;
  const cabecas = [...filas.keys()].filter(ok).map(id => filas.get(id)[0]).sort((a, b) => a.criada - b.criada);
  if (!cabecas.length) return { s: null, ciclo };
  // 1) Ninguém espera mais do que o tempo máximo
  if (cfg.maxEsperaMin) { const v = cabecas.find(x => agora - x.criada > cfg.maxEsperaMin * 60e3); if (v) return { s: v, ciclo }; }
  // 2) Prioritárias à frente
  const prio = new Set(loja.filas.filter(f => f.prioridade).map(f => f.id));
  if (cfg.modo === 'prioridade') { const p = cabecas.find(x => prio.has(x.fila)); if (p) return { s: p, ciclo }; }
  if (cfg.modo === 'proporcao') for (const id of cfg.primeiro || []) if (ok(id)) return { s: filas.get(id)[0], ciclo };
  // 3) Proporção: percorre o ciclo a partir da posição atual, saltando filas vazias
  if (cfg.modo === 'proporcao') {
    const slots = slotsProporcao(loja);
    for (let k = 0; k < slots.length; k++) {
      const i = (ciclo + k) % slots.length;
      if (ok(slots[i])) return { s: filas.get(slots[i])[0], ciclo: (i + 1) % slots.length };
    }
  }
  // 4) Ordem de chegada (na regra personalizada: filas que não estão na sequência, quando as outras estão vazias)
  return { s: cabecas[0], ciclo };
}
function filasEmEspera(loja, extra) {
  const m = new Map(loja.filas.map(f => [f.id, []]));
  const lista = senhasHoje(loja.id).filter(s => s.estado === 'espera');
  if (extra) lista.push(extra);
  lista.sort((a, b) => a.criada - b.criada).forEach(s => { if (!m.has(s.fila)) m.set(s.fila, []); m.get(s.fila).push(s); });
  return m;
}
// Simula a ordem completa de chamada (para posições, estimativas e "próximos")
function ordemEspera(loja, { permitidas, extra } = {}) {
  const filas = filasEmEspera(loja, extra);
  let ciclo = loja.ciclo || 0; const out = [];
  for (;;) {
    const r = escolherProxima(loja, filas, ciclo, permitidas);
    if (!r.s) break;
    out.push(r.s); ciclo = r.ciclo; filas.get(r.s.fila).shift();
  }
  return out;
}
// Posição que uma senha nova teria nesta fila
function posicaoNova(loja, filaId) {
  const fantasma = { id: '__nova', fila: filaId, criada: Date.now() + 1 };
  return Math.max(0, ordemEspera(loja, { extra: fantasma }).findIndex(x => x.id === '__nova'));
}
const minutos = (loja, n, filaId) => Math.max(1, Math.round(((n + 0.5) * tempoAtendimento(loja.id, filaId)) / balcoesAtivos(loja) / 60));

// Estado individual de uma senha (para o telemóvel)
function estadoSenha(s) {
  const loja = getLoja(s.loja);
  const fila = loja.filas.find(f => f.id === s.fila) || {};
  let aFrente = 0, esperaMin = 0;
  if (s.estado === 'espera') {
    aFrente = Math.max(0, ordemEspera(loja).findIndex(o => o.id === s.id));
    esperaMin = minutos(loja, aFrente, s.fila);
    if (s.pessoas) { const h = esperaMesaHistorica(loja, s.fila, s.pessoas); if (h != null) esperaMin = Math.max(1, h - Math.round((Date.now() - s.criada) / 60000)); }
  }
  const totalInicial = s.aFrenteInicial ?? aFrente;
  return {
    id: s.id, codigo: s.codigo, estado: s.estado, criada: s.criada, chamada: s.chamada,
    fila: { id: fila.id, nome: fila.nome, cor: fila.cor },
    balcao: s.destino || (s.balcao && loja.balcaoCliente !== false ? nomeBalcao(loja, s.balcao) : null), pessoas: s.pessoas || null,
    aFrente, aFrenteInicial: totalInicial, esperaMin, nota: s.nota ?? null, aviso: s.telefoneMascarado ? { para: s.telefoneMascarado, canal: s.canalAviso } : null,
    avisosDisponiveis: avisosAtivos(loja) ? loja.avisos.canais : [],
    loja: { id: loja.id, nome: loja.nome, corMarca: loja.corMarca, logo: loja.logo },
  };
}

function estado(lojaId) {
  const loja = getLoja(lojaId);
  const hojeS = senhasHoje(lojaId);
  const filas = loja.filas.map(f => {
    const espera = hojeS.filter(s => s.fila === f.id && s.estado === 'espera').length;
    const ultima = hojeS.filter(s => s.fila === f.id && s.chamada).sort((a, b) => b.chamada - a.chamada)[0];
    const pos = posicaoNova(loja, f.id);
    const espM = f.modoMesa ? hojeS.filter(s => s.fila === f.id && s.estado === 'espera') : [];
    const mesas = f.modoMesa ? { pessoas: espM.reduce((t, s) => t + (s.pessoas || 0), 0),
      grupos: ['1-2', '3-4', '5-6', '7+'].map(g => { const x = espM.filter(s => grupoMesa(s.pessoas || 1) === g); return { grupo: g, senhas: x.length, maisAntiga: x.length ? Math.min(...x.map(s => s.criada)) : null, estimadaMin: esperaMesaHistorica(loja, f.id, g === '7+' ? 7 : +g.split('-')[1]) }; }) } : null;
    return { ...f, emEspera: espera, ultimaChamada: ultima?.codigo || null, aFrenteNova: pos, indisponivel: motivoFila(loja, f, hojeS), mesas,
      esperaEstimadaMin: pos ? minutos(loja, pos - 0.5, f.id) : 0 };
  });
  const chamadas = hojeS.filter(s => s.chamada).sort((a, b) => b.chamada - a.chamada).slice(0, 30)
    .map(s => ({ codigo: s.codigo, fila: s.fila, balcao: s.balcao, balcaoNome: s.destino || nomeBalcao(loja, s.balcao), chamada: s.chamada, pessoas: s.pessoas || null }));
  const balcoes = loja.balcoes.map(b => {
    const a = hojeS.filter(s => s.balcao === b.id && s.estado === 'chamada').sort((x, y) => y.chamada - x.chamada)[0];
    return { ...b, atual: a ? { id: a.id, codigo: a.codigo, fila: a.fila, chamada: a.chamada, chamadas: a.chamadas, pessoas: a.pessoas || null, destino: a.destino || null } : null };
  });
  const atendidasHoje = hojeS.filter(s => s.estado === 'atendida');
  const notas = hojeS.filter(s => s.nota).map(s => s.nota);
  return {
    loja: { id: loja.id, nome: loja.nome, setor: loja.setor, mensagem: loja.mensagem, media: loja.media, logo: loja.logo,
      corMarca: loja.corMarca, talao: loja.talao, senhaRemota: loja.senhaRemota, tvs: loja.tvs, chamada: loja.chamada,
      modulos: loja.modulos, kiosk: loja.kiosk, gerida: !!loja.gerida, soPortal: !!(loja.gerida && loja.soPortal), balcaoCliente: loja.balcaoCliente, filasBalcaoFixas: !!loja.filasBalcaoFixas, suspensa: !!loja.suspensa, vozOnline: vozOnlineDisponivel(),
      aberta: lojaAberta(loja), proximaAbertura: proximaAbertura(loja), horario: { ativo: loja.horario.ativo, foraTv: loja.horario.foraTv, mensagem: loja.horario.mensagem },
      urgente: urgenteAtivo(loja), teste: emTeste(loja) ? { ate: loja.teste.ate, dias: Math.ceil((loja.teste.ate - Date.now()) / 864e5) } : null,
      avisos: avisosAtivos(loja) ? { canais: loja.avisos.canais, numeroWhatsapp: loja.avisos.numeroWhatsapp } : null },
    tvsOnline: presencaLoja(loja),
    filas, balcoes, chamadas, agora: Date.now(), urlPublica: urlPublica(),
    totais: {
      emitidas: hojeS.length, atendidas: atendidasHoje.length, emEspera: hojeS.filter(s => s.estado === 'espera').length,
      esperaMedia: media(hojeS.filter(s => s.chamada).map(s => (s.chamada - s.criada) / 1000)),
      satisfacao: notas.length ? media(notas) : null, avaliacoes: notas.length,
      digitais: hojeS.filter(s => s.digital).length,
    },
  };
}

// Próximo número livre da fila (ignora a série de emergência dos kiosks sem ligação, que começa no 501)
function proximoNumero(lojaId, fila, pedido) {
  const doDia = senhasHoje(lojaId).filter(s => (s.origem || s.fila) === fila.id);
  const usados = new Set(senhasHoje(lojaId).map(s => s.codigo));
  if (pedido && pedido.startsWith(fila.prefixo) && /^\d{3,4}$/.test(pedido.slice(fila.prefixo.length)) && !usados.has(pedido)) return +pedido.slice(fila.prefixo.length);
  let n = 1 + Math.max(0, ...doDia.filter(s => !s.offline).map(s => s.numero || 0));
  while (usados.has(fila.prefixo + String(n).padStart(3, '0'))) n++;
  return n;
}
// Senhas tiradas num kiosk sem ligação ao servidor: entram na fila pela hora real em que foram tiradas
function importarSenhaOffline(lojaId, x) {
  const loja = getLoja(lojaId);
  const id = String(x.id || '');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return { id, erro: 'id inválido' };
  const ja = db.senhas.find(s => s.id === id); if (ja) return { id, codigo: ja.codigo }; // já importada (reenvio)
  const fila = loja.filas.find(f => f.id === x.fila); if (!fila) return { id, erro: 'fila inexistente' };
  const criada = Math.min(Date.now(), Math.round(+x.criada || Date.now()));
  if (diaDe(criada) !== hoje()) return { id, erro: 'senha de outro dia' };
  const n = proximoNumero(lojaId, fila, String(x.codigo || '').toUpperCase());
  const codigo = fila.prefixo + String(n).padStart(3, '0');
  const np = fila.modoMesa ? Math.min(fila.maxPessoas, Math.max(1, Math.round(+x.pessoas || 2))) : 0;
  const s = { id, loja: lojaId, fila: fila.id, origem: fila.id, dia: hoje(), numero: n, codigo, canal: 'kiosk', digital: false, offline: true,
    estado: 'espera', criada, chamada: null, fim: null, balcao: null, chamadas: 0, ...(np ? { pessoas: np } : {}) };
  db.senhas.push(s); s.aFrenteInicial = estadoSenha(s).aFrente;
  return { id, codigo, mudouCodigo: codigo !== String(x.codigo || '').toUpperCase() };
}

function novaSenha(lojaId, filaId, canal = 'kiosk', pessoas) {
  const loja = getLoja(lojaId);
  if (!loja.modulos.senhas) throw new Error('Esta loja não usa o sistema de senhas');
  const fila = loja.filas.find(f => f.id === filaId && f.ativa !== false);
  if (!fila) throw new Error('Fila inválida');
  if (!loja.modulos.senhas) throw new Error('Esta loja não usa o sistema de senhas');
  if (canal === 'remoto' && !loja.senhaRemota) throw new Error('Senha pelo telemóvel desativada nesta loja');
  if (!lojaAberta(loja)) throw new Error(`De momento estamos fechados. ${proximaAbertura(loja)}`.trim());
  const motivo = motivoFila(loja, fila); if (motivo) throw new Error(`${fila.nome}: ${motivo}`);
  const np = Math.round(+pessoas || 0);
  if (fila.modoMesa && (np < 1 || np > fila.maxPessoas)) throw new Error(`Indique quantas pessoas são (1 a ${fila.maxPessoas})`);
  const n = proximoNumero(lojaId, fila);
  const s = {
    id: crypto.randomUUID(), loja: lojaId, fila: filaId, origem: filaId, dia: hoje(), numero: n,
    codigo: fila.prefixo + String(n).padStart(3, '0'), canal, digital: canal === 'remoto',
    estado: 'espera', criada: Date.now(), chamada: null, fim: null, balcao: null, chamadas: 0,
    ...(fila.modoMesa ? { pessoas: np } : {}),
  };
  db.senhas.push(s);
  s.aFrenteInicial = estadoSenha(s).aFrente;
  save();
  return { ...estadoSenha(s), url: `${urlPublica()}/s?id=${s.id}`, filaNome: fila.nome };
}

function fecharAtual(lojaId, balcaoId, novo = 'atendida') {
  const a = senhasHoje(lojaId).find(s => s.balcao === balcaoId && s.estado === 'chamada');
  if (a) { a.estado = novo; a.fim = Date.now(); }
  return a;
}
function marcarChamada(s, balcaoId) {
  s.estado = 'chamada'; s.chamada = Date.now(); s.balcao = balcaoId; s.chamadas = (s.chamadas || 0) + 1; s.fim = null;
}
function chamarSeguinte(lojaId, balcaoId, filas, manual) {
  const loja = getLoja(lojaId);
  if (manual && !loja.chamada.escolhaBalcao) throw new Error('A escolha da fila no balcão está desligada');
  const b = loja.balcoes.find(x => x.id === balcaoId); if (b) b.pausa = false;
  fecharAtual(lojaId, balcaoId);
  const permitidas = filas?.length ? filas : b?.filas?.length ? b.filas : null;
  const { s, ciclo } = escolherProxima(loja, filasEmEspera(loja), loja.ciclo || 0, permitidas);
  if (s) { if (!manual) loja.ciclo = ciclo; marcarChamada(s, balcaoId); anunciar(lojaId, s); }
  save(); return s || null;
}
function chamarCodigo(lojaId, balcaoId, codigo) {
  const s = senhasHoje(lojaId).find(x => x.codigo === codigo.toUpperCase() && ['espera', 'ausente'].includes(x.estado));
  if (!s) throw new Error('Senha não encontrada ou já atendida');
  fecharAtual(lojaId, balcaoId); marcarChamada(s, balcaoId); anunciar(lojaId, s); save(); return s;
}
function senhaAtiva(lojaId, balcaoId) {
  const s = senhasHoje(lojaId).find(x => x.balcao === balcaoId && x.estado === 'chamada');
  if (!s) throw new Error('Sem senha ativa neste balcão');
  return s;
}

// ---------------------------------------------------------------- estatísticas, previsão e sugestões
function estatisticas(lojaId, dias = 1) {
  const loja = getLoja(lojaId);
  const desde = diaDe(Date.now() - (dias - 1) * 864e5);
  const l = db.senhas.filter(s => s.loja === lojaId && s.dia >= desde);
  const esperas = l.filter(s => s.chamada).map(s => (s.chamada - s.criada) / 1000);
  const atend = l.filter(s => s.fim && s.chamada && s.estado === 'atendida').map(s => (s.fim - s.chamada) / 1000);
  const porHora = Array.from({ length: 24 }, (_, h) => ({ hora: h, senhas: 0 }));
  l.forEach(s => porHora[new Date(s.criada).getHours()].senhas++);
  const notas = l.filter(s => s.nota);
  const porFila = loja.filas.map(f => {
    const x = l.filter(s => s.fila === f.id);
    return { id: f.id, fila: f.nome, cor: f.cor, total: x.length,
      esperaMedia: media(x.filter(s => s.chamada).map(s => (s.chamada - s.criada) / 1000)),
      atendMedio: media(x.filter(s => s.fim && s.estado === 'atendida').map(s => (s.fim - s.chamada) / 1000)) };
  });
  const porBalcao = loja.balcoes.map(b => {
    const x = l.filter(s => s.balcao === b.id);
    const n = x.filter(s => s.nota).map(s => s.nota);
    return { balcao: b.nome, atendidas: x.filter(s => s.estado === 'atendida').length,
      atendMedio: media(x.filter(s => s.fim && s.estado === 'atendida').map(s => (s.fim - s.chamada) / 1000)),
      satisfacao: n.length ? media(n) : null };
  });
  const distNotas = [1, 2, 3, 4, 5].map(n => notas.filter(s => s.nota === n).length);
  return {
    dias, total: l.length, atendidas: l.filter(s => s.estado === 'atendida').length,
    ausentes: l.filter(s => s.estado === 'ausente').length, desistencias: l.filter(s => s.estado === 'desistiu').length,
    digitais: l.filter(s => s.digital).length,
    esperaMedia: media(esperas), esperaMax: esperas.length ? Math.max(...esperas) : 0, atendMedio: media(atend),
    satisfacao: notas.length ? media(notas.map(s => s.nota)) : null, avaliacoes: notas.length, distNotas,
    comentarios: notas.filter(s => s.comentario).sort((a, b) => b.fim - a.fim).slice(0, 12)
      .map(s => ({ nota: s.nota, comentario: s.comentario, codigo: s.codigo, dia: s.dia, balcao: nomeBalcao(loja, s.balcao) })),
    porHora, porFila, porBalcao,
  };
}

function previsao(lojaId) {
  const loja = getLoja(lojaId);
  const agora = new Date();
  const dow = agora.getDay();
  // Média por hora nos mesmos dias da semana das últimas 8 semanas
  const diasRef = [];
  for (let w = 1; w <= 8; w++) diasRef.push(diaDe(Date.now() - w * 7 * 864e5));
  const hist = db.senhas.filter(s => s.loja === lojaId && diasRef.includes(s.dia));
  const diasComDados = new Set(hist.map(s => s.dia)).size || 1;
  const prevHora = Array(24).fill(0); hist.forEach(s => prevHora[new Date(s.criada).getHours()]++);
  const hojeHora = Array(24).fill(0); senhasHoje(lojaId).forEach(s => hojeHora[new Date(s.criada).getHours()]++);
  const horas = prevHora.map((v, h) => ({ hora: h, previsto: +(v / diasComDados).toFixed(1), real: hojeHora[h] }));

  // Sugestões automáticas
  const sug = [];
  const tAt = media(hist.filter(s => s.fim && s.estado === 'atendida').map(s => (s.fim - s.chamada) / 1000)) || 180;
  const futuras = horas.filter(h => h.hora >= agora.getHours() && h.previsto > 0);
  const pico = futuras.sort((a, b) => b.previsto - a.previsto)[0];
  if (pico) {
    const nec = Math.max(1, Math.ceil((pico.previsto * tAt) / 3600 / 0.8)); // 80% de ocupação alvo
    sug.push({ tipo: nec > loja.balcoes.length ? 'alerta' : 'info', icone: 'pico',
      titulo: `Pico previsto às ${pico.hora}h`,
      texto: `Cerca de ${Math.round(pico.previsto)} senhas nessa hora. Recomenda-se ${nec} balcão${nec > 1 ? 'ões' : ''} aberto${nec > 1 ? 's' : ''}${nec > loja.balcoes.length ? ` (tem ${loja.balcoes.length} configurados)` : ''}.` });
  }
  const hAtual = agora.getHours();
  const realAteAgora = horas.slice(0, hAtual + 1).reduce((s, h) => s + h.real, 0);
  const prevAteAgora = horas.slice(0, hAtual + 1).reduce((s, h) => s + h.previsto, 0);
  if (prevAteAgora >= 10) {
    const dif = Math.round(((realAteAgora - prevAteAgora) / prevAteAgora) * 100);
    if (Math.abs(dif) >= 15) sug.push({ tipo: dif > 0 ? 'alerta' : 'ok', icone: dif > 0 ? 'subir' : 'descer',
      titulo: `Movimento ${dif > 0 ? 'acima' : 'abaixo'} do normal`,
      texto: `Hoje há ${Math.abs(dif)}% ${dif > 0 ? 'mais' : 'menos'} clientes do que é habitual a esta hora (${realAteAgora} vs ~${Math.round(prevAteAgora)}).` });
  }
  const e7 = estatisticas(lojaId, 7), e1 = estatisticas(lojaId, 1);
  if (e1.atendidas >= 10 && e7.esperaMedia > 0) {
    const r = e1.esperaMedia / e7.esperaMedia;
    if (r > 1.25) sug.push({ tipo: 'alerta', icone: 'relogio', titulo: 'Espera mais longa hoje',
      texto: `Espera média de ${Math.round(e1.esperaMedia / 60)} min, ${Math.round((r - 1) * 100)}% acima da média semanal.` });
  }
  if (e7.total > 30 && e7.ausentes / e7.total > 0.03) sug.push({ tipo: 'info', icone: 'telemovel', titulo: 'Clientes a desistir da fila',
    texto: `${Math.round((e7.ausentes / e7.total) * 100)}% das senhas ficaram ausentes esta semana. Divulgue a senha no telemóvel: o cliente é avisado quando estiver perto.` });
  const lenta = e7.porFila.filter(f => f.total > 10).sort((a, b) => b.esperaMedia - a.esperaMedia)[0];
  if (lenta && e7.porFila.length > 1) sug.push({ tipo: 'info', icone: 'fila', titulo: `"${lenta.fila}" é a fila mais demorada`,
    texto: `Espera média de ${Math.round(lenta.esperaMedia / 60)} min nos últimos 7 dias. Considere dedicar um balcão a esta fila nas horas de pico.` });
  if (e7.satisfacao) sug.push({ tipo: e7.satisfacao >= 4.2 ? 'ok' : 'alerta', icone: 'estrela', titulo: `Satisfação de ${e7.satisfacao.toFixed(1)} / 5`,
    texto: `${e7.avaliacoes} avaliações nos últimos 7 dias${e7.satisfacao >= 4.2 ? '. Os clientes estão satisfeitos!' : '. Veja os comentários nas estatísticas.'}` });
  return { horas, sugestoes: sug, diaSemana: dow, semanasRef: diasComDados };
}

// ---------------------------------------------------------------- QR code (SVG)
function qrSVG(texto, cor = '#000') {
  const q = new QRCode(-1, QRLevel.M); q.addData(texto); q.make();
  const n = q.getModuleCount(), m = 2; let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + m} ${r + m}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 2 * m} ${n + 2 * m}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="${cor}"/></svg>`;
}

// ---------------------------------------------------------------- tempo real
const subsLoja = new Map(); // lojaId -> Set(res)
const subsSenha = new Map(); // senhaId -> Set(res)
const enviar = (res, ev, d) => res.write(`event: ${ev}\ndata: ${JSON.stringify(d)}\n\n`);
function difundir(lojaId) {
  try { verificarAvisos(lojaId); } catch (er) { console.error('[avisos]', er.message); }
  const e = estado(lojaId);
  subsLoja.get(lojaId)?.forEach(r => enviar(r, 'estado', e));
  senhasHoje(lojaId).forEach(s => subsSenha.get(s.id)?.forEach(r => enviar(r, 'senha', estadoSenha(s))));
}
function anunciar(lojaId, s, repeticao = false) {
  const loja = getLoja(lojaId);
  subsLoja.get(lojaId)?.forEach(r => enviar(r, 'chamada', { codigo: s.codigo, fila: s.fila, balcao: s.balcao, balcaoNome: s.destino || nomeBalcao(loja, s.balcao), pessoas: s.pessoas || null, repeticao }));
}
// Presença das TVs (para saber que ecrãs estão ligados)
const presenca = new Map(); // "loja|tv" -> { n, visto }
function presencaLoja(loja) {
  return Object.fromEntries(loja.tvs.map(t => { const p = presenca.get(`${loja.id}|${t.id}`); return [t.id, { online: !!p?.n, visto: p?.visto || null }]; }));
}
let presT;
function marcarPresenca(lojaId, tvId, delta) {
  const k = `${lojaId}|${tvId}`, p = presenca.get(k) || { n: 0, visto: null };
  p.n = Math.max(0, p.n + delta); p.visto = Date.now(); presenca.set(k, p);
  clearTimeout(presT); presT = setTimeout(() => difundir(lojaId), 300);
}
function sse(req, res, mapa, chave, primeiro) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  primeiro();
  if (!mapa.has(chave)) mapa.set(chave, new Set());
  mapa.get(chave).add(res);
  req.on('close', () => { mapa.get(chave)?.delete(res); if (!mapa.get(chave)?.size) mapa.delete(chave); });
}
setInterval(() => [subsLoja, subsSenha].forEach(m => m.forEach(set => set.forEach(r => r.write(': ping\n\n')))), 25000);

// ================================================================ UTILIZADORES, SESSÕES E LICENÇAS
const rid = () => crypto.randomBytes(9).toString('base64url');
function hashPass(p, sal = crypto.randomBytes(16).toString('hex')) { return sal + ':' + crypto.scryptSync(String(p), sal, 32).toString('hex'); }
function verificaPass(p, h) {
  const [sal, x] = String(h || '').split(':'); if (!sal || !x) return false;
  const y = crypto.scryptSync(String(p), sal, 32), xb = Buffer.from(x, 'hex');
  return xb.length === y.length && crypto.timingSafeEqual(xb, y);
}
function prepararDb() {
  db.utilizadores = db.utilizadores || []; db.sessoes = db.sessoes || []; db.equipamentos = db.equipamentos || [];
  db.config = { precoPadrao: 15, nomeEmpresa: 'Vez', ...(db.config || {}) };
  db.config.precos = { tv: db.config.precoPadrao, kiosk: db.config.precoPadrao, servidor: db.config.precoPadrao, ...(db.config.precos || {}) };
  db.config.descontos = Array.isArray(db.config.descontos) ? db.config.descontos : [];
  db.config.alertas = { offlineMin: 10, ecras: true, canal: 'nenhum', telefone: '', email: '', ...(db.config.alertas || {}) };
  db.config.smtp = db.config.smtp || {};
  db.alertas = db.alertas || []; db.auditoria = db.auditoria || []; db.versoes = db.versoes || {};
  db.lojas.forEach(l => { if (l.suspensa === undefined) l.suspensa = false; });
  if (!db.utilizadores.some(u => u.papel === 'fornecedor')) {
    const pass = process.env.VEZ_ADMIN_PASSWORD || crypto.randomBytes(6).toString('base64url');
    db.utilizadores.push({ id: rid(), nome: 'Administrador', utilizador: 'admin', hash: hashPass(pass), papel: 'fornecedor', lojas: [], criado: Date.now() });
    fs.writeFileSync(path.join(DADOS_DIR, 'PRIMEIRO-ACESSO.txt'),
      `Vez — primeiro acesso\r\n\r\nUtilizador: admin\r\nPalavra-passe: ${pass}\r\n\r\nEntre em http://localhost:${PORT}/login e mude a palavra-passe em Fornecedor > Utilizadores.\r\nDepois de guardar a palavra-passe num local seguro, apague este ficheiro.\r\n`);
    console.log(`\n  PRIMEIRO ACESSO → utilizador: admin   palavra-passe: ${pass}\n  (também guardado em PRIMEIRO-ACESSO.txt)\n`);
  }
  db.sessoes = db.sessoes.filter(s => s.expira > Date.now());
  save();
}
prepararDb();

function lerCookies(req) {
  return Object.fromEntries(String(req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(c => c[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
}
function utilizadorDe(req) {
  const t = lerCookies(req).vez_sessao; if (!t) return null;
  const s = db.sessoes.find(x => x.token === t && x.expira > Date.now()); if (!s) return null;
  return db.utilizadores.find(u => u.id === s.u) || null;
}
const podeLoja = (u, lojaId) => !!u && (u.papel === 'fornecedor' || (u.lojas || []).includes(lojaId));
const publicoU = u => u && ({ id: u.id, nome: u.nome, utilizador: u.utilizador, papel: u.papel, lojas: u.lojas || [], criado: u.criado, ultimoAcesso: u.ultimoAcesso || null });
const tentativas = new Map(); // ip -> { n, ate }

// ---- Equipamentos (TVs licenciadas)
const ALFA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function novoCodigo() {
  let c; do { c = Array.from({ length: 6 }, () => ALFA[crypto.randomInt(ALFA.length)]).join(''); c = c.slice(0, 3) + '-' + c.slice(3); }
  while (db.equipamentos.some(e => e.codigo === c)); return c;
}
const conexoesEquip = new Map(); // id -> Set({ res, inst, ip, desde })
function estadoEquip(e) {
  const loja = e.loja ? getLoja(e.loja) : null;
  let estado = e.estado, motivo = null;
  if (estado === 'ativo' && !loja) { estado = 'pendente'; }
  else if (estado === 'ativo' && loja.suspensa) { estado = 'suspenso'; motivo = 'cliente'; }
  else if (estado === 'suspenso') motivo = 'equipamento';
  const tvOk = loja && loja.tvs.some(t => t.id === e.tv);
  return { estado, motivo, codigo: estado === 'pendente' ? e.codigo : null, nome: e.nome || null, funcao: ['kiosk', 'servidor'].includes(e.funcao) ? e.funcao : 'tv',
    loja: estado === 'ativo' ? e.loja : null, tv: estado === 'ativo' ? (tvOk ? e.tv : loja.tvs[0].id) : null,
    lojaNome: loja ? loja.nome : null, contacto: db.config.contacto || '' };
}
function difundirEquip(id) {
  const e = db.equipamentos.find(x => x.id === id); const set = conexoesEquip.get(id); if (!e || !set) return;
  const st = estadoEquip(e);
  set.forEach(c => enviar(c.res, 'equip', c.duplicado ? { ...st, estado: 'duplicado' } : st));
}
function difundirEquipsLoja(lojaId) { db.equipamentos.filter(e => e.loja === lojaId).forEach(e => difundirEquip(e.id)); }
// Deteção de cópias: o mesmo equipamento ligado em dois sítios ao mesmo tempo durante mais de 90 s
setInterval(() => {
  conexoesEquip.forEach((set, id) => {
    const lista = [...set].sort((a, b) => a.desde - b.desde);
    const insts = new Set(lista.map(c => c.inst));
    const e = db.equipamentos.find(x => x.id === id); if (!e) return;
    if (insts.size > 1 && Date.now() - lista[1].desde > 90e3) {
      lista.slice(1).forEach(c => { if (c.inst !== lista[0].inst && !c.duplicado) { c.duplicado = true; } });
      if (!e.alertaCopia) { e.alertaCopia = Date.now(); save(); }
      difundirEquip(id);
    }
  });
}, 30e3);
function onlineEquip(id) { const s = conexoesEquip.get(id); return !!(s && s.size); }
function limparPendentes() {
  const n = db.equipamentos.length;
  db.equipamentos = db.equipamentos.filter(e => e.estado !== 'pendente' || onlineEquip(e.id) || Date.now() - (e.visto || e.criado) < 7 * 864e5);
  if (n !== db.equipamentos.length) save();
}
setInterval(limparPendentes, 3600e3);

function resumoFornecedor() {
  const preco = l => (l.precoLicenca ?? db.config.precoPadrao);
  return {
    config: { ...db.config, smtp: configSmtpPublica(), voz: configVozPublica(), mensagens: undefined },
    alertasNovos: db.alertas.filter(x => !x.loja && !x.lido).length,
    equipamentos: db.equipamentos.map(e => ({ ...e, ...{ online: onlineEquip(e.id), conexoes: (conexoesEquip.get(e.id) || new Set()).size,
      efetivo: estadoEquip(e).estado, lojaNome: e.loja ? getLoja(e.loja)?.nome : null,
      ...(e.funcao === 'servidor' && getLoja(e.loja) ? { sincOnline: !!e.sincVisto && Date.now() - e.sincVisto < 60e3, sincEmDia: e.sincVersao === versaoConfig(getLoja(e.loja)), sincVisto: e.sincVisto || null } : {}),
      tvNome: e.funcao === 'servidor' ? '🖥️ Servidor da loja' + (e.locais?.length ? ` + ${e.locais.filter(x => x.funcao === 'tv').length} TV · ${e.locais.filter(x => x.funcao === 'kiosk').length} kiosk` : '') : e.funcao === 'kiosk' ? '🎫 Kiosk' : e.loja ? getLoja(e.loja)?.tvs.find(t => t.id === e.tv)?.nome : null } })).sort((a, b) => (b.visto || 0) - (a.visto || 0)),
    lojas: db.lojas.map(l => {
      const ativos = db.equipamentos.filter(e => e.loja === l.id && e.estado === 'ativo');
      ativos.push(...ativos.filter(e => e.funcao === 'servidor').flatMap(e => e.locais || []));
      const fat = faturaLoja(l);
      return { fatura: { subtotal: fat.subtotal, pct: fat.pct, desconto: fat.desconto, msgs: fat.msgs, n: fat.linhas.length,
          porTipo: ['tv', 'kiosk', 'servidor'].map(t => ({ tipo: t, n: fat.linhas.filter(x => x.funcao === t).length, preco: precoEquip(l, t) })) },
        teste: l.teste || null, emTeste: emTeste(l), motivoSuspensao: l.motivoSuspensao || null, contrato: l.contrato, id: l.id, nome: l.nome, setor: l.setor, corMarca: l.corMarca, modulos: l.modulos, suspensa: !!l.suspensa,
        precoLicenca: l.precoLicenca ?? null, precoEfetivo: preco(l), licencas: ativos.length, online: ativos.filter(e => onlineEquip(e.id)).length,
        mensagensMes: db.usoMensagens[`${l.id}|${mesAtual()}`] || 0, avisosPermitido: l.avisos.permitido, soPortal: !!l.soPortal, soConteudos: l.modulos.senhas === false,
        mensal: fat.total,
        tvs: l.tvs.map(t => ({ id: t.id, nome: t.nome })), notas: l.notas || '' };
    }),
    utilizadores: db.utilizadores.map(publicoU),
  };
}
function csvFaturacao() {
  const L = [['Cliente', 'Identificador', 'Equipamento', 'Tipo', 'Plataforma', 'Modelo', 'Ativado em', 'Estado', 'Preço mensal (€)']];
  const num = v => String(+(+v).toFixed(2)).replace('.', ',');
  const TIPO = { tv: 'TV', kiosk: 'Kiosk', servidor: 'Servidor da loja' };
  let total = 0;
  db.lojas.forEach(l => {
    const f = faturaLoja(l), est = l.suspensa ? 'Cliente suspenso' : f.teste ? 'Teste grátis' : 'Ativo', gratis = l.suspensa || f.teste;
    f.linhas.forEach(x => L.push([l.nome, l.id, x.nome, TIPO[x.funcao] || 'TV', x.plataforma, x.modelo, x.ativado ? new Date(x.ativado).toLocaleDateString('pt-PT') : '', est, num(gratis ? 0 : x.preco)]));
    if (f.desconto && !gratis) L.push([l.nome, l.id, `Desconto de volume (${f.pct}% · ${f.linhas.length} equipamentos)`, '', '', '', '', 'Desconto', num(-f.desconto)]);
    if (f.nMsg && !gratis) L.push([l.nome, l.id, `Mensagens SMS/WhatsApp (${mesAtual()})`, `${f.nMsg} mensagens`, '', '', '', 'Consumo', num(f.msgs)]);
    total += f.total;
  });
  L.push([], ['', '', '', '', '', '', '', 'TOTAL', num(total)]);
  return '﻿' + L.map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
}

// ================================================================ WIDGETS (conteúdos dinâmicos nas TVs)
function normWidget(w = {}) {
  const t = ['tempo', 'noticias', 'menu', 'anuncio', 'contagem', 'social', 'horario'].includes(w.tipo) ? w.tipo : 'anuncio';
  const str = (v, n = 200) => String(v == null ? '' : v).slice(0, n);
  const lista = (v, f, n = 20) => (Array.isArray(v) ? v : []).slice(0, n).map(f);
  const base = { tipo: t, tema: ['marca', 'escuro', 'claro'].includes(w.tema) ? w.tema : 'marca' };
  switch (t) {
    case 'tempo': return { ...base, cidade: str(w.cidade, 80), lat: +w.lat || null, lon: +w.lon || null, local: str(w.local, 120) };
    case 'noticias': return { ...base, fonte: str(w.fonte, 300), nomeFonte: str(w.nomeFonte, 60), quantas: Math.min(8, Math.max(2, +w.quantas || 5)) };
    case 'menu': return { ...base, titulo: str(w.titulo, 80), subtitulo: str(w.subtitulo, 120), rodape: str(w.rodape, 160),
      itens: lista(w.itens, i => ({ nome: str(i.nome, 80), desc: str(i.desc, 140), preco: str(i.preco, 20), destaque: !!i.destaque }), 14) };
    case 'anuncio': return { ...base, emoji: str(w.emoji, 8), etiqueta: str(w.etiqueta, 40), titulo: str(w.titulo, 120), texto: str(w.texto, 300), preco: str(w.preco, 30) };
    case 'contagem': return { ...base, titulo: str(w.titulo, 100), alvo: str(w.alvo, 20), fim: str(w.fim, 120) };
    case 'social': return { ...base, rede: ['instagram', 'facebook', 'tiktok', 'site', 'google'].includes(w.rede) ? w.rede : 'instagram',
      utilizador: str(w.utilizador, 80), url: str(w.url, 300), texto: str(w.texto, 140) };
    case 'horario': return { ...base, titulo: str(w.titulo, 80), nota: str(w.nota, 160), linhas: lista(w.linhas, l => ({ dia: str(l.dia, 40), horas: str(l.horas, 60) }), 10) };
  }
}
// Cache dos dados externos (meteorologia e notícias) — 15 min, e mantém a última versão boa se a internet falhar
const cacheExterno = new Map();
async function obterExterno(chave, fn, minutos = 15) {
  const c = cacheExterno.get(chave);
  if (c && Date.now() - c.t < minutos * 60e3) return c.d;
  try { const d = await fn(); cacheExterno.set(chave, { t: Date.now(), d }); return d; }
  catch (e) { if (c) return c.d; throw e; }
}
async function buscar(url, tipo = 'json') {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 10000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'VezPlayer/1.0 (+gestao de filas)' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return tipo === 'json' ? r.json() : r.text();
  } finally { clearTimeout(t); }
}
async function geocodificar(cidade) {
  const d = await buscar(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cidade)}&count=1&language=pt&format=json`);
  const r = d.results && d.results[0]; if (!r) throw new Error(`Não encontrei a localidade "${cidade}"`);
  return { lat: r.latitude, lon: r.longitude, local: [r.name, r.admin1, r.country].filter(Boolean).join(', ') };
}
async function dadosTempo(w) {
  if (!w.lat || !w.lon) throw new Error('Localidade por definir');
  return obterExterno(`tempo|${w.lat}|${w.lon}`, async () => {
    const d = await buscar(`https://api.open-meteo.com/v1/forecast?latitude=${w.lat}&longitude=${w.lon}&current=temperature_2m,weather_code,wind_speed_10m,relative_humidity_2m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=5`);
    return { atual: { temp: d.current.temperature_2m, codigo: d.current.weather_code, vento: d.current.wind_speed_10m, humidade: d.current.relative_humidity_2m },
      dias: d.daily.time.map((dia, i) => ({ dia, codigo: d.daily.weather_code[i], max: d.daily.temperature_2m_max[i], min: d.daily.temperature_2m_min[i], chuva: d.daily.precipitation_probability_max[i] })) };
  });
}
function textoXml(s) {
  return String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/\s+/g, ' ').trim();
}
async function dadosNoticias(w) {
  if (!/^https?:\/\//.test(w.fonte)) throw new Error('Fonte de notícias inválida');
  return obterExterno(`rss|${w.fonte}`, async () => {
    const xml = await buscar(w.fonte, 'text');
    const itens = (xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/g) || []).slice(0, 12).map(it => {
      const tag = n => { const m = it.match(new RegExp(`<${n}[^>]*>([\\s\\S]*?)<\\/${n}>`)); return m ? textoXml(m[1]) : ''; };
      const img = (it.match(/<(?:media:content|media:thumbnail|enclosure)[^>]+url="([^"]+)"/) || [])[1] || '';
      return { titulo: tag('title'), data: tag('pubDate') || tag('updated') || tag('dc:date'), imagem: /\.(jpe?g|png|webp)/i.test(img) ? img : '' };
    }).filter(i => i.titulo);
    const canal = (xml.match(/<channel>[\s\S]*?<title>([\s\S]*?)<\/title>/) || xml.match(/<feed[\s\S]*?<title[^>]*>([\s\S]*?)<\/title>/) || [])[1];
    return { fonte: textoXml(canal || ''), itens };
  });
}

// ================================================================ AVISOS POR SMS / WHATSAPP
function prepararMensagens() {
  db.config.mensagens = { fornecedor: 'simulacao', precoMensagem: 0.08, twilio: {}, meta: {}, ...(db.config.mensagens || {}) };
  db.mensagens = db.mensagens || []; db.usoMensagens = db.usoMensagens || {}; db.conversas = db.conversas || {};
  db.lojas.forEach(l => { l.avisos = normAvisos(l.avisos); });
}
function normAvisos(a = {}) {
  return {
    permitido: !!a.permitido,           // o fornecedor ativa este extra (pago) para o cliente
    ativo: a.ativo !== false,           // o cliente pode desligar
    canais: Array.isArray(a.canais) && a.canais.length ? a.canais.filter(c => ['sms', 'whatsapp'].includes(c)) : ['sms', 'whatsapp'],
    quando: Math.min(10, Math.max(1, +a.quando || 2)),
    numeroWhatsapp: String(a.numeroWhatsapp || '').replace(/[^\d+]/g, '').slice(0, 20),
    textoConfirmacao: String(a.textoConfirmacao || '{loja}: a sua senha é {senha}. Tem {faltam} pessoa(s) à frente (~{minutos} min). Avisamos quando estiver perto. Acompanhe: {link}').slice(0, 300),
    textoQuase: String(a.textoQuase || '{loja}: está quase! Senha {senha}, faltam {faltam}. Dirija-se à loja.').slice(0, 300),
    textoChamada: String(a.textoChamada || '{loja}: é a sua vez! Senha {senha} → {balcao}.').slice(0, 300),
  };
}
prepararMensagens();
const avisosAtivos = loja => loja.avisos.permitido && loja.avisos.ativo && !loja.suspensa;
function normalizarTelefone(t) {
  let n = String(t || '').replace(/[^\d+]/g, '');
  if (n.startsWith('00')) n = '+' + n.slice(2);
  if (/^9\d{8}$/.test(n) || /^2\d{8}$/.test(n)) n = '+351' + n;   // números portugueses
  if (!/^\+\d{8,15}$/.test(n)) throw new Error('Número de telemóvel inválido');
  return n;
}
const mascarar = n => String(n || '').replace(/^(\+\d{3})\d+(\d{3})$/, '$1 ••• ••$2');
const mesAtual = () => hoje().slice(0, 7);
function preencher(texto, loja, s, extra = {}) {
  const st = s ? estadoSenha(s) : {};
  const v = { loja: loja.nome, senha: s ? s.codigo : '', faltam: st.aFrente != null ? st.aFrente : '', minutos: st.esperaMin || 1,
    balcao: s && (s.destino || (s.balcao ? nomeBalcao(loja, s.balcao) : '')) || 'balcão', fila: st.fila ? st.fila.nome : '', link: s ? `${urlPublica()}/s?id=${s.id}` : '', ...extra };
  return texto.replace(/\{(\w+)\}/g, (m, k) => (v[k] !== undefined ? v[k] : m));
}
async function enviarMensagem(loja, para, canal, texto, senhaId) {
  const cfg = db.config.mensagens;
  const reg = { id: rid(), loja: loja.id, para, canal, texto, data: Date.now(), estado: 'a enviar', fornecedor: cfg.fornecedor, senha: senhaId || null };
  db.mensagens.unshift(reg); if (db.mensagens.length > 1000) db.mensagens.length = 1000;
  const k = `${loja.id}|${mesAtual()}`; db.usoMensagens[k] = (db.usoMensagens[k] || 0) + 1; save();
  try {
    if (cfg.fornecedor === 'twilio') {
      const t = cfg.twilio;
      if (!t.sid || !t.token) throw new Error('Twilio por configurar');
      const de = canal === 'whatsapp' ? `whatsapp:${t.deWhatsapp}` : t.deSms;
      const corpo = new URLSearchParams({ To: canal === 'whatsapp' ? `whatsapp:${para}` : para, From: de, Body: texto });
      const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(t.sid)}/Messages.json`, { method: 'POST',
        headers: { Authorization: 'Basic ' + Buffer.from(`${t.sid}:${t.token}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' }, body: corpo });
      const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.message || 'Erro Twilio ' + r.status);
    } else if (cfg.fornecedor === 'meta') {
      if (canal !== 'whatsapp') throw new Error('A Meta só envia WhatsApp (use a Twilio para SMS)');
      const m = cfg.meta; if (!m.token || !m.phoneId) throw new Error('WhatsApp Business por configurar');
      const r = await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(m.phoneId)}/messages`, { method: 'POST',
        headers: { Authorization: `Bearer ${m.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: para.replace('+', ''), type: 'text', text: { body: texto } }) });
      const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error((d.error && d.error.message) || 'Erro Meta ' + r.status);
    }
    reg.estado = cfg.fornecedor === 'simulacao' ? 'simulado' : 'enviado';
  } catch (e) { reg.estado = 'erro'; reg.erro = e.message; console.error('[mensagem]', e.message); }
  save();
  return reg;
}
// Disparos automáticos (chamado sempre que o estado da loja muda)
function verificarAvisos(lojaId) {
  const loja = getLoja(lojaId); if (!loja || !avisosAtivos(loja)) return;
  senhasHoje(lojaId).forEach(s => {
    if (!s.telefone) return;
    s.avisos = s.avisos || {};
    if (s.estado === 'espera' && !s.avisos.quase) {
      const st = estadoSenha(s);
      if (st.aFrente <= loja.avisos.quando && (s.aFrenteInicial || 0) > loja.avisos.quando) {
        s.avisos.quase = Date.now(); enviarMensagem(loja, s.telefone, s.canalAviso, preencher(loja.avisos.textoQuase, loja, s), s.id);
      }
    }
    if (s.estado === 'chamada' && s.avisos.chamadaN !== s.chamadas) {
      s.avisos.chamadaN = s.chamadas; enviarMensagem(loja, s.telefone, s.canalAviso, preencher(loja.avisos.textoChamada, loja, s), s.id);
    }
    // Privacidade: o número é apagado assim que o atendimento termina
    if (['atendida', 'desistiu'].includes(s.estado)) { s.telefone = null; s.telefoneMascarado = s.telefoneMascarado || null; }
  });
}
// Limite anti-abuso: no máximo 3 avisos por número por hora e 120 por loja por hora
const usoNumero = new Map();
function registarAviso(loja, s, telefone, canal) {
  if (!avisosAtivos(loja)) throw new Error('Avisos por SMS/WhatsApp não disponíveis nesta loja');
  if (!loja.avisos.canais.includes(canal)) throw new Error('Canal não disponível');
  const n = normalizarTelefone(telefone);
  const agora = Date.now(), h = (usoNumero.get(n) || []).filter(t => agora - t < 3600e3);
  if (h.length >= 3) throw new Error('Este número já pediu vários avisos. Tente mais tarde.');
  const lojaHora = db.mensagens.filter(m => m.loja === loja.id && agora - m.data < 3600e3).length;
  if (lojaHora >= 120 * 3) throw new Error('Limite de mensagens atingido. Tente mais tarde.');
  usoNumero.set(n, [...h, agora]);
  if (!['espera', 'chamada'].includes(s.estado)) throw new Error('Esta senha já não está ativa');
  Object.assign(s, { telefone: n, canalAviso: canal, telefoneMascarado: mascarar(n), digital: true, avisos: {} });
  save();
  enviarMensagem(loja, n, canal, preencher(loja.avisos.textoConfirmacao, loja, s), s.id);
  return { ok: true, para: mascarar(n), canal };
}
// Conversa para tirar senha por mensagem: "SENHA <loja>" → menu → número da fila
async function receberMensagem(de, texto, canal) {
  const n = normalizarTelefone(de), t = String(texto || '').trim();
  const conv = db.conversas[n];
  const mPedido = t.match(/^senha\s*([a-z0-9-]*)/i);
  let loja = mPedido ? getLoja((mPedido[1] || '').toLowerCase()) : null;
  if (mPedido && !loja) loja = conv ? getLoja(conv.loja) : (db.lojas.filter(l => avisosAtivos(l) && l.modulos.senhas).length === 1 ? db.lojas.find(l => avisosAtivos(l) && l.modulos.senhas) : null);
  const responder = (l, txt) => enviarMensagem(l || { id: '_sistema', nome: 'Vez' }, n, canal, txt);
  if (loja) {
    if (!avisosAtivos(loja) || !loja.modulos.senhas) return responder(loja, `${loja.nome}: a senha por mensagem não está disponível.`);
    const filas = loja.filas.filter(f => f.ativa !== false);
    db.conversas[n] = { loja: loja.id, desde: Date.now() }; save();
    const est = estado(loja.id);
    return responder(loja, `${loja.nome} 👋 Responda com o número do serviço:\n` + filas.map((f, i) => {
      const fe = est.filas.find(x => x.id === f.id); return `${i + 1} - ${f.nome}${fe && fe.emEspera ? ` (~${fe.esperaEstimadaMin} min)` : ' (sem espera)'}`;
    }).join('\n'));
  }
  if (conv && Date.now() - conv.desde < 30 * 60e3) {
    const l = getLoja(conv.loja); const filas = l.filas.filter(f => f.ativa !== false);
    const f = filas[parseInt(t, 10) - 1];
    if (!f) return responder(l, `Não percebi. Responda com um número de 1 a ${filas.length}.`);
    delete db.conversas[n]; save();
    const r = novaSenha(l.id, f.id, 'remoto');
    const s = db.senhas.find(x => x.id === r.id);
    Object.assign(s, { telefone: n, canalAviso: canal, telefoneMascarado: mascarar(n), canalOrigem: canal, avisos: {} });
    save(); difundir(l.id);
    return responder(l, preencher(l.avisos.textoConfirmacao, l, s));
  }
  return responder(null, 'Olá! Para tirar senha envie SENHA seguido do código da loja (ex.: SENHA brasido).');
}
const segredoMasc = v => (v ? '••••' + String(v).slice(-4) : '');
function configMensagensPublica() {
  const c = db.config.mensagens;
  return { fornecedor: c.fornecedor, precoMensagem: c.precoMensagem,
    twilio: { sid: c.twilio.sid || '', token: segredoMasc(c.twilio.token), deSms: c.twilio.deSms || '', deWhatsapp: c.twilio.deWhatsapp || '' },
    meta: { phoneId: c.meta.phoneId || '', token: segredoMasc(c.meta.token), verifyToken: c.meta.verifyToken || '' },
    webhookTwilio: `${urlPublica()}/api/msg/twilio`, webhookMeta: `${urlPublica()}/api/msg/meta` };
}
function lerTexto(req, limite = 1e6) {
  return new Promise((ok, falha) => { let t = ''; req.on('data', c => { t += c; if (t.length > limite) { falha(new Error('Grande demais')); req.destroy(); } }); req.on('end', () => ok(t)); });
}

// ================================================================ LICENÇA DO SERVIDOR DA LOJA (modo loja)
// O servidor instalado no PC da loja regista-se no servidor central do fornecedor e só funciona depois de ativado.
const ID_SERVIDOR = (process.env.VEZ_ID_SERVIDOR || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60) || null;
function idServidor() {
  if (ID_SERVIDOR && ID_SERVIDOR.length >= 16) return ID_SERVIDOR;
  if (!db.idServidor) { db.idServidor = 'srv-' + crypto.randomBytes(12).toString('hex'); save(); }
  return db.idServidor;
}
const DIAS_SEM_REDE = 14;
function licencaOk() {
  if (!LICENCA_URL) return true;
  const L = db.licencaLocal || {};
  if (L.estado === 'ativo') return true;
  // Sem internet: continua a funcionar até 14 dias desde a última confirmação
  return !!(L.falhaRede && L.ultimoOk && Date.now() - L.ultimoOk < DIAS_SEM_REDE * 864e5 && L.ultimoEstadoConhecido === 'ativo');
}
let licT = null;
let restaurando = false;
async function verificarLicenca() {
  clearTimeout(licT);
  const antes = licencaOk();
  const L = db.licencaLocal = db.licencaLocal || {};
  try {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 15000);
    const r = await fetch(`${LICENCA_URL}/api/equip/registo`, { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: idServidor(), plataforma: 'servidor', modelo: 'Servidor da loja · ' + os.hostname(), versao: '1.0.0', hw: `${os.platform()} ${os.release()}`,
        // Equipamentos ativados nesta loja (TVs e kiosks): o servidor central conta-os para a faturação
        locais: db.equipamentos.filter(e => e.estado === 'ativo').slice(0, 200).map(e => ({ id: e.id, funcao: e.funcao || 'tv', nome: e.nome || e.codigo || '', plataforma: e.plataforma || '', modelo: e.modelo || '', ativado: e.ativado || null })) }) });
    clearTimeout(to);
    const st = await r.json(); if (!r.ok) throw new Error(st.erro || 'HTTP ' + r.status);
    const valido = st.estado === 'ativo' && st.funcao === 'servidor';
    Object.assign(L, { estado: valido ? 'ativo' : (st.estado === 'ativo' ? 'funcao' : st.estado), codigo: st.codigo, motivo: st.motivo, lojaNome: st.lojaNome,
      contacto: st.contacto, ultimoContacto: Date.now(), falhaRede: false, erro: null, ultimoEstadoConhecido: valido ? 'ativo' : st.estado });
    if (valido) L.ultimoOk = Date.now();
    if (valido && st.restaurar && !restaurando) { restaurando = true; restaurarDoCentral().catch(e => console.error('[restaurar]', e.message)).finally(() => { restaurando = false; }); }
  } catch (e) { Object.assign(L, { falhaRede: true, erro: e.message }); if (L.estado === 'ativo') L.estado = 'sem-rede'; }
  save();
  if (antes !== licencaOk()) db.lojas.forEach(l => difundir(l.id));
  licT = setTimeout(verificarLicenca, licencaOk() && !L.falhaRede ? 10 * 60e3 : 20e3);
}
if (LICENCA_URL) setTimeout(verificarLicenca, 1500);
function paginaBloqueio() {
  const L = db.licencaLocal || {};
  const titulo = L.estado === 'suspenso' ? 'Licença suspensa' : L.codigo ? 'Ative este servidor' : 'A verificar a licença…';
  const texto = L.estado === 'suspenso' ? (L.motivo === 'cliente' ? 'O serviço desta conta está suspenso.' : 'Este servidor foi suspenso pelo fornecedor.')
    : L.estado === 'funcao' ? 'No painel do fornecedor, edite este equipamento e escolha a função "Servidor da loja".'
    : L.codigo ? 'Introduza este código no Painel do fornecedor → Ativar equipamento, e escolha "🖥️ Servidor da loja".'
    : L.falhaRede ? 'Sem ligação ao servidor de licenças. Verifique a internet deste computador.' : 'Um momento…';
  return `<!doctype html><html lang="pt-PT"><head><meta charset="utf-8"><meta http-equiv="refresh" content="10"><title>Vez · Licença</title>
<style>body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#07090f;color:#fff;font-family:Segoe UI,Arial,sans-serif;text-align:center}
.c{max-width:900px;padding:40px}.l{font-size:28px;font-weight:900;margin-bottom:40px}.l i{display:inline-block;width:44px;height:44px;line-height:44px;border-radius:12px;background:#ff5a1f;font-style:normal;margin-right:10px}
h1{font-size:48px;margin:0 0 16px}p{font-size:22px;color:#b4bccb}.cod{display:inline-block;font-size:110px;font-weight:900;letter-spacing:.06em;background:#fff;color:#0f1420;border-radius:24px;padding:10px 40px;margin:30px 0}
small{display:block;color:#6f7a8f;font-size:15px;margin-top:30px}</style></head><body><div class="c"><div class="l"><i>V</i>vez</div><h1>${titulo}</h1><p>${texto}</p>
${L.codigo && L.estado !== 'suspenso' ? `<div class="cod">${L.codigo}</div>` : ''}${L.contacto ? `<p>Contacto: ${String(L.contacto).replace(/</g, '&lt;')}</p>` : ''}
<small>Servidor da loja · ${os.hostname()} · ID …${idServidor().slice(-8)}${L.erro ? ' · ' + String(L.erro).replace(/</g, '&lt;') : ''}</small></div></body></html>`;
}
// Um ecrã (TV ou kiosk) só funciona com licença ativa desse tipo, com sessão iniciada (pré-visualização) ou no próprio PC servidor da loja
function ecraAutorizado(req, eu, lojaId, equipId, funcao, preview) {
  const e = equipId && db.equipamentos.find(x => x.id === equipId);
  const st = e && estadoEquip(e);
  if (st && st.estado === 'ativo' && st.loja === lojaId && st.funcao === funcao) return true;
  // Com sessão: só pré-visualização (sem som, sem senhas) — exceto o fornecedor, para testes
  return !!((podeLoja(eu, lojaId) && (preview || eu.papel === 'fornecedor')) || (MODO_LOJA && ehLocal(req)));
}
const ehLocal = req => /^(::1|127\.|::ffff:127\.)/.test(String(req.socket.remoteAddress || ''));

// ---------------------------------------------------------------- HTTP
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(o)); };
function lerCorpo(req, limite = 45e6) {
  return new Promise((ok, falha) => {
    let tam = 0; const p = [];
    req.on('data', c => { tam += c.length; if (tam > limite) { falha(new Error('Pedido demasiado grande')); req.destroy(); } else p.push(c); });
    req.on('end', () => { try { const t = Buffer.concat(p).toString(); ok(t ? JSON.parse(t) : {}); } catch { falha(new Error('JSON inválido')); } });
  });
}
function servirFicheiro(res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  if (!path.extname(p)) p += '.html';
  let f = path.normalize(path.join(PUBLIC_DIR, p));
  if (p.startsWith('/media/')) { // ficheiros carregados: primeiro a pasta de dados, depois os exemplos
    const g = path.join(MEDIA_DIR, path.basename(p));
    if (fs.existsSync(g)) f = g;
  }
  if (!f.startsWith(PUBLIC_DIR) && !f.startsWith(MEDIA_DIR)) return json(res, 403, { erro: 'Proibido' });
  fs.readFile(f, (err, buf) => {
    if (err) return json(res, 404, { erro: 'Não encontrado' });
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': f.startsWith(MEDIA_DIR) ? 'public, max-age=86400' : 'no-cache' });
    res.end(buf);
  });
}
function apagarFicheirosOrfaos(loja, removidos) {
  for (const m of removidos) {
    if (!m.url || !m.url.startsWith('/media/') || m.url.includes('demo-')) continue;
    const emUso = db.lojas.some(l => l.logo === m.url || l.media.some(x => x.url === m.url && x.id !== m.id)) || ficheiroEmVersoes(m.url);
    if (!emUso) fs.unlink(path.join(MEDIA_DIR, path.basename(m.url)), () => {});
  }
}
function guardarFicheiro(lojaId, nome, base64, permitidos) {
  const ext = path.extname(String(nome || '')).toLowerCase();
  if (!permitidos.includes(ext)) throw new Error('Formato não suportado');
  const f = `${lojaId}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(MEDIA_DIR, f), Buffer.from(String(base64 || ''), 'base64'));
  return `/media/${f}`;
}

// ================================================================ CÓPIAS DE SEGURANÇA
// 1) Cópia diária local (data.json comprimido), guardada 30 dias em <dados>/copias
// 2) Servidor da loja (Vez.exe): envia todas as noites a cópia e as imagens novas para o servidor central
// 3) No servidor central: guarda 14 dias por loja e permite restaurar tudo num PC novo
const zlib = require('zlib');
const COPIAS_DIR = path.join(DADOS_DIR, 'copias');
const COPIAS_SRV = path.join(COPIAS_DIR, 'servidores');
fs.mkdirSync(COPIAS_SRV, { recursive: true });
const nomeSeguro = n => /^[\w.-]{1,120}$/.test(n || '') && !String(n).includes('..');
const DIA_COPIA = () => agoraLocal().data;
function copiaLocal(motivo = 'diaria') {
  const nome = `vez-${DIA_COPIA()}-${motivo === 'diaria' ? 'diaria' : String(Date.now()).slice(-6) + '-' + motivo.replace(/[^\w]/g, '')}.json.gz`;
  fs.writeFileSync(path.join(COPIAS_DIR, nome), zlib.gzipSync(JSON.stringify(db)));
  const todas = fs.readdirSync(COPIAS_DIR).filter(f => f.startsWith('vez-') && f.endsWith('.json.gz')).sort().reverse();
  todas.slice(40).forEach(f => fs.unlink(path.join(COPIAS_DIR, f), () => {}));
  db.ultimaCopiaLocal = Date.now(); save();
  return nome;
}
const listarCopiasLocais = () => fs.readdirSync(COPIAS_DIR).filter(f => f.startsWith('vez-') && f.endsWith('.json.gz')).sort().reverse()
  .map(f => ({ nome: f, bytes: fs.statSync(path.join(COPIAS_DIR, f)).size, data: fs.statSync(path.join(COPIAS_DIR, f)).mtimeMs }));
function verificarCopias() {
  if (!fs.existsSync(path.join(COPIAS_DIR, `vez-${DIA_COPIA()}-diaria.json.gz`))) { try { copiaLocal('diaria'); } catch (e) { console.error('[cópia]', e.message); } }
  // Central: avisa se o servidor de uma loja não envia cópia há mais de 2 dias
  db.equipamentos.filter(e => e.funcao === 'servidor' && e.estado === 'ativo' && e.ativado && Date.now() - e.ativado > 48 * 3600e3).forEach(e => {
    if (!e.copia || Date.now() - e.copia.data > 48 * 3600e3) emitirAlerta(null, 'copia', `${getLoja(e.loja)?.nome || 'Loja'}: o servidor da loja "${e.nome || e.codigo}" não envia cópia de segurança há mais de 2 dias.`, `${e.id}|copia`, 24 * 60);
  });
  // Loja → central: uma vez por dia (de madrugada, ou logo que possível se a última tiver mais de 26 h); se falhar tenta de hora a hora
  if (MODO_LOJA && LICENCA_URL && licencaOk()) {
    const c = db.copiaCentral || {}, h = agoraLocal().min / 60;
    const devida = !c.ok || Date.now() - c.ok > 26 * 3600e3 || (h >= 3 && h < 6 && DIA_COPIA() !== c.dia);
    if (devida && (!c.tentativa || Date.now() - c.tentativa > 3600e3)) enviarCopiaCentral().catch(e => console.error('[cópia central]', e.message));
  }
}
async function pedidoCentral(caminho, corpo) {
  const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 120000);
  try {
    const r = await fetch(`${LICENCA_URL}/api/equip/${encodeURIComponent(idServidor())}/${caminho}`, corpo === undefined ? { signal: ctl.signal }
      : { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
    const d = r.headers.get('content-type')?.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer());
    if (!r.ok) throw new Error((d && d.erro) || 'HTTP ' + r.status);
    return d;
  } finally { clearTimeout(to); }
}
async function enviarCopiaCentral() {
  const c = db.copiaCentral = db.copiaCentral || {};
  c.tentativa = Date.now(); save();
  try {
    const dados = zlib.gzipSync(JSON.stringify({ ...db, licencaLocal: undefined, copiaCentral: undefined }));
    const ficheiros = fs.readdirSync(MEDIA_DIR).filter(nomeSeguro).map(f => ({ nome: f, bytes: fs.statSync(path.join(MEDIA_DIR, f)).size }));
    const r = await pedidoCentral('copia', { dados: dados.toString('base64'), ficheiros });
    for (const nome of r.faltam || []) {
      const b = fs.readFileSync(path.join(MEDIA_DIR, nome));
      if (b.length > 40e6) continue;
      await pedidoCentral('copia-ficheiro', { nome, dados: b.toString('base64') });
    }
    Object.assign(c, { ok: Date.now(), dia: DIA_COPIA(), bytes: dados.length, ficheiros: ficheiros.length, erro: null });
  } catch (e) { c.erro = e.message; throw e; } finally { save(); }
}
// Num PC novo: o fornecedor escolheu "restaurar" ao ativar → descarrega a última cópia do PC antigo
async function restaurarDoCentral() {
  const r = await pedidoCentral('copia-restaurar');
  const novo = JSON.parse(zlib.gunzipSync(Buffer.from(r.dados, 'base64')).toString('utf8'));
  for (const nome of r.ficheiros || []) {
    if (!nomeSeguro(nome) || fs.existsSync(path.join(MEDIA_DIR, nome))) continue;
    try { const b = await pedidoCentral(`copia-ficheiro?nome=${encodeURIComponent(nome)}`); fs.writeFileSync(path.join(MEDIA_DIR, nome), b); } catch (e) { console.error('[restaurar]', nome, e.message); }
  }
  copiaLocal('antes-de-restaurar');
  aplicarCopia(novo);
  await pedidoCentral('copia-restaurada', {});
  setTimeout(() => enviarCopiaCentral().catch(() => {}), 5000); // primeira cópia do PC novo
  console.log('[restaurar] dados da loja restaurados a partir do servidor central');
}
function aplicarCopia(novo) {
  if (!novo || !Array.isArray(novo.lojas) || !Array.isArray(novo.senhas)) throw new Error('Ficheiro de cópia inválido');
  const manter = { licencaLocal: db.licencaLocal, idServidor: db.idServidor, copiaCentral: db.copiaCentral };
  db = novo; Object.assign(db, manter);
  db.lojas = db.lojas.map(l => lojaBase(l)); prepararDb();
  save(true); db.lojas.forEach(l => difundir(l.id));
}
const pastaCopiasEquip = id => path.join(COPIAS_SRV, id.replace(/[^\w-]/g, ''));
function copiasEquip(id) {
  const p = pastaCopiasEquip(id); if (!fs.existsSync(p)) return [];
  return fs.readdirSync(p).filter(f => f.endsWith('.json.gz')).sort().reverse().map(f => ({ nome: f, bytes: fs.statSync(path.join(p, f)).size, data: fs.statSync(path.join(p, f)).mtimeMs }));
}

// ================================================================ VOZ ONLINE (vozes neuronais naturais)
// Microsoft Azure (recomendado: pt-PT Raquel / Duarte), Google Cloud ou ElevenLabs. O áudio fica em cache:
// a mesma frase ("Senha pê doze. Balcão 2.") só é pedida uma vez. As lojas com Vez.exe pedem ao servidor central.
const VOZ_CACHE = path.join(DADOS_DIR, 'voz-cache');
fs.mkdirSync(VOZ_CACHE, { recursive: true });
const VOZES_PADRAO = { azure: { feminina: 'pt-PT-RaquelNeural', masculina: 'pt-PT-DuarteNeural' }, google: { feminina: 'pt-PT-Wavenet-A', masculina: 'pt-PT-Wavenet-B' }, elevenlabs: { feminina: '', masculina: '' } };
const cfgVoz = () => db.config.voz || {};
const vozOnlineDisponivel = () => (MODO_LOJA && LICENCA_URL ? true : !!(cfgVoz().fornecedor && cfgVoz().chave));
const escXml = s => String(s).replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
async function sintetizarVoz(texto, genero, velocidade) {
  const c = cfgVoz(), f = c.fornecedor, nome = (c.vozes && c.vozes[genero]) || VOZES_PADRAO[f]?.[genero];
  const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 15000);
  try {
    if (f === 'azure') {
      const pct = Math.round(velocidade - 100);
      const r = await fetch(`https://${encodeURIComponent(c.regiao || 'westeurope')}.tts.speech.microsoft.com/cognitiveservices/v1`, { method: 'POST', signal: ctl.signal,
        headers: { 'Ocp-Apim-Subscription-Key': c.chave, 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3', 'User-Agent': 'vez' },
        body: `<speak version="1.0" xml:lang="pt-PT"><voice name="${escXml(nome)}"><prosody rate="${pct >= 0 ? '+' : ''}${pct}%">${escXml(texto)}</prosody></voice></speak>` });
      if (!r.ok) throw new Error(`Azure ${r.status}: ${(await r.text()).slice(0, 120) || 'verifique a chave e a região'}`);
      return Buffer.from(await r.arrayBuffer());
    }
    if (f === 'google') {
      const r = await fetch(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(c.chave)}`, { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: { text: texto }, voice: { languageCode: 'pt-PT', name: nome }, audioConfig: { audioEncoding: 'MP3', speakingRate: velocidade / 100 } }) });
      const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`Google ${r.status}: ${d.error?.message || ''}`);
      return Buffer.from(d.audioContent, 'base64');
    }
    if (f === 'elevenlabs') {
      if (!nome) throw new Error('Indique o ID da voz da ElevenLabs');
      const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(nome)}?output_format=mp3_44100_64`, { method: 'POST', signal: ctl.signal,
        headers: { 'xi-api-key': c.chave, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: texto, model_id: 'eleven_multilingual_v2', voice_settings: { stability: 0.5, similarity_boost: 0.8, speed: velocidade / 100 } }) });
      if (!r.ok) throw new Error(`ElevenLabs ${r.status}: ${(await r.text()).slice(0, 120)}`);
      return Buffer.from(await r.arrayBuffer());
    }
    throw new Error('Voz online por configurar (Painel do fornecedor → Definições)');
  } finally { clearTimeout(to); }
}
const emCurso = new Map();
async function obterVoz(texto, genero, velocidade) {
  texto = String(texto || '').replace(/\s+/g, ' ').trim().slice(0, 200); if (!texto) throw new Error('Texto vazio');
  genero = genero === 'masculina' ? 'masculina' : 'feminina'; velocidade = Math.min(130, Math.max(60, Math.round(+velocidade || 95)));
  const chave = crypto.createHash('sha1').update(JSON.stringify([MODO_LOJA ? 'central' : cfgVoz().fornecedor, cfgVoz().vozes, texto, genero, velocidade])).digest('hex');
  const f = path.join(VOZ_CACHE, chave + '.mp3');
  if (fs.existsSync(f)) { const t = new Date(); fs.utimes(f, t, t, () => {}); return fs.readFileSync(f); }
  if (emCurso.has(chave)) return emCurso.get(chave);
  const p = (async () => {
    const buf = MODO_LOJA && LICENCA_URL ? await pedidoCentral('voz', { texto, genero, velocidade }) : await sintetizarVoz(texto, genero, velocidade);
    if (!Buffer.isBuffer(buf) || buf.length < 200) throw new Error('Resposta de voz inválida');
    fs.writeFileSync(f, buf);
    const todos = fs.readdirSync(VOZ_CACHE); if (todos.length > 3000) todos.map(n => ({ n, t: fs.statSync(path.join(VOZ_CACHE, n)).mtimeMs })).sort((a, b) => a.t - b.t).slice(0, 500).forEach(x => fs.unlink(path.join(VOZ_CACHE, x.n), () => {}));
    db.usoVoz = db.usoVoz || {}; const k = mesAtual(); db.usoVoz[k] = (db.usoVoz[k] || 0) + texto.length; save();
    return buf;
  })();
  emCurso.set(chave, p); try { return await p; } finally { emCurso.delete(chave); }
}
const configVozPublica = () => { const c = cfgVoz(); return { fornecedor: c.fornecedor || '', regiao: c.regiao || 'westeurope', vozes: c.vozes || {}, chave: c.chave ? '••••••••' + String(c.chave).slice(-4) : '', usoMes: (db.usoVoz || {})[mesAtual()] || 0, padrao: VOZES_PADRAO }; };

// ================================================================ CONFIGURAÇÃO GERIDA NO PORTAL
// O fornecedor configura tudo no seu portal (servidor central). Cada servidor de loja vai buscar a configuração
// do seu cliente (ligação de saída, sem abrir portas), aplica-a e descarrega as imagens/vídeos que faltam.
// Mudanças no portal chegam à loja em 1–3 segundos. Senhas, pausas e o dia a dia continuam locais.
const CAMPOS_SINC = ['modulos', 'nome', 'setor', 'mensagem', 'media', 'logo', 'corMarca', 'talao', 'senhaRemota', 'balcaoCliente', 'filasBalcaoFixas',
  'kiosk', 'filas', 'horario', 'alertas', 'chamada', 'balcoes', 'tvs', 'avisos', 'vozGravada'];
const CHAVES_SINC = [...CAMPOS_SINC, 'relatorio', 'soPortal'];
// Aplica campos de configuração vindos do outro lado, sem mexer no dia a dia (pausas, filas escolhidas no tablet, filas fora de serviço)
function aplicarCampos(loja, c, ks) {
  const antesB = new Map(loja.balcoes.map(b => [b.id, b])), antesF = new Map(loja.filas.map(f => [f.id, f]));
  for (const k of ks) {
    if (k === 'relatorio') loja.relatorio = { ...loja.relatorio, ...c.relatorio };
    else if (k === 'balcoes') loja.balcoes = (c.balcoes || []).map(b => ({ ...b, pausa: !!antesB.get(b.id)?.pausa,
      filas: (c.filasBalcaoFixas ?? loja.filasBalcaoFixas) ? b.filas : antesB.get(b.id)?.filas ?? b.filas }));
    else if (k === 'filas') loja.filas = (c.filas || []).map(f => ({ ...f, foraServico: !!antesF.get(f.id)?.foraServico }));
    else if (k === 'soPortal') { if (MODO_LOJA) loja.soPortal = !!c.soPortal; }
    else loja[k] = c[k];
  }
  Object.assign(loja, lojaBase(loja));
}
function configSinc(l) {
  const c = {}; CAMPOS_SINC.forEach(k => { if (l[k] !== undefined) c[k] = l[k]; });
  c.relatorio = { email: l.relatorio?.email || '', semanal: !!l.relatorio?.semanal };
  c.balcoes = (l.balcoes || []).map(({ pausa, ...b }) => b); // a pausa é do dia a dia da loja
  c.filas = (l.filas || []).map(({ foraServico, ...f }) => f);
  c.soPortal = !!l.soPortal;
  return c;
}
const utilizadoresSinc = l => db.utilizadores.filter(u => ['cliente', 'funcionario'].includes(u.papel) && (u.lojas || []).includes(l.id))
  .map(u => ({ id: u.id, nome: u.nome, utilizador: u.utilizador, papel: u.papel, hash: u.hash }));
const versaoConfig = l => crypto.createHash('sha1').update(JSON.stringify([configSinc(l), utilizadoresSinc(l)])).digest('hex').slice(0, 16);
const ficheirosConfig = l => [...new Set((JSON.stringify(configSinc(l)).match(/\/media\/[\w.-]+/g) || []).map(x => x.slice(7)))].filter(nomeSeguro);
// Central: o servidor da loja pergunta "tenho a versão v"; responde logo se houver outra, senão espera até 25 s
const esperasSinc = new Set();
function sincEspera(e, v, req, res) {
  const responder = () => { const l = getLoja(e.loja); return json(res, 200, { versao: versaoConfig(l), config: configSinc(l), utilizadores: utilizadoresSinc(l), ficheiros: ficheirosConfig(l), lojaNome: l.nome }); };
  if (v !== versaoConfig(getLoja(e.loja))) return responder();
  const w = { e, v, res, responder, ate: Date.now() + 25e3 };
  esperasSinc.add(w); res.on('close', () => esperasSinc.delete(w));
}
setInterval(() => {
  for (const w of esperasSinc) {
    const l = getLoja(w.e.loja);
    if (!l) { esperasSinc.delete(w); continue; }
    if (versaoConfig(l) !== w.v) { esperasSinc.delete(w); w.responder(); }
    else if (Date.now() > w.ate) { esperasSinc.delete(w); w.e.sincVisto = Date.now(); if (!w.res.writableEnded) json(w.res, 200, { semAlteracoes: true }); }
  }
}, 1500);
// Loja: ciclo que vai buscar a configuração ao portal e a aplica
async function cicloSinc() {
  for (;;) {
    if (!(MODO_LOJA && LICENCA_URL && licencaOk())) { await new Promise(r => setTimeout(r, 5e3)); continue; }
    try {
      if (db.sinc?.base && db.lojas[0] && camposLocaisAlterados(db.lojas[0]).length) await enviarAlteracoesPortal().catch(() => {});
      const r = await pedidoCentral(`config?v=${encodeURIComponent(db.sinc?.versao || '')}`);
      if (r && r.config) await aplicarConfigPortal(r);
    } catch (e) { db.sinc = { ...(db.sinc || {}), erro: e.message, erroData: Date.now() }; await new Promise(r => setTimeout(r, 15e3)); }
  }
}
// Campos alterados na loja desde a última sincronização (ainda por enviar ao portal)
function camposLocaisAlterados(loja) {
  const base = db.sinc?.base; if (!base) return [];
  const c = configSinc(loja); return CHAVES_SINC.filter(k => k !== 'soPortal' && JSON.stringify(c[k]) !== base[k]);
}
async function aplicarConfigPortal(r) {
  const loja = db.lojas[0]; if (!loja) return;
  const primeira = !db.sinc?.base;
  if (primeira) { try { copiaLocal('antes-portal'); } catch {} } // primeira vez: o portal manda; guarda-se o que havia
  // 1) imagens e vídeos que ainda não estão neste PC
  for (const n of r.ficheiros || []) {
    if (!nomeSeguro(n) || fs.existsSync(path.join(MEDIA_DIR, n)) || fs.existsSync(path.join(PUBLIC_DIR, 'media', n))) continue;
    const buf = await pedidoCentral(`ficheiro?nome=${encodeURIComponent(n)}&v=${encodeURIComponent(db.sinc?.versao || '')}`);
    if (Buffer.isBuffer(buf)) { fs.mkdirSync(MEDIA_DIR, { recursive: true }); fs.writeFileSync(path.join(MEDIA_DIR, n), buf); }
  }
  // 2) configuração: o que foi mudado aqui e ainda não subiu ao portal não é apagado (sobe a seguir)
  const pendentes = primeira ? [] : camposLocaisAlterados(loja);
  const ks = CHAVES_SINC.filter(k => r.config[k] !== undefined && !pendentes.includes(k));
  aplicarCampos(loja, r.config, ks);
  loja.gerida = true;
  // 3) gerentes e funcionários criados no portal para este cliente
  const locais = db.utilizadores.filter(u => u.origem !== 'portal');
  db.utilizadores = [...locais, ...(r.utilizadores || []).filter(u => !locais.some(x => x.utilizador === u.utilizador))
    .map(u => ({ id: 'p-' + u.id, nome: u.nome, utilizador: u.utilizador, papel: u.papel, hash: u.hash, lojas: [loja.id], origem: 'portal' }))];
  const c = configSinc(loja), base = { ...(db.sinc?.base || {}) };
  ks.forEach(k => { base[k] = JSON.stringify(c[k]); });
  db.sinc = { versao: r.versao, data: Date.now(), base };
  console.log(`[portal] configuração recebida (${r.versao})${pendentes.length ? ' · por enviar: ' + pendentes.join(', ') : ''}`);
  save(); difundir(loja.id);
  if (pendentes.length) agendarEnvioPortal();
}
// Loja → portal: envia os campos alterados no backoffice da loja (com as imagens novas)
let envioT = null, envioQuem = '', aEnviar = false;
function agendarEnvioPortal(quem) { if (quem) envioQuem = quem; clearTimeout(envioT); envioT = setTimeout(() => enviarAlteracoesPortal().catch(e => { console.error('[portal] envio:', e.message); envioT = setTimeout(() => agendarEnvioPortal(), 20e3); }), 800); }
async function enviarAlteracoesPortal() {
  if (aEnviar || !(MODO_LOJA && LICENCA_URL && db.sinc?.base)) return;
  const loja = db.lojas[0]; if (!loja || loja.soPortal) return;
  aEnviar = true;
  try {
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      const ks = camposLocaisAlterados(loja); if (!ks.length) return;
      const c = configSinc(loja), campos = Object.fromEntries(ks.map(k => [k, c[k]]));
      const r = await pedidoCentral('config-loja', { campos, quem: envioQuem });
      if (r.faltam) { // o portal ainda não tem estas imagens/vídeos
        for (const n of r.faltam) { const f = path.join(MEDIA_DIR, n); if (nomeSeguro(n) && fs.existsSync(f)) await pedidoCentral('ficheiro-loja', { nome: n, dados: fs.readFileSync(f).toString('base64') }); }
        continue;
      }
      ks.forEach(k => { db.sinc.base[k] = JSON.stringify(campos[k]); });
      db.sinc.versao = r.versao; db.sinc.enviado = Date.now(); envioQuem = '';
      console.log(`[portal] alterações da loja enviadas: ${ks.join(', ')}`); save(); return;
    }
  } finally { aEnviar = false; }
}
if (MODO_LOJA) cicloSinc();

const server = http.createServer(async (req, res) => {
  let url;
  try { url = new URL(req.url.replace(/^\/+/, '/'), 'http://x'); } catch { return json(res, 400, { erro: 'Endereço inválido' }); }
  const p = url.pathname.split('/').filter(Boolean);
  if (!licencaOk() && url.pathname !== '/api/licenca-local' && url.pathname !== '/api/equip/ping') {
    if (p[0] === 'api') return json(res, 423, { erro: 'Licença do servidor por ativar ou suspensa' });
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(paginaBloqueio());
  }
  try {
    if (url.pathname === '/api/licenca-local') return json(res, 200, { ativa: licencaOk(), licencaUrl: LICENCA_URL || null, ...(db.licencaLocal || {}), id: LICENCA_URL ? idServidor() : null });
    // Manifesto para instalar cada ecrã como app (Android: Chrome → "Instalar app"; Windows: Edge → "Instalar este site como aplicação")
    if (url.pathname === '/app.webmanifest') {
      const e = url.searchParams.get('e') || 'player', l = getLoja(url.searchParams.get('loja')) || db.lojas[0];
      const D = { balcao: ['Vez Balcão', 'Balcão', `/balcao?loja=${encodeURIComponent(l.id)}`, 'standalone'], admin: ['Vez Backoffice', 'Backoffice', `/admin?loja=${encodeURIComponent(l.id)}`, 'standalone'],
        player: ['Vez Ecrã (TV / Kiosk)', 'Vez Ecrã', '/player', 'fullscreen'], entrar: [`Senha · ${l.nome}`, 'Tirar senha', `/entrar?loja=${encodeURIComponent(l.id)}`, 'standalone'] }[e] || ['Vez', 'Vez', '/player', 'fullscreen'];
      res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(JSON.stringify({ name: D[0], short_name: D[1], id: '/' + e, start_url: D[2], scope: '/', display: D[3], orientation: 'any', lang: 'pt-PT',
        background_color: '#0b0f18', theme_color: l.corMarca || '#ff5a1f',
        icons: [{ src: '/icones/vez-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' }, { src: '/icones/vez-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }] }));
    }
    if (url.pathname === '/qr.svg') {
      const d = url.searchParams.get('d') || '';
      if (d.length > 500) return json(res, 400, { erro: 'Texto demasiado longo' });
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=3600' });
      return res.end(qrSVG(d, url.searchParams.get('c') || '#000'));
    }
    // /kiosk sem loja: ecrã de ativação de um KIOSK (o /player é para as TVs)
    if (url.pathname === '/kiosk' && !url.searchParams.get('loja')) {
      const q = new URLSearchParams(url.searchParams); q.set('tipo', 'kiosk');
      res.writeHead(302, { Location: `/player?${q}` }); return res.end();
    }
    // /balcao sem loja (ex.: app Android "Vez Chamador"): vai para a loja do utilizador, ou para o login
    if (url.pathname === '/balcao' && !url.searchParams.get('loja')) {
      const u = utilizadorDe(req);
      const lj = u && (u.papel === 'fornecedor' ? db.lojas : db.lojas.filter(l => podeLoja(u, l.id)))[0];
      res.writeHead(302, { Location: lj ? `/balcao?loja=${encodeURIComponent(lj.id)}` : '/login?voltar=%2Fbalcao' }); return res.end();
    }
    if (p[0] !== 'api') return servirFicheiro(res, url);

    const eu = utilizadorDe(req);
    const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim();

    // ---- sessão
    if (p[1] === 'login' && req.method === 'POST') {
      const t = tentativas.get(ip); if (t && t.n >= 8 && t.ate > Date.now()) throw new Error('Demasiadas tentativas. Aguarde alguns minutos.');
      const b = await lerCorpo(req);
      const u = db.utilizadores.find(x => x.utilizador.toLowerCase() === String(b.utilizador || '').trim().toLowerCase());
      if (!u || !verificaPass(b.password || '', u.hash)) {
        const n = (t && t.ate > Date.now() ? t.n : 0) + 1; tentativas.set(ip, { n, ate: Date.now() + 10 * 60e3 });
        await new Promise(r => setTimeout(r, 600)); throw new Error('Utilizador ou palavra-passe incorretos');
      }
      tentativas.delete(ip);
      const token = crypto.randomBytes(24).toString('base64url');
      db.sessoes.push({ token, u: u.id, criada: Date.now(), expira: Date.now() + 30 * 864e5 }); u.ultimoAcesso = Date.now(); save();
      res.setHeader('Set-Cookie', `vez_sessao=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${30 * 86400}`);
      return json(res, 200, publicoU(u));
    }
    if (p[1] === 'logout') {
      const t = lerCookies(req).vez_sessao; db.sessoes = db.sessoes.filter(x => x.token !== t); save();
      res.setHeader('Set-Cookie', 'vez_sessao=; HttpOnly; Path=/; Max-Age=0'); return json(res, 200, { ok: true });
    }
    if (p[1] === 'eu') {
      if (!eu) return json(res, 401, { erro: 'Sessão terminada' });
      if (req.method === 'POST' && p[2] === 'password') {
        const b = await lerCorpo(req);
        if (!verificaPass(b.atual || '', eu.hash)) throw new Error('A palavra-passe atual não está correta');
        if (String(b.nova || '').length < 8) throw new Error('A nova palavra-passe precisa de pelo menos 8 caracteres');
        eu.hash = hashPass(b.nova); save(); return json(res, 200, { ok: true });
      }
      return json(res, 200, publicoU(eu));
    }

    // ---- webhooks de mensagens (SMS/WhatsApp a entrar)
    if (p[1] === 'msg') {
      const cfgM = db.config.mensagens;
      if (p[2] === 'twilio' && req.method === 'POST') {
        const f = Object.fromEntries(new URLSearchParams(await lerTexto(req)));
        const canal = String(f.From || '').startsWith('whatsapp:') ? 'whatsapp' : 'sms';
        receberMensagem(String(f.From || '').replace('whatsapp:', ''), f.Body, canal).catch(e => console.error('[twilio]', e.message));
        res.writeHead(200, { 'Content-Type': 'text/xml' }); return res.end('<Response></Response>');
      }
      if (p[2] === 'meta' && req.method === 'GET') {
        if (url.searchParams.get('hub.verify_token') && url.searchParams.get('hub.verify_token') === cfgM.meta.verifyToken) { res.writeHead(200); return res.end(url.searchParams.get('hub.challenge') || ''); }
        return json(res, 403, { erro: 'Token inválido' });
      }
      if (p[2] === 'meta' && req.method === 'POST') {
        const b = await lerCorpo(req).catch(() => ({}));
        (b.entry || []).forEach(en => (en.changes || []).forEach(ch => ((ch.value && ch.value.messages) || []).forEach(m => {
          if (m.type === 'text') receberMensagem('+' + m.from, m.text.body, 'whatsapp').catch(e => console.error('[meta]', e.message));
        })));
        return json(res, 200, { ok: true });
      }
      return json(res, 404, { erro: 'Não encontrado' });
    }

    // ---- equipamentos (leitor nas TVs)
    if (p[1] === 'equip') {
      if (p[2] === 'ping') { res.setHeader('Access-Control-Allow-Origin', '*'); return json(res, 200, { ok: true, versao: '1.0.0' }); }
      if (p[2] === 'registo' && req.method === 'POST') {
        const b = await lerCorpo(req);
        const id = String(b.id || ''); if (!/^[A-Za-z0-9_-]{16,64}$/.test(id)) throw new Error('Identificador de equipamento inválido');
        let e = db.equipamentos.find(x => x.id === id);
        if (!e) {
          if (db.equipamentos.filter(x => x.estado === 'pendente').length > 2000) throw new Error('Demasiados equipamentos por associar');
          e = { id, codigo: novoCodigo(), estado: 'pendente', criado: Date.now() }; db.equipamentos.push(e);
        }
        ['plataforma', 'modelo', 'versao', 'hw', 'resolucao'].forEach(k => { if (b[k]) e[k] = String(b[k]).slice(0, 80); });
        if (['tv', 'kiosk'].includes(b.tipo)) e.tipo = b.tipo; // aparelho instalado como TV (/player) ou como kiosk (/kiosk)
        if (Array.isArray(b.locais) && e.plataforma === 'servidor') // TVs/kiosks ativados num servidor de loja (para faturar)
          e.locais = b.locais.slice(0, 200).map(x => ({ id: String(x.id || '').slice(0, 64), funcao: x.funcao === 'kiosk' ? 'kiosk' : 'tv', nome: String(x.nome || '').slice(0, 60),
            plataforma: String(x.plataforma || '').slice(0, 40), modelo: String(x.modelo || '').slice(0, 60), ativado: +x.ativado || null }));
        if (!e.plataforma) e.plataforma = 'browser';
        Object.assign(e, { visto: Date.now(), ip });
        save(); return json(res, 200, { ...estadoEquip(e), restaurar: !!(e.restaurarDe && e.estado === 'ativo' && e.funcao === 'servidor') });
      }
      const e = db.equipamentos.find(x => x.id === p[2]);
      if (!e) return json(res, 404, { erro: 'Equipamento desconhecido' });
      // ---- configuração enviada do portal (central) para o servidor da loja
      // ---- alterações feitas no backoffice da própria loja (sobem para o portal)
      if ((p[3] === 'config-loja' || p[3] === 'ficheiro-loja') && req.method === 'POST') {
        const l = getLoja(e.loja);
        if (e.funcao !== 'servidor' || e.estado !== 'ativo' || !l) return json(res, 403, { erro: 'Servidor da loja sem licença' });
        if (l.soPortal) return json(res, 403, { erro: 'Configuração só no portal' });
        if (p[3] === 'ficheiro-loja') {
          const b = await lerCorpo(req, 90e6); if (!nomeSeguro(b.nome)) throw new Error('Nome inválido');
          fs.writeFileSync(path.join(MEDIA_DIR, b.nome), Buffer.from(String(b.dados || ''), 'base64')); return json(res, 200, { ok: true });
        }
        const b = await lerCorpo(req, 20e6), campos = b.campos || {};
        const ks = Object.keys(campos).filter(k => CHAVES_SINC.includes(k)); if (!ks.length) return json(res, 200, { versao: versaoConfig(l) });
        const faltam = [...new Set((JSON.stringify(campos).match(/\/media\/[\w.-]+/g) || []).map(x => x.slice(7)))].filter(n => nomeSeguro(n) && !fs.existsSync(path.join(MEDIA_DIR, n)) && !fs.existsSync(path.join(PUBLIC_DIR, 'media', n)));
        if (faltam.length) return json(res, 200, { faltam });
        const quem = { nome: `Na loja${b.quem ? ' · ' + String(b.quem).slice(0, 60) : ''}`, utilizador: 'loja' };
        guardarVersao(l, quem, 'Antes de uma alteração feita na loja', true);
        aplicarCampos(l, campos, ks);
        auditar(quem, l.id, 'Alterou a configuração na loja', [...new Set(ks.map(k => NOMES_CAMPOS[k] || k))].join(', '));
        save(); difundir(l.id); return json(res, 200, { versao: versaoConfig(l) });
      }
      if (p[3] === 'config' || p[3] === 'ficheiro') {
        if (e.funcao !== 'servidor' || e.estado !== 'ativo' || !getLoja(e.loja)) return json(res, 403, { erro: 'Servidor da loja sem licença' });
        e.sincVisto = Date.now(); e.sincVersao = url.searchParams.get('v') || e.sincVersao || '';
        if (p[3] === 'ficheiro') {
          const n = url.searchParams.get('nome') || '';
          if (!nomeSeguro(n) || !ficheirosConfig(getLoja(e.loja)).includes(n)) return json(res, 404, { erro: 'Ficheiro não encontrado' });
          const f = [path.join(MEDIA_DIR, n), path.join(PUBLIC_DIR, 'media', n)].find(x => fs.existsSync(x));
          if (!f) return json(res, 404, { erro: 'Ficheiro não encontrado' });
          res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); return fs.createReadStream(f).pipe(res);
        }
        return sincEspera(e, url.searchParams.get('v') || '', req, res);
      }
      // ---- voz online pedida pelos servidores das lojas (as chaves ficam só no servidor central)
      if (p[3] === 'voz' && req.method === 'POST') {
        if (e.funcao !== 'servidor' || e.estado !== 'ativo' || !estadoEquip(e).loja) return json(res, 403, { erro: 'Sem licença' });
        const b = await lerCorpo(req, 1e4);
        const buf = await obterVoz(b.texto, b.genero, b.velocidade);
        res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': buf.length }); return res.end(buf);
      }
      // ---- cópias de segurança enviadas pelos servidores das lojas
      if (p[3] && p[3].startsWith('copia')) {
        if (e.funcao !== 'servidor' || e.estado !== 'ativo') return json(res, 403, { erro: 'Equipamento sem licença de servidor da loja' });
        const pasta = pastaCopiasEquip(e.id), media = path.join(pasta, 'media'); fs.mkdirSync(media, { recursive: true });
        if (p[3] === 'copia' && req.method === 'POST') {
          const b = await lerCorpo(req, 200e6);
          const buf = Buffer.from(String(b.dados || ''), 'base64'); JSON.parse(zlib.gunzipSync(buf).toString('utf8')); // valida
          fs.writeFileSync(path.join(pasta, `${DIA_COPIA()}.json.gz`), buf);
          copiasEquip(e.id).slice(14).forEach(c => fs.unlink(path.join(pasta, c.nome), () => {}));
          const fich = (b.ficheiros || []).filter(f => nomeSeguro(f.nome));
          const faltam = fich.filter(f => { const x = path.join(media, f.nome); return !fs.existsSync(x) || fs.statSync(x).size !== f.bytes; }).map(f => f.nome);
          e.copia = { data: Date.now(), bytes: buf.length, ficheiros: fich.length, lista: fich.map(f => f.nome) }; save();
          return json(res, 200, { ok: true, faltam });
        }
        if (p[3] === 'copia-ficheiro' && req.method === 'POST') {
          const b = await lerCorpo(req, 60e6); if (!nomeSeguro(b.nome)) throw new Error('Nome inválido');
          fs.writeFileSync(path.join(media, b.nome), Buffer.from(String(b.dados || ''), 'base64')); return json(res, 200, { ok: true });
        }
        const origem = e.restaurarDe && db.equipamentos.find(x => x.id === e.restaurarDe);
        if (!origem && !e.restaurarDe) return json(res, 403, { erro: 'Sem restauro pedido para este servidor' });
        const pastaO = pastaCopiasEquip(e.restaurarDe), mediaO = path.join(pastaO, 'media');
        if (p[3] === 'copia-restaurar') {
          const c = copiasEquip(e.restaurarDe)[0]; if (!c) return json(res, 404, { erro: 'Não há cópias do servidor antigo' });
          return json(res, 200, { dados: fs.readFileSync(path.join(pastaO, c.nome)).toString('base64'), data: c.data,
            ficheiros: fs.existsSync(mediaO) ? fs.readdirSync(mediaO).filter(nomeSeguro) : [] });
        }
        if (p[3] === 'copia-ficheiro' && req.method === 'GET') {
          const n = url.searchParams.get('nome'); if (!nomeSeguro(n) || !fs.existsSync(path.join(mediaO, n))) return json(res, 404, { erro: 'Ficheiro não encontrado' });
          res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); return fs.createReadStream(path.join(mediaO, n)).pipe(res);
        }
        if (p[3] === 'copia-restaurada' && req.method === 'POST') {
          auditar(null, e.loja, 'Servidor da loja restaurado', `a partir da cópia de ${origem?.nome || e.restaurarDe}`);
          e.restauradoDe = e.restaurarDe; e.restaurarDe = null; save(); return json(res, 200, { ok: true });
        }
        return json(res, 404, { erro: 'Não encontrado' });
      }
      if (p[3] === 'estado' && req.method === 'POST') {
        const b = await lerCorpo(req, 2e5);
        e.relatorio = { data: Date.now(), pagina: String(b.pagina || '').slice(0, 200), arranque: +b.arranque || null, resolucao: String(b.resolucao || '').slice(0, 20),
          ua: String(b.ua || '').slice(0, 200), erro: String(b.erro || '').slice(0, 300), conteudo: String(b.conteudo || '').slice(0, 120), ultimaChamada: String(b.ultimaChamada || '').slice(0, 20), reconexoes: +b.reconexoes || 0 };
        return json(res, 200, { ok: true });
      }
      if (p[3] === 'captura' && req.method === 'POST') {
        const b = await lerCorpo(req, 3e6);
        // Retira scripts: a captura é só para ver, nunca para executar
        const html = String(b.html || '').replace(/<script[\s\S]*?<\/script>/gi, '').replace(/\son\w+="[^"]*"/gi, '').slice(0, 2.5e6);
        capturas.set(e.id, { html, data: Date.now(), largura: +b.largura || 1920, altura: +b.altura || 1080 });
        return json(res, 200, { ok: true });
      }
      if (p[3] === 'eventos') {
        const c = { res, inst: String(url.searchParams.get('inst') || '').slice(0, 40), ip, desde: Date.now() };
        if (!conexoesEquip.has(e.id)) conexoesEquip.set(e.id, new Set());
        conexoesEquip.get(e.id).add(c); e.visto = Date.now(); e.ip = ip; save();
        req.on('close', () => { const s2 = conexoesEquip.get(e.id); s2?.delete(c); if (!s2?.size) conexoesEquip.delete(e.id); e.visto = Date.now(); save(); });
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
        enviar(res, 'equip', estadoEquip(e)); return;
      }
      return json(res, 404, { erro: 'Não encontrado' });
    }

    // ---- painel do fornecedor
    if (p[1] === 'fornecedor') {
      if (!eu || eu.papel !== 'fornecedor') return json(res, eu ? 403 : 401, { erro: 'Acesso reservado ao fornecedor' });
      if (req.method === 'GET' && p[2] === 'resumo') return json(res, 200, resumoFornecedor());
      if (req.method === 'POST' && p[2] === 'importar-loja') {
        const b = await lerCorpo(req), e = db.equipamentos.find(x => x.id === b.equip && x.funcao === 'servidor');
        const l = e && getLoja(e.loja); if (!l) throw new Error('Servidor de loja não encontrado');
        const c = copiasEquip(e.id)[0]; if (!c) throw new Error('Ainda não há cópias de segurança deste servidor (chegam todas as noites)');
        const copia = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(pastaCopiasEquip(e.id), c.nome))).toString('utf8'));
        const origem = copia.lojas?.[0]; if (!origem) throw new Error('A cópia não tem dados da loja');
        guardarVersao(l, eu, 'Antes de importar a configuração da loja', true);
        CAMPOS_SINC.forEach(k => { if (origem[k] !== undefined) l[k] = JSON.parse(JSON.stringify(origem[k])); });
        Object.assign(l, lojaBase(l));
        const mediaCopia = path.join(pastaCopiasEquip(e.id), 'media');
        for (const n of ficheirosConfig(l)) { const de = path.join(mediaCopia, n), para = path.join(MEDIA_DIR, n); if (fs.existsSync(de) && !fs.existsSync(para)) fs.copyFileSync(de, para); }
        auditar(eu, l.id, 'Importou a configuração do servidor da loja', `cópia de ${new Date(c.data).toLocaleDateString('pt-PT')}`);
        save(); difundir(l.id); return json(res, 200, { ok: true, data: c.data });
      }
      if (req.method === 'GET' && p[2] === 'alertas') return json(res, 200, db.alertas.filter(a => !a.loja || url.searchParams.get('todos')).slice(0, 200).map(a => ({ ...a, lojaNome: a.loja ? getLoja(a.loja)?.nome : null })));
      if (req.method === 'GET' && p[2] === 'auditoria') return json(res, 200, db.auditoria.slice(0, 500).map(a => ({ ...a, lojaNome: a.loja ? getLoja(a.loja)?.nome || a.loja : null })));
      if (req.method === 'GET' && p[2] === 'copias' && !p[3]) {
        return json(res, 200, { modoLoja: MODO_LOJA, central: MODO_LOJA && LICENCA_URL ? db.copiaCentral || {} : null, locais: listarCopiasLocais(),
          servidores: db.equipamentos.filter(e => e.funcao === 'servidor' && e.loja).map(e => ({ id: e.id, nome: e.nome || e.codigo, estado: e.estado, loja: e.loja, lojaNome: getLoja(e.loja)?.nome,
            online: onlineEquip(e.id), visto: e.visto, copia: e.copia ? { data: e.copia.data, bytes: e.copia.bytes, ficheiros: e.copia.ficheiros } : null,
            copias: copiasEquip(e.id), restaurarDe: e.restaurarDe || null, restauradoDe: e.restauradoDe || null, substituidoPor: e.substituidoPor || null })) });
      }
      if (req.method === 'GET' && p[2] === 'copias' && (p[3] === 'local' || p[3] === 'servidor')) {
        const f = p[3] === 'local' ? (nomeSeguro(p[4]) && path.join(COPIAS_DIR, p[4])) : (nomeSeguro(p[5]) && path.join(pastaCopiasEquip(String(p[4] || '')), p[5]));
        if (!f || !fs.existsSync(f)) return json(res, 404, { erro: 'Cópia não encontrada' });
        res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Disposition': `attachment; filename="${path.basename(f)}"` });
        return fs.createReadStream(f).pipe(res);
      }
      if (req.method === 'GET' && p[2] === 'captura') {
        const c = capturas.get(url.searchParams.get('id')); if (!c) return json(res, 404, { erro: 'Ainda sem captura' });
        return json(res, 200, c);
      }
      if (req.method === 'GET' && p[2] === 'mensagens') return json(res, 200, { config: configMensagensPublica(),
        recentes: db.mensagens.slice(0, 100).map(m => ({ ...m, para: mascarar(m.para), lojaNome: (getLoja(m.loja) || {}).nome || 'Sistema' })) });
      if (req.method === 'GET' && p[2] === 'faturacao.csv') {
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="vez-faturacao-${hoje()}.csv"` });
        return res.end(csvFaturacao());
      }
      const b = await lerCorpo(req);
      if (MODO_LOJA && LICENCA_URL) setTimeout(verificarLicenca, 3000); // comunica ao servidor central os ecrãs ativados nesta loja
      if (p[2] === 'ativar') {
        const cod = String(b.codigo || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const e = db.equipamentos.find(x => x.codigo.replace('-', '') === cod);
        if (!e) throw new Error('Código não encontrado. Confirme o código que aparece na TV.');
        const l = getLoja(b.loja); if (!l) throw new Error('Escolha o cliente');
        const kiosk = b.tv === '__kiosk', servidorLoja = b.tv === '__servidor';
        if (e.tipo === 'kiosk' && !kiosk) throw new Error('Este aparelho foi instalado como Kiosk: escolha 🎫 Kiosk na função do ecrã.');
        if (e.tipo === 'tv' && kiosk) throw new Error('Este aparelho foi instalado como TV. Para um kiosk, abra no aparelho o endereço /kiosk (ou a app Vez Kiosk).');
        if (kiosk && !l.modulos.senhas) throw new Error('Este cliente não usa senhas: escolha uma configuração de TV');
        if (b.restaurarDe) {
          const velho = db.equipamentos.find(x => x.id === b.restaurarDe && x.funcao === 'servidor');
          if (!velho || !copiasEquip(velho.id).length) throw new Error('Não há cópias desse servidor para restaurar');
          if (!servidorLoja) throw new Error('O restauro só se aplica a um "Servidor da loja"');
          e.restaurarDe = velho.id; velho.estado = 'suspenso'; velho.substituidoPor = e.id; difundirEquip(velho.id);
          auditar(eu, l.id, 'PC da loja substituído', `${velho.nome || velho.codigo} → novo PC (restauro da cópia)`);
        }
        Object.assign(e, { estado: 'ativo', loja: l.id, funcao: servidorLoja ? 'servidor' : kiosk ? 'kiosk' : 'tv', tv: !kiosk && l.tvs.some(t => t.id === b.tv) ? b.tv : l.tvs[0].id, nome: String(b.nome || '').slice(0, 60) || e.codigo,
          ativado: Date.now(), alertaCopia: null });
        save(); difundirEquip(e.id); return json(res, 200, e);
      }
      if (p[2] === 'equipamento') {
        const e = db.equipamentos.find(x => x.id === b.id); if (!e) throw new Error('Equipamento não encontrado');
        if (b.acao === 'suspender') e.estado = 'suspenso';
        else if (b.acao === 'reativar') e.estado = e.loja ? 'ativo' : 'pendente';
        else if (b.acao === 'limpar-alerta') { e.alertaCopia = null; conexoesEquip.get(e.id)?.forEach(c => { c.duplicado = false; }); }
        else if (b.acao === 'editar') {
          if (b.nome !== undefined) e.nome = String(b.nome).slice(0, 60);
          if (b.loja) { const l = getLoja(b.loja); if (!l) throw new Error('Cliente inválido'); e.loja = l.id; e.funcao = b.tv === '__kiosk' ? 'kiosk' : b.tv === '__servidor' ? 'servidor' : 'tv'; e.tv = l.tvs.some(t => t.id === b.tv) ? b.tv : l.tvs[0].id; }
        } else if (b.acao === 'desassociar') { Object.assign(e, { estado: 'pendente', loja: null, tv: null, codigo: novoCodigo() }); }
        else if (['recarregar', 'identificar', 'captura'].includes(b.acao)) {
          if (b.acao === 'captura') capturas.delete(e.id);
          const n = comandoEquip(e.id, b.acao, { nome: e.nome || e.codigo, loja: getLoja(e.loja)?.nome || '' });
          return json(res, 200, { ok: true, enviados: n });
        }
        else if (b.acao === 'remover') { db.equipamentos = db.equipamentos.filter(x => x !== e); conexoesEquip.get(e.id)?.forEach(c => enviar(c.res, 'equip', { estado: 'removido' })); save(); return json(res, 200, { ok: true }); }
        else throw new Error('Ação desconhecida');
        save(); difundirEquip(e.id); return json(res, 200, { ok: true });
      }
      if (p[2] === 'loja') {
        const l = getLoja(b.id); if (!l) throw new Error('Cliente não encontrado');
        // Eliminar um cliente/loja: pede o nome escrito como confirmação e guarda antes uma cópia de segurança de tudo
        if (b.apagar) {
          if (String(b.confirmar || '').trim().toLowerCase() !== l.nome.trim().toLowerCase()) throw new Error('Para confirmar, escreva o nome exato da loja');
          let copia = null; try { copia = copiaLocal('antes-apagar-' + l.id); } catch (er) { console.error('[apagar loja] cópia:', er.message); }
          const equip = db.equipamentos.filter(x => x.loja === l.id);
          equip.forEach(x => Object.assign(x, { estado: 'pendente', loja: null, funcao: null, tv: null, ativado: null })); // voltam a mostrar código
          db.utilizadores.forEach(u => { if (u.lojas?.includes(l.id)) u.lojas = u.lojas.filter(x => x !== l.id); });
          const semLoja = new Set(db.utilizadores.filter(u => u.papel !== 'fornecedor' && !(u.lojas || []).length).map(u => u.id));
          db.utilizadores = db.utilizadores.filter(u => !semLoja.has(u.id)); db.sessoes = db.sessoes.filter(x => !semLoja.has(x.u));
          db.senhas = db.senhas.filter(x => x.loja !== l.id);
          db.alertas = (db.alertas || []).filter(x => x.loja !== l.id);
          db.lojas = db.lojas.filter(x => x !== l);
          apagarFicheirosOrfaos(l, [...l.media, ...(l.logo ? [{ url: l.logo }] : [])]);
          subsLoja.get(l.id)?.forEach(r => { try { r.end(); } catch {} }); subsLoja.delete(l.id);
          auditar(eu, null, 'Eliminou o cliente', `${l.nome} (${l.id}) · ${equip.length} equipamento(s) libertado(s), ${semLoja.size} utilizador(es) apagado(s)`);
          save(true); return json(res, 200, { ok: true, equipamentos: equip.length, utilizadores: semLoja.size, copia });
        }
        if (b.suspensa !== undefined) { l.suspensa = !!b.suspensa; l.motivoSuspensao = l.suspensa ? 'manual' : null; auditar(eu, l.id, l.suspensa ? 'Cliente suspenso' : 'Cliente reativado'); }
        if (b.contrato) { l.contrato = normContrato(b.contrato); auditar(eu, l.id, 'Alterou o contrato'); }
        if (b.teste !== undefined) {
          if (b.teste === null) { l.teste = null; auditar(eu, l.id, 'Teste convertido em cliente'); }
          else { const d = Math.min(365, Math.max(1, Math.round(+b.teste.dias || 15))); const base = emTeste(l) ? l.teste.ate : Date.now();
            l.teste = { inicio: l.teste?.inicio || Date.now(), ate: base + d * 864e5 }; if (l.motivoSuspensao === 'teste') { l.suspensa = false; l.motivoSuspensao = null; }
            auditar(eu, l.id, 'Prolongou o teste grátis', `+${d} dias`); }
        }
        if (b.soConteudos !== undefined) {
          l.modulos = { ...l.modulos, senhas: !b.soConteudos };
          if (b.soConteudos) l.tvs.forEach(t => { if (t.layout !== 'sinalizacao' && t.layout !== 'conteudos') t.layout = 'sinalizacao'; });
          auditar(eu, l.id, b.soConteudos ? 'Cliente passou a só TVs com conteúdos' : 'Cliente passou a usar senhas'); difundir(l.id);
        }
        if (b.soPortal !== undefined) { l.soPortal = !!b.soPortal; auditar(eu, l.id, l.soPortal ? 'Configuração só no portal' : 'Cliente pode alterar a configuração na loja'); difundir(l.id); }
        if (b.precoLicenca !== undefined) l.precoLicenca = b.precoLicenca === null || b.precoLicenca === '' ? null : Math.max(0, +b.precoLicenca || 0);
        if (b.notas !== undefined) l.notas = String(b.notas).slice(0, 500);
        if (b.avisosPermitido !== undefined) l.avisos.permitido = !!b.avisosPermitido;
        save(); difundirEquipsLoja(l.id); difundir(l.id); return json(res, 200, { ok: true });
      }
      if (p[2] === 'mensagens') {
        const c = db.config.mensagens;
        if (b.fornecedor && ['simulacao', 'twilio', 'meta'].includes(b.fornecedor)) c.fornecedor = b.fornecedor;
        if (b.precoMensagem !== undefined) c.precoMensagem = Math.max(0, +b.precoMensagem || 0);
        const seg = (obj, k, v) => { if (v !== undefined && !String(v).startsWith('••••')) obj[k] = String(v).trim(); };
        if (b.twilio) { ['sid', 'deSms', 'deWhatsapp'].forEach(k => seg(c.twilio, k, b.twilio[k])); seg(c.twilio, 'token', b.twilio.token); }
        if (b.meta) { ['phoneId', 'verifyToken'].forEach(k => seg(c.meta, k, b.meta[k])); seg(c.meta, 'token', b.meta.token); }
        save(); return json(res, 200, configMensagensPublica());
      }
      if (p[2] === 'simular-mensagem') {
        // Simulador: finge que um cliente enviou uma mensagem (para demonstrações)
        const tel = normalizarTelefone(b.de || '+351910000000');
        const antes = db.mensagens.length;
        await receberMensagem(tel, b.texto, b.canal === 'sms' ? 'sms' : 'whatsapp');
        return json(res, 200, { respostas: db.mensagens.slice(0, db.mensagens.length - antes).filter(m => m.para === tel).map(m => m.texto).reverse() });
      }
      if (p[2] === 'copias') {
        if (b.acao === 'agora') {
          const nome = copiaLocal('manual'); let central = null;
          if (MODO_LOJA && LICENCA_URL) { try { await enviarCopiaCentral(); central = 'ok'; } catch (er) { central = er.message; } }
          auditar(eu, null, 'Cópia de segurança manual', nome); return json(res, 200, { nome, central });
        }
        if (b.acao === 'restaurar-ficheiro') {
          const novo = JSON.parse(zlib.gunzipSync(Buffer.from(String(b.dados || ''), 'base64')).toString('utf8'));
          copiaLocal('antes-de-restaurar'); aplicarCopia(novo); auditar(eu, null, 'Restaurou uma cópia de segurança', String(b.nome || '').slice(0, 80));
          return json(res, 200, { ok: true });
        }
        throw new Error('Ação desconhecida');
      }
      if (p[2] === 'voz-teste') {
        const buf = await obterVoz(b.texto || 'Senha pê doze. Dirija-se ao balcão dois.', b.genero, b.velocidade || 95);
        res.writeHead(200, { 'Content-Type': 'audio/mpeg' }); return res.end(buf);
      }
      if (p[2] === 'email-teste') { const r = await enviarEmail(b.para, 'Teste de email · Vez', '<p style="font-family:Arial">O email do Vez está a funcionar. ✅</p>'); return json(res, 200, r); }
      if (p[2] === 'alertas') {
        if (req.method === 'POST' && b.lidos) db.alertas.forEach(a => { if (!a.loja) a.lido = true; });
        save(); return json(res, 200, { ok: true });
      }
      if (p[2] === 'config') {
        if (b.precoPadrao !== undefined) db.config.precoPadrao = Math.max(0, +b.precoPadrao || 0);
        if (b.precos) ['tv', 'kiosk', 'servidor'].forEach(k => { if (b.precos[k] !== undefined && b.precos[k] !== '') db.config.precos[k] = Math.max(0, +b.precos[k] || 0); });
        if (Array.isArray(b.descontos)) db.config.descontos = b.descontos.map(d => ({ min: Math.max(1, Math.round(+d.min || 0)), pct: Math.min(90, Math.max(0, +d.pct || 0)) })).filter(d => d.min && d.pct).sort((a, c) => a.min - c.min).slice(0, 10);
        if (b.alertas) db.config.alertas = { ...db.config.alertas, offlineMin: Math.min(240, Math.max(2, Math.round(+b.alertas.offlineMin || 10))), ecras: b.alertas.ecras !== false,
          canal: ['nenhum', 'sms', 'whatsapp'].includes(b.alertas.canal) ? b.alertas.canal : 'nenhum', telefone: String(b.alertas.telefone || '').slice(0, 20), email: String(b.alertas.email || '').slice(0, 200) };
        if (b.smtp) { const c = db.config.smtp; ['host', 'utilizador', 'remetente'].forEach(k => { if (b.smtp[k] !== undefined) c[k] = String(b.smtp[k]).trim().slice(0, 200); });
          if (b.smtp.porta !== undefined) c.porta = Math.min(65535, Math.max(1, +b.smtp.porta || 587));
          if (b.smtp.seguranca) c.seguranca = ['ssl', 'starttls', 'nenhuma'].includes(b.smtp.seguranca) ? b.smtp.seguranca : 'starttls';
          if (b.smtp.password !== undefined && !String(b.smtp.password).startsWith('••')) c.password = String(b.smtp.password); }
        if (b.fuso) db.config.fuso = String(b.fuso).slice(0, 60);
        if (b.voz) { const v = db.config.voz = db.config.voz || {};
          if (b.voz.fornecedor !== undefined) v.fornecedor = ['azure', 'google', 'elevenlabs', ''].includes(b.voz.fornecedor) ? b.voz.fornecedor : '';
          if (b.voz.regiao !== undefined) v.regiao = String(b.voz.regiao).replace(/[^a-z0-9]/gi, '').slice(0, 30) || 'westeurope';
          if (b.voz.chave !== undefined && !String(b.voz.chave).startsWith('••')) v.chave = String(b.voz.chave).trim().slice(0, 200);
          if (b.voz.vozes) v.vozes = { feminina: String(b.voz.vozes.feminina || '').slice(0, 80), masculina: String(b.voz.vozes.masculina || '').slice(0, 80) };
          db.lojas.forEach(l => difundir(l.id)); }
        if (b.contacto !== undefined) db.config.contacto = String(b.contacto).slice(0, 120);
        save(); db.equipamentos.forEach(e => difundirEquip(e.id)); return json(res, 200, { ...db.config, smtp: configSmtpPublica(), voz: configVozPublica(), mensagens: undefined });
      }
      if (p[2] === 'utilizador') {
        if (b.acao === 'criar') {
          const nomeU = String(b.utilizador || '').trim().toLowerCase();
          if (!/^[a-z0-9._@-]{3,60}$/.test(nomeU)) throw new Error('Utilizador inválido (mín. 3 caracteres, sem espaços)');
          if (db.utilizadores.some(u => u.utilizador === nomeU)) throw new Error('Esse utilizador já existe');
          if (String(b.password || '').length < 8) throw new Error('A palavra-passe precisa de pelo menos 8 caracteres');
          const u = { id: rid(), nome: String(b.nome || nomeU).slice(0, 60), utilizador: nomeU, hash: hashPass(b.password),
            papel: ['fornecedor', 'funcionario'].includes(b.papel) ? b.papel : 'cliente', lojas: (b.lojas || []).filter(getLoja), criado: Date.now() };
          db.utilizadores.push(u); save(); return json(res, 200, publicoU(u));
        }
        const u = db.utilizadores.find(x => x.id === b.id); if (!u) throw new Error('Utilizador não encontrado');
        if (b.acao === 'apagar') {
          if (u.id === eu.id) throw new Error('Não pode apagar o próprio utilizador');
          db.utilizadores = db.utilizadores.filter(x => x !== u); db.sessoes = db.sessoes.filter(x => x.u !== u.id);
        } else if (b.acao === 'password') {
          if (String(b.password || '').length < 8) throw new Error('A palavra-passe precisa de pelo menos 8 caracteres');
          u.hash = hashPass(b.password); db.sessoes = db.sessoes.filter(x => x.u !== u.id || x.u === eu.id);
        } else if (b.acao === 'editar') {
          if (b.nome !== undefined) u.nome = String(b.nome).slice(0, 60);
          if (Array.isArray(b.lojas)) u.lojas = b.lojas.filter(getLoja);
          if (['cliente', 'funcionario'].includes(b.papel) && u.papel !== 'fornecedor') u.papel = b.papel;
        } else throw new Error('Ação desconhecida');
        save(); return json(res, 200, { ok: true });
      }
      return json(res, 404, { erro: 'Não encontrado' });
    }

    // ---- equipa: o gerente gere os utilizadores das suas lojas (gerentes e funcionários)
    if (p[1] === 'equipa') {
      if (!eu || eu.papel === 'funcionario') return json(res, eu ? 403 : 401, { erro: 'Sem acesso' });
      const minhas = eu.papel === 'fornecedor' ? null : eu.lojas || [];
      const gerivel = u => u.papel !== 'fornecedor' && u.id !== eu.id && (minhas === null || ((u.lojas || []).length > 0 && u.lojas.every(id => minhas.includes(id))));
      if (req.method === 'GET') {
        const lojaQ = url.searchParams.get('loja'); if (!podeLoja(eu, lojaQ)) return json(res, 403, { erro: 'Sem acesso a esta loja' });
        return json(res, 200, db.utilizadores.filter(u => u.papel !== 'fornecedor' && (u.lojas || []).includes(lojaQ)).map(u => ({ ...publicoU(u), gerivel: gerivel(u), eu: u.id === eu.id })));
      }
      const b = await lerCorpo(req);
      if (b.acao === 'criar') {
        const nomeU = String(b.utilizador || '').trim().toLowerCase();
        if (!/^[a-z0-9._@-]{3,60}$/.test(nomeU)) throw new Error('Utilizador inválido (mín. 3 caracteres, sem espaços)');
        if (db.utilizadores.some(u => u.utilizador === nomeU)) throw new Error('Esse utilizador já existe');
        if (String(b.password || '').length < 8) throw new Error('A palavra-passe precisa de pelo menos 8 caracteres');
        const lojas = (b.lojas || []).filter(id => getLoja(id) && podeLoja(eu, id)); if (!lojas.length) throw new Error('Escolha pelo menos uma loja');
        const u = { id: rid(), nome: String(b.nome || nomeU).slice(0, 60), utilizador: nomeU, hash: hashPass(b.password), papel: b.papel === 'funcionario' ? 'funcionario' : 'cliente', lojas, criado: Date.now() };
        db.utilizadores.push(u); lojas.forEach(id => auditar(eu, id, 'Criou um utilizador', `${u.nome} (${u.papel === 'funcionario' ? 'funcionário' : 'gerente'})`)); save(); return json(res, 200, publicoU(u));
      }
      const u = db.utilizadores.find(x => x.id === b.id); if (!u || !gerivel(u)) throw new Error('Não pode alterar este utilizador');
      if (b.acao === 'apagar') { db.utilizadores = db.utilizadores.filter(x => x !== u); db.sessoes = db.sessoes.filter(x => x.u !== u.id); u.lojas.forEach(id => auditar(eu, id, 'Apagou um utilizador', u.nome)); }
      else if (b.acao === 'password') { if (String(b.password || '').length < 8) throw new Error('A palavra-passe precisa de pelo menos 8 caracteres'); u.hash = hashPass(b.password); db.sessoes = db.sessoes.filter(x => x.u !== u.id); u.lojas.forEach(id => auditar(eu, id, 'Mudou a palavra-passe de um utilizador', u.nome)); }
      else if (b.acao === 'papel') { u.papel = b.papel === 'funcionario' ? 'funcionario' : 'cliente'; u.lojas.forEach(id => auditar(eu, id, 'Mudou o perfil de um utilizador', `${u.nome}: ${u.papel === 'funcionario' ? 'funcionário' : 'gerente'}`)); }
      else throw new Error('Ação desconhecida');
      save(); return json(res, 200, { ok: true });
    }
    // ---- comparar lojas (clientes com várias lojas)
    if (p[1] === 'comparar' && req.method === 'GET') {
      if (!eu || eu.papel === 'funcionario') return json(res, eu ? 403 : 401, { erro: 'Sem acesso' });
      const dias = Math.min(120, +url.searchParams.get('dias') || 7);
      return json(res, 200, db.lojas.filter(l => podeLoja(eu, l.id)).map(l => {
        const e = estatisticas(l.id, dias), ant = estatisticasPeriodo(l.id, dias, dias);
        const eq = db.equipamentos.filter(x => x.loja === l.id && x.estado === 'ativo' && x.funcao !== 'servidor');
        return { id: l.id, nome: l.nome, corMarca: l.corMarca, total: e.total, atendidas: e.atendidas, atendidasAnt: ant.atendidas, esperaMedia: e.esperaMedia, esperaMax: e.esperaMax,
          atendMedio: e.atendMedio, satisfacao: e.satisfacao, avaliacoes: e.avaliacoes, ausentes: e.ausentes, digitais: e.digitais,
          ecras: eq.length, ecrasLigados: eq.filter(x => onlineEquip(x.id)).length, aberta: lojaAberta(l), emEspera: senhasHoje(l.id).filter(s => s.estado === 'espera').length };
      }));
    }

    // ---- lojas
    if (p[1] === 'lojas' && req.method === 'GET') {
      if (!eu) return json(res, 401, { erro: 'Sessão terminada' });
      return json(res, 200, db.lojas.filter(l => podeLoja(eu, l.id)).map(l => ({ id: l.id, nome: l.nome, setor: l.setor, corMarca: l.corMarca, logo: l.logo, modulos: l.modulos, suspensa: !!l.suspensa })));
    }
    if (p[1] === 'lojas' && p[2] && req.method === 'POST') {
      const origem = getLoja(p[2]);
      if (!eu || eu.papel === 'funcionario' || !origem || !podeLoja(eu, origem.id)) return json(res, eu ? 403 : 401, { erro: 'Sem acesso a esta loja' });
      const b = await lerCorpo(req);
      if (p[3] === 'duplicar') {
        const id = String(b.id || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
        if (!id || getLoja(id)) throw new Error('Identificador inválido ou já existe');
        const nova = lojaBase({ id, nome: String(b.nome || origem.nome + ' (cópia)').slice(0, 80), setor: origem.setor, suspensa: false });
        db.lojas.push(nova);
        copiarConfig(origem, nova, Object.keys(PARTES_COPIA), eu);
        nova.contrato = normContrato({ ...origem.contrato, inicio: '', renovacao: '' });
        if (origem.teste?.ate && emTeste(origem)) nova.teste = { ...origem.teste };
        db.utilizadores.filter(u => u.papel !== 'fornecedor' && (u.lojas || []).includes(origem.id)).forEach(u => u.lojas.push(id));
        auditar(eu, id, 'Loja criada por duplicação', `a partir de ${origem.nome}`); auditar(eu, origem.id, 'Loja duplicada', nova.nome);
        save(); return json(res, 200, { ok: true, id });
      }
      if (p[3] === 'copiar') {
        const destinos = (b.destinos || []).map(getLoja).filter(l => l && l.id !== origem.id && podeLoja(eu, l.id));
        if (!destinos.length) throw new Error('Escolha as lojas de destino');
        destinos.forEach(d => { copiarConfig(origem, d, b.partes || [], eu); difundir(d.id); });
        save(); return json(res, 200, { ok: true, copiadas: destinos.length });
      }
      return json(res, 404, { erro: 'Não encontrado' });
    }
    if (p[1] === 'lojas' && req.method === 'POST') {
      if (!eu || eu.papel !== 'fornecedor') return json(res, 403, { erro: 'Só o fornecedor pode criar clientes' });
      const b = await lerCorpo(req);
      const id = String(b.id || '').toLowerCase().replace(/[^a-z0-9-]/g, '');
      if (!id || getLoja(id)) throw new Error('Identificador inválido ou já existe');
      db.lojas.push(lojaBase({ id, nome: b.nome || id, setor: b.setor || 'outro', corMarca: b.corMarca || '#4c8dff',
        filas: [{ id: 'A', nome: 'Atendimento geral', descricao: '', prefixo: 'A', cor: b.corMarca || '#4c8dff', prioridade: false, ativa: true }],
        balcoes: [{ id: '1', nome: 'Balcão 1', pausa: false }],
        modulos: { senhas: b.tipo !== 'conteudos' },
        tvs: [{ id: '1', nome: 'TV principal', layout: b.tipo === 'conteudos' ? 'sinalizacao' : 'dividido' }] }));
      if (b.copiarDe && getLoja(b.copiarDe)) copiarConfig(getLoja(b.copiarDe), getLoja(id), Object.keys(PARTES_COPIA).filter(x => x !== 'avisos'), eu);
      const dt = Math.min(365, Math.max(0, Math.round(+b.diasTeste || 0)));
      if (dt) getLoja(id).teste = { inicio: Date.now(), ate: Date.now() + dt * 864e5 };
      auditar(eu, id, 'Criou o cliente', dt ? `com ${dt} dias de teste grátis` : '');
      save(); return json(res, 200, { ok: true, id });
    }

    // ---- senha individual (telemóvel)
    if (p[1] === 'senha' && p[2]) {
      const s = db.senhas.find(x => x.id === p[2]);
      if (!s) return json(res, 404, { erro: 'Senha não encontrada' });
      if (p[3] === 'eventos') return sse(req, res, subsSenha, s.id, () => enviar(res, 'senha', estadoSenha(s)));
      if (req.method === 'GET') return json(res, 200, estadoSenha(s));
      const b = await lerCorpo(req);
      if (p[3] === 'avaliar') {
        const n = Math.round(+b.nota);
        if (!(n >= 1 && n <= 5)) throw new Error('Nota inválida');
        if (!['atendida'].includes(s.estado)) throw new Error('Só pode avaliar depois do atendimento');
        s.nota = n; s.comentario = String(b.comentario || '').slice(0, 500); s.digital = true;
      } else if (p[3] === 'desistir') {
        if (s.estado !== 'espera') throw new Error('Esta senha já não está em espera');
        s.estado = 'desistiu'; s.fim = Date.now();
      } else if (p[3] === 'ligar') { s.digital = true; }
      else if (p[3] === 'aviso') { const r = registarAviso(getLoja(s.loja), s, b.telefone, b.canal === 'sms' ? 'sms' : 'whatsapp'); difundir(s.loja); return json(res, 200, { ...estadoSenha(s), ...{ avisoRegistado: r } }); }
      else return json(res, 404, { erro: 'Ação desconhecida' });
      save(); difundir(s.loja); return json(res, 200, estadoSenha(s));
    }

    if (p[1] !== 'loja' || !p[2]) return json(res, 404, { erro: 'Não encontrado' });
    const lojaId = p[2], loja = getLoja(lojaId);
    if (!loja) return json(res, 404, { erro: 'Loja não encontrada' });
    const acao = p[3] || '';

    if (acao === 'eventos') {
      const tvId = url.searchParams.get('tv');
      if (tvId) {
        // Ecrã de TV: só com equipamento licenciado ou sessão iniciada (pré-visualização no backoffice)
        if (!ecraAutorizado(req, eu, lojaId, url.searchParams.get('equip'), 'tv', url.searchParams.get('preview') === '1')) return json(res, 403, { erro: 'Equipamento sem licença' });
        if (url.searchParams.get('preview') !== '1') { marcarPresenca(lojaId, tvId, 1); req.on('close', () => marcarPresenca(lojaId, tvId, -1)); }
      }
      if (url.searchParams.get('kiosk') === '1' && !ecraAutorizado(req, eu, lojaId, url.searchParams.get('equip'), 'kiosk', url.searchParams.get('preview') === '1'))
        return json(res, 403, { erro: 'Kiosk sem licença' });
      if (url.searchParams.get('admin') === '1' && podeLoja(eu, lojaId)) {
        if (!subsAdmin.has(lojaId)) subsAdmin.set(lojaId, new Set());
        subsAdmin.get(lojaId).add(res); req.on('close', () => subsAdmin.get(lojaId)?.delete(res));
      }
      return sse(req, res, subsLoja, lojaId, () => enviar(res, 'estado', estado(lojaId)));
    }
    if (acao === 'extras' && req.method === 'GET') {
      const t = loja.tvs.find(x => x.id === url.searchParams.get('tv')) || loja.tvs[0], r = {};
      if (['noticias', 'ambos'].includes(t.faixa.tipo)) { try { r.noticias = (await dadosNoticias({ fonte: t.faixa.fonte })).itens.map(i => i.titulo).slice(0, 10); } catch (e) { r.noticias = []; } }
      if (t.canto.tipo === 'tempo' && t.canto.cidade) {
        try { const g = await obterExterno(`geo|${t.canto.cidade}`, () => geocodificar(t.canto.cidade), 7 * 24 * 60); r.tempo = { ...(await dadosTempo(g)).atual, local: g.local || t.canto.cidade }; } catch (e) { r.tempo = null; }
      }
      res.setHeader('Cache-Control', 'no-cache'); return json(res, 200, r);
    }
    if (acao === 'widget' && req.method === 'GET' && p[4]) {
      const m = loja.media.find(x => x.id === p[4] && x.tipo === 'widget'); if (!m) return json(res, 404, { erro: 'Widget não encontrado' });
      try {
        const d = m.widget.tipo === 'tempo' ? await dadosTempo(m.widget) : m.widget.tipo === 'noticias' ? await dadosNoticias(m.widget) : {};
        res.setHeader('Cache-Control', 'no-cache'); return json(res, 200, d);
      } catch (e) { return json(res, 502, { erro: /fetch failed|abort|HTTP|ENOTFOUND|ECONN/i.test(e.message) ? `Sem ligação ao serviço de ${m.widget.tipo === 'tempo' ? 'meteorologia' : 'notícias'}. Tenta de novo em breve.` : e.message }); }
    }
    if (acao === 'voz.mp3' && req.method === 'GET') {
      if (!ecraAutorizado(req, eu, lojaId, url.searchParams.get('equip'), 'tv', true)) return json(res, 403, { erro: 'Sem licença' });
      try { const buf = await obterVoz(url.searchParams.get('t'), url.searchParams.get('g'), url.searchParams.get('v'));
        res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': buf.length, 'Cache-Control': 'public, max-age=86400' }); return res.end(buf); }
      catch (er) { return json(res, 502, { erro: er.message }); }
    }
    const publico = (req.method === 'GET' && acao === '') || (req.method === 'POST' && ['senha', 'senhas-offline'].includes(acao));
    if (!publico && !podeLoja(eu, lojaId)) return json(res, eu ? 403 : 401, { erro: eu ? 'Sem acesso a esta loja' : 'Inicie sessão' });
    if (loja.suspensa && eu?.papel !== 'fornecedor' && !publico) return json(res, 403, { erro: 'Conta suspensa. Contacte o fornecedor.' });
    if (loja.suspensa && acao === 'senha') throw new Error('Serviço temporariamente indisponível');
    // Loja com a configuração gerida no portal do fornecedor: aqui só a operação do dia a dia
    const ACOES_CONFIG = ['config', 'media', 'logo', 'widget', 'kiosk-fundo', 'kiosk-imagem', 'direto', 'avisos', 'repor'];
    if (loja.gerida && loja.soPortal && req.method === 'POST' && ACOES_CONFIG.includes(acao))
      return json(res, 403, { erro: 'A configuração desta loja é feita pelo seu fornecedor. Peça-lhe a alteração.' });
    // Perfil funcionário: só o que o tablet do balcão precisa
    if (eu?.papel === 'funcionario' && !publico && !(req.method === 'GET' ? ['senhas', 'ordem'] : ['chamar', 'chamar-mesa', 'chamar-codigo', 'repetir', 'terminar', 'ausente', 'transferir', 'balcao-filas', 'pausa']).includes(acao))
      return json(res, 403, { erro: 'O seu perfil só tem acesso ao balcão' });
    if (req.method === 'GET') {
      if (acao === '') return json(res, 200, estado(lojaId));
      if (acao === 'alertas') return json(res, 200, db.alertas.filter(a => a.loja === lojaId).slice(0, 100));
      if (acao === 'auditoria') return json(res, 200, db.auditoria.filter(a => a.loja === lojaId).slice(0, 300));
      if (acao === 'versoes') return json(res, 200, (db.versoes[lojaId] || []).map(({ dados, ...v }) => v));
      if (acao === 'exportar.csv') {
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="vez-${lojaId}-${hoje()}.csv"` });
        return res.end(csvSenhas(lojaId, Math.min(366, +url.searchParams.get('dias') || 30)));
      }
      if (acao === 'relatorio') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(relatorioHtml(lojaId, Math.min(366, +url.searchParams.get('dias') || 7))); }
      if (acao === 'config') return json(res, 200, loja);
      if (acao === 'estatisticas') return json(res, 200, estatisticas(lojaId, Math.min(120, +url.searchParams.get('dias') || 1)));
      if (acao === 'previsao') return json(res, 200, previsao(lojaId));
      if (acao === 'senhas') return json(res, 200, senhasHoje(lojaId).slice().reverse().slice(0, 300).map(s => { const c = { ...s }; delete c.telefone; return c; }));
      if (acao === 'mensagens') return json(res, 200, { usoMes: db.usoMensagens[`${lojaId}|${mesAtual()}`] || 0, permitido: loja.avisos.permitido,
        recentes: db.mensagens.filter(m => m.loja === lojaId).slice(0, 50).map(m => ({ ...m, para: mascarar(m.para) })) });
      if (acao === 'ordem') {
        const bc = loja.balcoes.find(x => x.id === url.searchParams.get('balcao'));
        const permitidas = bc?.filas?.length ? bc.filas : null;
        return json(res, 200, ordemEspera(loja, { permitidas }).slice(0, 50)
          .map(s => ({ id: s.id, codigo: s.codigo, fila: s.fila, criada: s.criada, digital: s.digital, pessoas: s.pessoas || null })));
      }
      return json(res, 404, { erro: 'Não encontrado' });
    }

    const b = await lerCorpo(req);
    const balcao = String(b.balcao ?? '');
    let r;
    const VERSAO = { direto: 'Conteúdos TV', config: null, media: 'Conteúdos TV', logo: 'Logótipo', widget: 'Conteúdos TV', 'kiosk-fundo': 'Kiosk', avisos: 'Avisos SMS/WhatsApp' };
    const mudou = acao === 'config' ? resumoCampos(b, loja) : '';
    if (acao in VERSAO) guardarVersao(loja, eu, VERSAO[acao] || mudou);
    const AUDITAR = { config: 'Alterou a configuração', media: 'Carregou um conteúdo', logo: 'Alterou o logótipo', widget: 'Alterou um widget', 'kiosk-fundo': 'Alterou o fundo do kiosk',
      avisos: 'Alterou os avisos SMS/WhatsApp', urgente: 'Mensagem urgente', 'fila-servico': 'Fila fora de serviço', repor: 'Repôs uma versão anterior', reset: 'Apagou as senhas de hoje', 'relatorio-enviar': 'Enviou o relatório por email' };
    switch (acao) {
      case 'senhas-offline': {
        if (!ecraAutorizado(req, eu, lojaId, String(b.equip || ''), 'kiosk')) return json(res, 403, { erro: 'Kiosk sem licença' });
        const res2 = (Array.isArray(b.senhas) ? b.senhas.slice(0, 500) : []).map(x => importarSenhaOffline(lojaId, x));
        const novas = res2.filter(x => x.codigo).length;
        if (novas) { console.log(`[offline] ${lojaId}: ${novas} senha(s) de kiosk sem ligação sincronizadas`); save(); }
        r = { resultados: res2 }; break;
      }
      case 'senha':
        // Senha de kiosk: só de um kiosk licenciado. Do telemóvel: só se a loja tiver a senha remota ligada.
        if (b.canal === 'remoto' ? loja.senhaRemota === false : !ecraAutorizado(req, eu, lojaId, String(b.equip || ''), 'kiosk'))
          return json(res, 403, { erro: b.canal === 'remoto' ? 'Senha pelo telemóvel desligada nesta loja' : 'Kiosk sem licença: ative-o no painel do fornecedor' });
        r = novaSenha(lojaId, b.fila, b.canal === 'remoto' ? 'remoto' : 'kiosk', b.pessoas); break;
      case 'chamar-mesa': {
        const bcM = loja.balcoes.find(x => x.id === balcao); if (!bcM) throw new Error('Balcão inválido');
        if (!bcM.mesas) throw new Error('Este chamador não está configurado para gerir mesas');
        const lugares = Math.min(40, Math.max(1, Math.round(+b.lugares || 0))); if (!lugares) throw new Error('Indique os lugares da mesa');
        const sM = escolherMesa(loja, lugares, bcM.filas?.length ? bcM.filas : null);
        if (!sM) { r = { vazio: true }; break; }
        fecharAtual(lojaId, balcao); marcarChamada(sM, balcao);
        const mesa = String(b.mesa || '').trim().slice(0, 20);
        sM.destino = mesa ? (/^\d+$/.test(mesa) ? `Mesa ${mesa}` : mesa) : null; sM.lugares = lugares;
        anunciar(lojaId, sM); save(); r = sM; break;
      }
      case 'widget': {
        const w = normWidget(b.widget || {});
        if (w.tipo === 'tempo' && w.cidade && !b.widget.lat) Object.assign(w, await geocodificar(w.cidade));
        let item;
        if (b.id) { item = loja.media.find(x => x.id === b.id && x.tipo === 'widget'); if (!item) throw new Error('Widget não encontrado'); Object.assign(item, normMedia({ ...item, widget: w, nome: b.nome || item.nome, duracao: b.duracao || item.duracao })); }
        else { item = normMedia({ tipo: 'widget', widget: w, nome: b.nome || 'Widget', duracao: b.duracao || 15 }); loja.media.push(item); }
        save(); r = item; break;
      }
      case 'avisos': {
        const a = b.avisos || {};
        loja.avisos = normAvisos({ ...loja.avisos, ...a, permitido: eu.papel === 'fornecedor' && a.permitido !== undefined ? a.permitido : loja.avisos.permitido });
        save(); r = loja.avisos; break;
      }
      case 'chamar': {
        // Filas fixas por balcão: o tablet só pode chamar as filas desse balcão
        const bcF = loja.balcoes.find(x => x.id === balcao), perm = loja.filasBalcaoFixas && bcF?.filas?.length ? bcF.filas : null;
        const pedidas = Array.isArray(b.filas) && b.filas.length ? b.filas.map(String) : null;
        if (perm && pedidas && pedidas.some(f => !perm.includes(f))) throw new Error('Este balcão não atende essa fila');
        r = chamarSeguinte(lojaId, balcao, pedidas || perm, !!b.manual); break;
      }
      case 'chamar-codigo': if (b.manual && !loja.chamada.escolhaBalcao) throw new Error('A escolha no balcão está desligada');
        { const bcF = loja.balcoes.find(x => x.id === balcao), alvo = senhasHoje(lojaId).find(x => x.codigo === String(b.codigo || '').toUpperCase());
          if (loja.filasBalcaoFixas && bcF?.filas?.length && alvo && !bcF.filas.includes(alvo.fila)) throw new Error('Este balcão não atende essa fila'); } r = chamarCodigo(lojaId, balcao, String(b.codigo || '')); break;
      case 'repetir': { r = senhaAtiva(lojaId, balcao); r.chamadas++; anunciar(lojaId, r, true); save(); break; }
      case 'terminar': r = fecharAtual(lojaId, balcao, 'atendida'); save(); break;
      case 'ausente': r = fecharAtual(lojaId, balcao, 'ausente'); save(); break;
      case 'transferir': {
        r = senhaAtiva(lojaId, balcao);
        if (!loja.filas.find(f => f.id === b.fila)) throw new Error('Fila inválida');
        Object.assign(r, { estado: 'espera', fila: b.fila, balcao: null, chamada: null }); save(); break;
      }
      case 'balcao-filas': {
        if (loja.filasBalcaoFixas && eu?.papel === 'funcionario') throw new Error('As filas de cada balcão são definidas pelo gerente');
        const bc = loja.balcoes.find(x => x.id === balcao); if (!bc) throw new Error('Balcão inválido');
        bc.filas = (Array.isArray(b.filas) ? b.filas : []).map(String).filter(id => loja.filas.some(f => f.id === id));
        if (bc.filas.length === loja.filas.length) bc.filas = [];
        save(); r = bc; break;
      }
      case 'pausa': {
        const bc = loja.balcoes.find(x => x.id === balcao); if (!bc) throw new Error('Balcão inválido');
        if (b.pausa) fecharAtual(lojaId, balcao);
        bc.pausa = !!b.pausa; save(); r = bc; break;
      }
      case 'config': {
        ['nome', 'setor', 'mensagem', 'filas', 'balcoes', 'corMarca', 'logo', 'talao', 'senhaRemota', 'balcaoCliente', 'filasBalcaoFixas']
          .forEach(k => { if (b[k] !== undefined) loja[k] = b[k]; });
        if (b.chamada) { loja.chamada = normChamada(b.chamada); loja.ciclo = 0; Object.assign(loja, lojaBase(loja)); }
        if (b.kiosk && typeof b.kiosk === 'object') loja.kiosk = normKiosk({ ...loja.kiosk, ...b.kiosk });
        if (b.horario) loja.horario = normHorario(b.horario);
        if (b.alertas) loja.alertas = normAlertasLoja(b.alertas);
        if (b.relatorio) loja.relatorio = { email: String(b.relatorio.email || '').slice(0, 200), semanal: !!b.relatorio.semanal, ultimo: loja.relatorio.ultimo };
        if (Array.isArray(b.tvs) && b.tvs.length) loja.tvs = b.tvs.map(normTv);
        if (b.filas || b.balcoes) Object.assign(loja, lojaBase(loja)); // renormaliza pesos / filas dos balcões
        if (Array.isArray(b.media)) {
          // Só aceita ficheiros que já pertencem à loja (não permite injetar URLs externos)
          const existentes = new Map(loja.media.map(m => [m.id, m]));
          const novos = b.media.filter(m => existentes.has(m.id)).map(m => normMedia({ ...existentes.get(m.id), ...m, url: existentes.get(m.id).url, tipo: existentes.get(m.id).tipo }));
          apagarFicheirosOrfaos(loja, loja.media.filter(m => !novos.some(n => n.id === m.id)));
          loja.media = novos;
        }
        save(); r = loja; break;
      }
      case 'media': {
        const url = guardarFicheiro(lojaId, b.nome, b.dados, ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp4', '.webm']);
        const item = normMedia({ url, nome: b.titulo || b.nome, largura: b.largura, altura: b.altura, ajuste: b.ajuste,
          bytes: fs.statSync(path.join(MEDIA_DIR, path.basename(url))).size });
        loja.media.push(item);
        save(); r = item; break;
      }
      case 'direto': {
        const item = normMedia({ tipo: 'direto', nome: b.nome, url: b.url, som: b.som, duracao: b.duracao || 600 });
        if (!item.url) throw new Error('Endereço da emissão inválido (deve começar por http:// ou https://)');
        loja.media.push(item); save(); r = item; break;
      }
      case 'kiosk-imagem': { r = { url: guardarFicheiro(lojaId, b.nome, b.dados, ['.png', '.jpg', '.jpeg', '.webp', '.svg']) }; break; }
      case 'kiosk-fundo': { loja.kiosk = normKiosk({ ...loja.kiosk, fundo: 'imagem', imagem: guardarFicheiro(lojaId, b.nome, b.dados, ['.png', '.jpg', '.jpeg', '.webp']) }); save(); r = { kiosk: loja.kiosk }; break; }
      case 'logo': { loja.logo = guardarFicheiro(lojaId, b.nome, b.dados, ['.png', '.jpg', '.jpeg', '.webp', '.svg']); save(); r = { logo: loja.logo }; break; }
      case 'urgente': {
        const t = String(b.texto || '').trim().slice(0, 200);
        loja.urgente = t ? { texto: t, tipo: b.tipo === 'info' ? 'info' : 'alerta', ate: +b.minutos > 0 ? Date.now() + Math.min(10080, +b.minutos) * 60e3 : null, de: Date.now(), por: eu.nome } : null;
        save(); r = loja.urgente; b.detalhe = t || 'removida'; break;
      }
      case 'fila-servico': {
        const f = loja.filas.find(x => x.id === b.fila); if (!f) throw new Error('Fila inválida');
        f.foraServico = !!b.foraServico; save(); r = f; b.detalhe = `${f.nome}: ${f.foraServico ? 'fora de serviço' : 'disponível'}`; break;
      }
      case 'alertas-lidos': db.alertas.forEach(a => { if (a.loja === lojaId) a.lido = true; }); save(); r = { ok: true }; break;
      case 'repor': {
        const v = (db.versoes[lojaId] || []).find(x => x.id === b.id); if (!v) throw new Error('Versão não encontrada');
        guardarVersao(loja, eu, 'Antes de repor uma versão', true);
        const permitido = loja.avisos.permitido;
        Object.assign(loja, lojaBase({ ...loja, ...JSON.parse(JSON.stringify(v.dados)) })); loja.avisos.permitido = permitido; loja.ciclo = 0;
        save(); r = { ok: true }; b.detalhe = `versão de ${new Date(v.data).toLocaleString('pt-PT')} (${v.resumo})`; break;
      }
      case 'relatorio-enviar': r = await enviarEmail(b.email || loja.relatorio.email, `Resumo · ${loja.nome}`, relatorioHtml(lojaId, Math.min(366, +b.dias || 7))); b.detalhe = (r.para || []).join(', '); break;
      case 'reset': db.senhas = db.senhas.filter(s => !(s.loja === lojaId && s.dia === hoje())); save(true); r = { ok: true }; break;
      default: return json(res, 404, { erro: 'Ação desconhecida' });
    }
    if (MODO_LOJA && loja.gerida && req.method === 'POST' && ACOES_CONFIG.includes(acao)) agendarEnvioPortal(eu?.nome || eu?.utilizador || '');
    if (AUDITAR[acao] && !(acao === 'config' && !mudou)) { auditar(eu, lojaId, AUDITAR[acao], b.detalhe || (acao === 'config' ? mudou : acao === 'media' ? b.titulo || b.nome || '' : '')); save(); }
    difundir(lojaId);
    return json(res, 200, r ?? { ok: true });
  } catch (e) {
    return json(res, 400, { erro: e.message });
  }
});

setInterval(() => { try { verificarOperacao(); } catch (e) { console.error('[operação]', e); } }, 60000);
setInterval(() => { try { verificarEcras(); } catch (e) { console.error('[ecrãs]', e); } }, 20000);
setTimeout(() => { try { verificarEcras(); verificarOperacao(); } catch (e) { console.error(e); } }, 3000);
setInterval(() => { try { verificarCopias(); } catch (e) { console.error('[cópias]', e); } }, 10 * 60e3);
setTimeout(() => { try { verificarCopias(); } catch (e) { console.error('[cópias]', e); } }, 20000);
let diaAtual = hoje();
setInterval(() => { if (hoje() !== diaAtual) { diaAtual = hoje(); db.lojas.forEach(l => difundir(l.id)); } }, 30000);
// Atualiza estimativas de tempo nos telemóveis a cada 30s
setInterval(() => subsSenha.size && db.lojas.forEach(l => difundir(l.id)), 30000);

// Nunca deixar o servidor cair por um erro inesperado (a loja não pode parar)
process.on('uncaughtException', e => console.error('[erro]', e));

server.listen(PORT, () => {
  console.log(`\n  Vez · Gestão inteligente de filas\n  Local:      http://localhost:${PORT}\n  Na rede:    ${urlPublica()}\n  Backoffice: ${urlPublica()}/login\n  TVs:        ${urlPublica()}/player\n`);
});
