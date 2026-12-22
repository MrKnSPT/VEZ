// Gera 5 semanas de dados de demonstração (para mostrar estatísticas, previsões e satisfação a clientes).
// Uso: parar o servidor → node demo-dados.js → arrancar o servidor.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { armazem } = require('./lib/armazem').abrir(process.env.VEZ_DADOS ? path.resolve(process.env.VEZ_DADOS) : __dirname);
const db = armazem.carregar();
if (!db) { console.log('Arranque o servidor uma vez primeiro (cria a base de dados).'); process.exit(1); }
const rnd = (a, b) => a + Math.random() * (b - a);
const diaDe = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const PERFIS = {
  restauracao: { 11: 8, 12: 22, 13: 18, 14: 5, 15: 2, 16: 2, 17: 4, 18: 8, 19: 17, 20: 14, 21: 4 },
  farmacia: { 9: 8, 10: 11, 11: 12, 12: 9, 13: 6, 14: 7, 15: 9, 16: 10, 17: 12, 18: 11, 19: 6 },
  automovel: { 9: 3, 10: 5, 11: 5, 12: 3, 13: 1, 14: 3, 15: 5, 16: 5, 17: 4, 18: 2 },
};
// Fim de semana mais movimentado na restauração
const FATOR_DIA = { restauracao: [1.5, 0.7, 0.8, 0.85, 0.95, 1.2, 1.6], farmacia: [0.3, 1.1, 1, 1, 1, 1.05, 0.7], automovel: [0, 0.9, 0.9, 1, 1, 1.1, 1.4] };
const COMENTARIOS = {
  5: ['Muito rápido, adorei ser avisado no telemóvel!', 'Atendimento excelente, simpáticos.', 'Perfeito, fui ao café enquanto esperava.', 'Super organizado.'],
  4: ['Bom atendimento, só demorou um pouco.', 'Gostei do sistema de senhas.', 'Tudo certo.'],
  3: ['Esperei mais do que o previsto.', 'Razoável.'],
  2: ['Muita espera à hora de almoço.', 'Poderiam ter mais balcões abertos.'],
  1: ['Demorou demasiado tempo.'],
};
const notaAleatoria = () => { const r = Math.random(); return r < 0.55 ? 5 : r < 0.82 ? 4 : r < 0.92 ? 3 : r < 0.97 ? 2 : 1; };

db.senhas = [];
// Restaurante de demonstração: fila de Mesas e o Balcão 1 a gerir as mesas
{
  const d = db.lojas.find(l => l.id === 'demo');
  if (d && !d.filas.some(f => f.modoMesa)) d.filas.push({ id: 'M', nome: 'Mesas', descricao: 'Comer cá', prefixo: 'M', cor: '#b45309', prioridade: false, ativa: true, peso: 1, modoMesa: true, maxPessoas: 10 });
  if (d) {
    d.balcoes.forEach(b => { if (b.id === '1') b.mesas = true; });
  }
}
// Conteúdos de exemplo para a TV da churrasqueira
const demo = db.lojas.find(l => l.id === 'demo');
if (demo && !demo.media.length && fs.existsSync(path.join(__dirname, 'public/media/demo-promo-1.jpg')))
  demo.media = [
    { id: 'promo1', url: '/media/demo-promo-1.jpg', nome: 'Menu do dia', duracao: 10, ajuste: 'preencher', largura: 1280, altura: 960, bytes: 64412, de: '11:00', ate: '15:30' },
    { id: 'promo2', url: '/media/demo-promo-2.jpg', nome: 'Senha no telemóvel', duracao: 10, ajuste: 'preencher', largura: 1280, altura: 960, bytes: 68230 },
  ];
const bout = db.lojas.find(l => l.id === 'boutique');
if (bout && !bout.media.length && fs.existsSync(path.join(__dirname, 'public/media/demo-boutique-1.jpg')))
  bout.media = [
    { id: 'b1', url: '/media/demo-boutique-1.jpg', nome: 'Coleção de inverno', duracao: 8, ajuste: 'preencher', largura: 1920, altura: 1080 },
    { id: 'b2', url: '/media/demo-boutique-2.jpg', nome: 'Saldos', duracao: 8, ajuste: 'ajustar', largura: 1080, altura: 1350 },
  ];
