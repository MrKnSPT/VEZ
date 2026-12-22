'use strict';
// Testes automáticos do Vez: arrancam servidores reais numa pasta temporária e testam pela API.
// Correr com:  npm test   (ou: node --test test/)
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
let portaSeguinte = 3700 + Math.floor(Math.random() * 200);

async function arrancar(dir, env = {}) {
  const porta = portaSeguinte++;
  const p = spawn(process.execPath, ['--experimental-sqlite', '--disable-warning=ExperimentalWarning', path.join(RAIZ, 'server.js')], {
    env: { ...process.env, PORT: String(porta), VEZ_DADOS: dir, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = ''; p.stdout.on('data', d => (log += d)); p.stderr.on('data', d => (log += d));
  const base = `http://127.0.0.1:${porta}`;
  for (let i = 0; i < 100; i++) {
    try { await fetch(base + '/login'); break; } catch { await new Promise(r => setTimeout(r, 100)); }
    if (i === 99) throw new Error('O servidor não arrancou:\n' + log);
  }
  const srv = { base, proc: p, log: () => log, cookie: '' };
  srv.parar = () => new Promise(r => { p.once('exit', r); p.kill('SIGTERM'); });
  srv.pedir = async (url, corpo) => {
    const r = await fetch(base + url, { method: corpo ? 'POST' : 'GET', headers: { 'content-type': 'application/json', cookie: srv.cookie }, body: corpo ? JSON.stringify(corpo) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) srv.cookie = sc.split(';')[0];
    const txt = await r.text(); let dados; try { dados = JSON.parse(txt); } catch { dados = txt; }
    return { status: r.status, dados };
  };
  srv.ok = async (url, corpo) => { const r = await srv.pedir(url, corpo); assert.ok(r.status < 400, `${url} → ${r.status} ${JSON.stringify(r.dados)}`); return r.dados; };
  srv.entrar = async () => {
    const pass = fs.readFileSync(path.join(dir, 'PRIMEIRO-ACESSO.txt'), 'utf8').match(/Palavra-passe:\s*(\S+)/)[1];
    await srv.ok('/api/login', { utilizador: 'admin', password: pass });
  };
  return srv;
}
const pastaTemp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vez-teste-'));
const L = '/api/loja/demo';

describe('Servidor e páginas', () => {
  let s, dir;
  before(async () => { dir = pastaTemp(); s = await arrancar(dir); });
  after(async () => { await s.parar(); fs.rmSync(dir, { recursive: true, force: true }); });

  test('as páginas principais abrem', async () => {
    for (const p of ['/', '/login', '/kiosk?loja=demo', '/tv?loja=demo', '/balcao?loja=demo', '/admin', '/entrar?loja=demo', '/player', '/vez.js', '/vez.css'])
      assert.equal((await s.pedir(p)).status, 200, p);
  });
  test('login: palavra-passe errada é recusada', async () => {
    const r = await s.pedir('/api/login', { utilizador: 'admin', password: 'errada' });
    assert.ok(r.status >= 400);
  });
  test('backoffice exige sessão', async () => {
    const r = await s.pedir('/api/lojas'); assert.ok(r.status >= 400);
  });
});

describe('Senhas e chamadas', () => {
  let s, dir;
  before(async () => { dir = pastaTemp(); s = await arrancar(dir); await s.entrar(); });
  after(async () => { await s.parar(); fs.rmSync(dir, { recursive: true, force: true }); });

  test('tirar senha, chamar e terminar', async () => {
    const e0 = await s.ok(L);
    const fila = e0.filas.find(f => !f.prioridade);
    const a = await s.ok(L + '/senha', { fila: fila.id, canal: 'remoto' });
    assert.match(a.codigo, new RegExp('^' + fila.prefixo + '\\d{3}$'));
    const b = await s.ok(L + '/senha', { fila: fila.id, canal: 'remoto' });
    assert.equal(b.aFrente, 1);
    const ch = await s.ok(L + '/chamar', { balcao: '1' });
    assert.equal(ch.codigo, a.codigo, 'chama por ordem de chegada');
    const e1 = await s.ok(L);
    assert.equal(e1.balcoes.find(x => x.id === '1').atual.codigo, a.codigo);
    await s.ok(L + '/terminar', { balcao: '1' });
    const st = await s.ok('/api/senha/' + a.id);
    assert.equal(st.estado, 'atendida');
  });
  test('prioritários são chamados primeiro', async () => {
    const e = await s.ok(L);
    const normal = e.filas.find(f => !f.prioridade), pri = e.filas.find(f => f.prioridade);
    await s.ok(L + '/config', { chamada: { ...e.loja.chamada, modo: 'prioridade' } });
    await s.ok(L + '/senha', { fila: normal.id, canal: 'remoto' });
    const p = await s.ok(L + '/senha', { fila: pri.id, canal: 'remoto' });
    let ch; do { ch = await s.ok(L + '/chamar', { balcao: '1' }); } while (ch && ch.fila !== pri.id && ch.codigo.startsWith(normal.prefixo) && ch.criada < p.criada);
    assert.equal(ch.codigo, p.codigo);
  });
  test('chamar uma senha específica', async () => {
    const e = await s.ok(L), f = e.filas[0];
    const x = await s.ok(L + '/senha', { fila: f.id, canal: 'remoto' });
    const r = await s.ok(L + '/chamar-codigo', { balcao: '2', codigo: x.codigo.toLowerCase() });
    assert.equal(r.codigo, x.codigo);
  });
  test('filas fixas por balcão: o balcão não chama outras filas', async () => {
    const cfg = await s.ok(L + '/config');
    const [f1, f2] = cfg.filas.filter(f => !f.prioridade);
    const balcoes = cfg.balcoes.map(b => (b.id === '2' ? { ...b, filas: [f1.id] } : b));
    await s.ok(L + '/config', { balcoes, filasBalcaoFixas: true });
    const y = await s.ok(L + '/senha', { fila: f2.id, canal: 'remoto' });
    const r = await s.pedir(L + '/chamar-codigo', { balcao: '2', codigo: y.codigo });
    assert.ok(r.status >= 400, 'deve recusar');
    await s.ok(L + '/config', { filasBalcaoFixas: false });
  });
});

describe('Restaurante: mesas', () => {
  let s, dir;
  before(async () => {
    dir = pastaTemp(); s = await arrancar(dir); await s.entrar();
    const cfg = await s.ok(L + '/config');
    const filas = [...cfg.filas, { id: 'M', nome: 'Mesas', prefixo: 'M', cor: '#b45309', ativa: true, peso: 1, modoMesa: true, maxPessoas: 10 }];
    await s.ok(L + '/config', { filas, balcoes: cfg.balcoes.map(b => ({ ...b, mesas: b.id === '1' })) });
  });
  after(async () => { await s.parar(); fs.rmSync(dir, { recursive: true, force: true }); });
  const tirar = n => s.ok(L + '/senha', { fila: 'M', pessoas: n, canal: 'remoto' });

  test('fila de mesas exige o nº de pessoas', async () => {
    const r = await s.pedir(L + '/senha', { fila: 'M', canal: 'remoto' }); assert.ok(r.status >= 400);
    const r2 = await s.pedir(L + '/senha', { fila: 'M', pessoas: 11, canal: 'remoto' }); assert.ok(r2.status >= 400);
  });
  test('chama o grupo que melhor ocupa a mesa', async () => {
    const g2 = await tirar(2), g6 = await tirar(6), g4 = await tirar(4), g8 = await tirar(8);
    assert.equal((await s.ok(L + '/chamar-mesa', { balcao: '1', lugares: 4, mesa: '12' })).codigo, g4.codigo);
    assert.equal((await s.ok(L + '/chamar-mesa', { balcao: '1', lugares: 6 })).codigo, g6.codigo);
    assert.equal((await s.ok(L + '/chamar-mesa', { balcao: '1', lugares: 6 })).codigo, g2.codigo, 'o de 8 não cabe');
    assert.equal((await s.ok(L + '/chamar-mesa', { balcao: '1', lugares: 4 })).vazio, true, 'ninguém cabe');
    const st = await s.ok('/api/senha/' + g8.id); assert.equal(st.estado, 'espera');
    const e = await s.ok(L); assert.ok(e.chamadas.some(c => c.balcaoNome === 'Mesa 12'), 'a TV mostra a mesa');
  });
  test('chamador sem "Gere mesas" é recusado', async () => {
    await tirar(2);
    const r = await s.pedir(L + '/chamar-mesa', { balcao: '2', lugares: 4 }); assert.ok(r.status >= 400);
  });
});

describe('Kiosks e TVs instalados em separado', () => {
  let s, dir;
  before(async () => { dir = pastaTemp(); s = await arrancar(dir); await s.entrar(); });
  after(async () => { await s.parar(); fs.rmSync(dir, { recursive: true, force: true }); });
  const registar = async (id, tipo) => (await fetch(s.base + '/api/equip/registo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, tipo }) })).json();
  test('/kiosk sem loja abre a ativação de kiosk', async () => {
    const r = await fetch(s.base + '/kiosk', { redirect: 'manual' });
    assert.equal(r.status, 302); assert.match(r.headers.get('location'), /^\/player\?tipo=kiosk/);
  });
  test('um kiosk só se ativa como kiosk e uma TV só como TV', async () => {
    const k = await registar('kiosk-teste-0000000001', 'kiosk'), t = await registar('tv-teste-00000000000001', 'tv');
    assert.ok((await s.pedir('/api/fornecedor/ativar', { codigo: k.codigo, loja: 'demo', tv: '1' })).status >= 400);
    assert.ok((await s.pedir('/api/fornecedor/ativar', { codigo: t.codigo, loja: 'demo', tv: '__kiosk' })).status >= 400);
    await s.ok('/api/fornecedor/ativar', { codigo: k.codigo, loja: 'demo', tv: '__kiosk' });
    await s.ok('/api/fornecedor/ativar', { codigo: t.codigo, loja: 'demo', tv: (await s.ok(L + '/config')).tvs[0].id });
    const eq = (await s.ok('/api/fornecedor/resumo')).equipamentos;
    assert.equal(eq.find(e => e.codigo === k.codigo).funcao, 'kiosk'); assert.equal(eq.find(e => e.codigo === t.codigo).funcao, 'tv');
  });
});

describe('Kiosk sem ligação', () => {
  let s, dir;
  before(async () => { dir = pastaTemp(); s = await arrancar(dir); await s.entrar(); });
  after(async () => { await s.parar(); fs.rmSync(dir, { recursive: true, force: true }); });
  const uuid = () => require('node:crypto').randomUUID();

  test('senhas tiradas sem ligação entram na fila pela hora real', async () => {
    const f = (await s.ok(L)).filas.find(x => !x.prioridade);
    const antes = Date.now() - 5 * 60e3;
    const online = await s.ok(L + '/senha', { fila: f.id, canal: 'remoto' });
    const off = { id: uuid(), fila: f.id, codigo: f.prefixo + '601', criada: antes };
    const r = await s.ok(L + '/senhas-offline', { senhas: [off] });
    assert.equal(r.resultados[0].codigo, f.prefixo + '601', 'mantém o código impresso');
    const st = await s.ok('/api/senha/' + off.id);
    assert.equal(st.aFrente, 0, 'tirada antes, fica à frente');
    assert.equal((await s.ok('/api/senha/' + online.id)).aFrente, 1);
    const r2 = await s.ok(L + '/senhas-offline', { senhas: [off] });
    assert.equal(r2.resultados[0].codigo, f.prefixo + '601', 'reenvio não duplica');
    const n = (await s.ok(L + '/senhas')).filter(x => x.id === off.id).length; assert.equal(n, 1);
    const seg = await s.ok(L + '/senha', { fila: f.id, canal: 'remoto' });
    assert.equal(seg.codigo, f.prefixo + '002', 'a numeração normal continua sem saltos');
  });
  test('código já usado recebe outro; senha de outro dia é recusada', async () => {
    const f = (await s.ok(L)).filas.find(x => !x.prioridade);
    const r = await s.ok(L + '/senhas-offline', { senhas: [
      { id: uuid(), fila: f.id, codigo: f.prefixo + '601', criada: Date.now() },
      { id: uuid(), fila: f.id, codigo: f.prefixo + '602', criada: Date.now() - 3 * 864e5 },
      { id: 'invalido', fila: f.id, codigo: 'X', criada: Date.now() }] });
    assert.ok(r.resultados[0].codigo && r.resultados[0].codigo !== f.prefixo + '601' && r.resultados[0].mudouCodigo);
    assert.ok(r.resultados[1].erro); assert.ok(r.resultados[2].erro);
  });
  test('sem licença de kiosk é recusado', async () => {
    const c = s.cookie; s.cookie = '';
    const r = await s.pedir(L + '/senhas-offline', { senhas: [] }); s.cookie = c;
    assert.equal(r.status, 403);
  });
});

describe('Configuração enviada do portal para o servidor da loja', () => {
  test('a configuração fica igual no portal e na loja (alterações nos dois sítios)', { timeout: 90e3 }, async () => {
    const dc = pastaTemp(), dl = pastaTemp();
    const central = await arrancar(dc); await central.entrar();
    const loja = await arrancar(dl, { VEZ_MODO_LOJA: '1', VEZ_LICENCA_URL: central.base });
    const esperar = async (f, s = 45) => { for (let i = 0; i < s * 5; i++) { const v = await f(); if (v) return v; await new Promise(r => setTimeout(r, 200)); } return null; };
    const estadoLoja = async () => (await (await fetch(loja.base + '/api/loja/loja')).json());
    try {
      const eq = await esperar(async () => (await central.ok('/api/fornecedor/resumo')).equipamentos.find(e => e.plataforma === 'servidor'));
      assert.ok(eq, 'o servidor da loja registou-se');
      await central.ok('/api/fornecedor/ativar', { codigo: eq.codigo, loja: 'demo', tv: '__servidor' });
      assert.ok(await esperar(async () => (await estadoLoja()).loja?.gerida), 'recebeu a configuração do portal');
      assert.equal((await estadoLoja()).loja.nome, 'Churrasqueira O Brasido');
      // alteração no portal chega em segundos
      await central.ok(L + '/config', { mensagem: 'Do portal' });
      assert.ok(await esperar(async () => (await estadoLoja()).loja.mensagem === 'Do portal', 10), 'mensagem chegou');
      // funcionário criado no portal entra na loja
      await central.ok('/api/fornecedor/utilizador', { acao: 'criar', nome: 'Rui', utilizador: 'rui', password: 'segredo123', papel: 'funcionario', lojas: ['demo'] });
      const login = async () => (await fetch(loja.base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ utilizador: 'rui', password: 'segredo123' }) })).ok;
      assert.ok(await esperar(login, 10), 'funcionário do portal entra na loja');
      // alteração feita na loja sobe para o portal
      await loja.entrar();
      await loja.ok('/api/loja/loja/config', { corMarca: '#123456' });
      assert.ok(await esperar(async () => (await central.ok(L + '/config')).corMarca === '#123456', 10), 'alteração da loja chegou ao portal');
      // alterações em campos diferentes nos dois lados ficam as duas
      await loja.ok('/api/loja/loja/config', { talao: 'auto' });
      await central.ok(L + '/config', { senhaRemota: false });
      assert.ok(await esperar(async () => { const c = await central.ok(L + '/config'), e = await estadoLoja(); return c.talao === 'auto' && e.loja.talao === 'auto' && e.loja.senhaRemota === false && c.senhaRemota === false; }, 15), 'as duas alterações ficam nos dois lados');
      // a pausa funciona e sobrevive à sincronização
      await loja.ok('/api/loja/loja/pausa', { balcao: '1', pausa: true });
      await central.ok(L + '/config', { mensagem: 'Outra vez' });
      assert.ok(await esperar(async () => (await estadoLoja()).loja.mensagem === 'Outra vez', 10));
      assert.equal((await estadoLoja()).balcoes.find(b => b.id === '1').pausa, true, 'a pausa local mantém-se');
      // "só no portal": a loja deixa de poder alterar
      await central.ok('/api/fornecedor/loja', { id: 'demo', soPortal: true });
      assert.ok(await esperar(async () => (await estadoLoja()).loja.soPortal, 10));
      assert.equal((await loja.pedir('/api/loja/loja/config', { mensagem: 'local' })).status, 403);
      await new Promise(r => setTimeout(r, 2000));
            const st = (await central.ok('/api/fornecedor/resumo')).equipamentos.find(e => e.id === eq.id);
      assert.ok(st.sincOnline && st.sincEmDia, 'o portal vê a loja em dia');
    } finally { await loja.parar(); await central.parar(); fs.rmSync(dc, { recursive: true, force: true }); fs.rmSync(dl, { recursive: true, force: true }); }
  });
});

describe('Base de dados (SQLite)', () => {
  test('os dados sobrevivem a um reinício', async () => {
    const dir = pastaTemp();
    let s = await arrancar(dir); await s.entrar();
    const e = await s.ok(L), f = e.filas[0];
    const x = await s.ok(L + '/senha', { fila: f.id, canal: 'remoto' });
    await s.ok(L + '/config', { mensagem: 'Teste de persistência' });
    await new Promise(r => setTimeout(r, 400));
    await s.parar();
    assert.ok(fs.existsSync(path.join(dir, 'vez.db')), 'cria vez.db');
    assert.ok(!fs.existsSync(path.join(dir, 'data.json')), 'não usa data.json');
    s = await arrancar(dir); await s.entrar();
    assert.equal((await s.ok('/api/senha/' + x.id)).codigo, x.codigo);
    assert.equal((await s.ok(L + '/config')).mensagem, 'Teste de persistência');
    await s.parar(); fs.rmSync(dir, { recursive: true, force: true });
  });
  test('importa um data.json antigo', async () => {
    const dir = pastaTemp();
    let s = await arrancar(dir, { VEZ_ARMAZEM: 'json' }); await s.entrar();
    await s.ok(L + '/config', { mensagem: 'Vinda do JSON' });
    await new Promise(r => setTimeout(r, 400)); await s.parar();
    assert.ok(fs.existsSync(path.join(dir, 'data.json')));
    s = await arrancar(dir); await s.entrar(); // agora com SQLite
    assert.equal((await s.ok(L + '/config')).mensagem, 'Vinda do JSON');
    assert.ok(fs.existsSync(path.join(dir, 'data.json.migrado')) && fs.existsSync(path.join(dir, 'vez.db')));
    await s.parar(); fs.rmSync(dir, { recursive: true, force: true });
  });
  test('muitas senhas: gravação incremental rápida', async () => {
    const dir = pastaTemp();
    const s = await arrancar(dir); await s.entrar();
    const f = (await s.ok(L)).filas[0], t0 = Date.now();
    for (let i = 0; i < 150; i++) await s.ok(L + '/senha', { fila: f.id, canal: 'remoto' });
    assert.ok(Date.now() - t0 < 15000, 'demorou demasiado');
    assert.equal((await s.ok(L)).totais.emEspera, 150);
    await s.parar(); fs.rmSync(dir, { recursive: true, force: true });
  });
});