// Widgets de exemplo (conteúdos dinâmicos) e avisos por SMS/WhatsApp na churrasqueira
if (demo && !demo.media.some(m => m.tipo === 'widget')) demo.media.push(
  { id: 'wtempo', tipo: 'widget', nome: 'Meteorologia', duracao: 10, widget: { tipo: 'tempo', tema: 'marca', cidade: 'Braga', lat: 41.55, lon: -8.42, local: 'Braga, Portugal' } },
  { id: 'wmenu', tipo: 'widget', nome: 'Menu do dia', duracao: 15, de: '11:00', ate: '15:30', widget: { tipo: 'menu', tema: 'escuro', titulo: 'Menu do dia', subtitulo: 'Prato + bebida + café', rodape: 'Pergunte pelas opções vegetarianas 🌱', itens: [
    { nome: 'Frango no carvão', desc: 'Meio frango, batata frita e salada', preco: '7,50 €', destaque: true }, { nome: 'Costeletas de porco', desc: 'Com arroz de feijão', preco: '8,00 €' },
    { nome: 'Picanha grelhada', desc: 'Arroz, feijão preto e farofa', preco: '11,90 €' }, { nome: 'Bacalhau à Brás', desc: '', preco: '8,50 €' }] } },
  { id: 'wnot', tipo: 'widget', nome: 'Notícias', duracao: 15, widget: { tipo: 'noticias', tema: 'escuro', fonte: 'https://www.rtp.pt/noticias/rss', nomeFonte: 'RTP Notícias', quantas: 5 } },
  { id: 'wpromo', tipo: 'widget', nome: 'Promoção', duracao: 10, widget: { tipo: 'anuncio', tema: 'marca', etiqueta: 'Só esta semana', emoji: '🔥', titulo: 'Frango inteiro + batatas + salada', texto: 'Para levar ou comer cá. Peça já ao balcão!', preco: '9,90 €' } });
if (demo) { demo.avisos = Object.assign({}, demo.avisos || {}, { permitido: true, ativo: true, canais: ['whatsapp', 'sms'], quando: 2, numeroWhatsapp: '+351912345678' }); }
if (bout && !bout.media.some(m => m.tipo === 'widget')) bout.media.push(
  { id: 'wsocial', tipo: 'widget', nome: 'Instagram', duracao: 8, widget: { tipo: 'social', tema: 'claro', rede: 'instagram', utilizador: '@boutiquelumiere', url: 'https://instagram.com/boutiquelumiere', texto: 'Novidades todas as semanas. Siga-nos!' } },
  { id: 'wcont', tipo: 'widget', nome: 'Black Friday', duracao: 8, widget: { tipo: 'contagem', tema: 'escuro', titulo: 'A Black Friday começa em', alvo: new Date(Date.now() + 13 * 864e5).toISOString().slice(0, 10) + 'T09:00', fim: 'Já começou! Até 50% em toda a loja' } },
  { id: 'whor', tipo: 'widget', nome: 'Horário', duracao: 8, widget: { tipo: 'horario', tema: 'marca', titulo: 'Horário', nota: 'Encerrado aos feriados', linhas: [
    { dia: 'Segunda a sexta', horas: '10:00 – 19:30' }, { dia: 'Sábado', horas: '10:00 – 20:00' }, { dia: 'Domingo', horas: '14:00 – 19:00' }] } });
const agora = Date.now();
for (const loja of db.lojas) {
  if (loja.modulos?.senhas === false || !loja.filas?.length) continue; // lojas só com conteúdos
  const perfil = PERFIS[loja.setor] || PERFIS.farmacia;
  const fatores = FATOR_DIA[loja.setor] || FATOR_DIA.farmacia;
  for (let d = 35; d >= 0; d--) {
    const base = new Date(agora - d * 864e5);
    const dia = diaDe(base);
    const cont = {}, lista = [];
    for (const [h, n] of Object.entries(perfil)) {
      const qtd = Math.round(n * fatores[base.getDay()] * rnd(0.75, 1.25));
      for (let i = 0; i < qtd; i++) {
        const t = new Date(base); t.setHours(+h, 0, 0, 0);
        const criada = t.getTime() + rnd(0, 3600e3);
        if (criada > agora - 12 * 60e3) continue;
        const r = Math.random();
        const fila = loja.filas[r < 0.6 ? 0 : r < 0.88 ? 1 : 2] || loja.filas[0];
        lista.push({ criada, fila });
      }
    }
    lista.sort((a, b) => a.criada - b.criada);
    for (const { criada, fila } of lista) {
      cont[fila.id] = (cont[fila.id] || 0) + 1;
      const espera = rnd(40, 540) * (fila.prioridade ? 0.3 : 1);
      const atend = rnd(70, 290);
      const ausente = Math.random() < 0.035;
      const digital = Math.random() < 0.45;
      const s = {
        id: crypto.randomUUID(), loja: loja.id, fila: fila.id, origem: fila.id, dia, numero: cont[fila.id],
        codigo: fila.prefixo + String(cont[fila.id]).padStart(3, '0'), canal: digital && Math.random() < 0.4 ? 'remoto' : 'kiosk', digital,
        estado: ausente ? 'ausente' : 'atendida', criada, chamada: criada + espera * 1000,
        fim: criada + (espera + (ausente ? 25 : atend)) * 1000,
        balcao: loja.balcoes[Math.floor(Math.random() * loja.balcoes.length)].id, chamadas: ausente ? 3 : 1,
      };
      if (!ausente && digital && Math.random() < 0.5) {
        s.nota = espera > 420 && Math.random() < 0.5 ? Math.min(notaAleatoria(), 3) : notaAleatoria();
        if (Math.random() < 0.3) { const c = COMENTARIOS[s.nota]; s.comentario = c[Math.floor(Math.random() * c.length)]; }
      }
      db.senhas.push(s);
    }
  }
}
armazem.guardar(db, true); armazem.fechar();
console.log(`Gerados ${db.senhas.length} registos de demonstração (5 semanas, ${db.lojas.length} lojas).`);
