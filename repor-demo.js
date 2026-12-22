// Repõe o Vez como acabado de instalar, com as 4 lojas de demonstração e 5 semanas de estatísticas.
// Uso (com o servidor PARADO):  node repor-demo.js [palavra-passe-do-admin]
// Os dados atuais não se perdem: ficam guardados em copias/antes-do-reset-<data>/
const fs = require('fs');
const path = require('path');
const net = require('net');
const { spawn, spawnSync } = require('child_process');

const DIR = process.env.VEZ_DADOS ? path.resolve(process.env.VEZ_DADOS) : __dirname;
const MEDIA = process.env.VEZ_DADOS ? path.join(DIR, 'media') : path.join(__dirname, 'public', 'media');
const PORTA = +process.env.PORT || 3000;
const PASS = process.argv[2] || 'demo1234';
const NODE_ARGS = ['--experimental-sqlite', '--disable-warning=ExperimentalWarning'];

const emUso = porta => new Promise(ok => {
  const s = net.connect(porta, '127.0.0.1'); s.once('connect', () => { s.destroy(); ok(true); }); s.once('error', () => ok(false));
});

(async () => {
  if (PASS.length < 8) { console.log('A palavra-passe tem de ter pelo menos 8 caracteres.'); process.exit(1); }
  if (await emUso(PORTA)) {
    console.log(`\n  ✋ O servidor Vez está a correr (porta ${PORTA}). Feche-o primeiro (Ctrl+C na janela do servidor) e volte a correr este comando.\n`);
    process.exit(1);
  }
  // 1) Guardar o que existe
  const d = new Date(), carimbo = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  const bak = path.join(DIR, 'copias', `antes-do-reset-${carimbo}`);
  const ficheiros = ['vez.db', 'vez.db-wal', 'vez.db-shm', 'data.json', 'data.json.tmp', 'data.json.migrado', 'PRIMEIRO-ACESSO.txt'].filter(f => fs.existsSync(path.join(DIR, f)));
  const carregados = fs.existsSync(MEDIA) ? fs.readdirSync(MEDIA).filter(f => !/^demo-[a-z]/.test(f)) : []; // imagens/vídeos carregados (os de exemplo ficam)
  if (ficheiros.length || carregados.length) {
    fs.mkdirSync(path.join(bak, 'media'), { recursive: true });
    ficheiros.forEach(f => fs.renameSync(path.join(DIR, f), path.join(bak, f)));
    carregados.forEach(f => fs.renameSync(path.join(MEDIA, f), path.join(bak, 'media', f)));
    console.log(`  ✓ Dados anteriores guardados em ${path.relative(process.cwd(), bak) || bak}`);
  }
  // 2) Criar a base de dados nova (arranca o servidor uns segundos numa porta temporária)
  const tmp = 39000 + Math.floor(Math.random() * 500);
  const srv = spawn(process.execPath, [...NODE_ARGS, path.join(__dirname, 'server.js')], {
    env: { ...process.env, PORT: String(tmp), VEZ_ADMIN_PASSWORD: PASS }, stdio: 'ignore' });
  for (let i = 0; i < 100 && !(await emUso(tmp)); i++) await new Promise(r => setTimeout(r, 100));
  await new Promise(r => setTimeout(r, 800));
  srv.kill('SIGTERM'); await new Promise(r => srv.once('exit', r));
  // 3) Estatísticas de demonstração (5 semanas)
  const r = spawnSync(process.execPath, [...NODE_ARGS, path.join(__dirname, 'demo-dados.js')], { env: process.env, encoding: 'utf8' });
  process.stdout.write('  ✓ ' + (r.stdout || '').trim() + '\n');
  // Também tira as senhas de demonstração de hoje, para começar o dia limpo
  console.log(`
  ✅ Vez reposto para demonstração.

     Arranque o servidor:  npm start   (ou duplo clique em iniciar.bat)
     Backoffice:           http://localhost:${PORTA}/login
     Utilizador:           admin
     Palavra-passe:        ${PASS}

     Kiosk:   abra http://localhost:${PORTA}/kiosk numa janela anónima → código → Painel do fornecedor → Ativar como Kiosk
     TV:      abra http://localhost:${PORTA}/player noutra janela anónima → código → ativar como TV
     Tablet:  http://localhost:${PORTA}/balcao

  Nota: nos browsers onde já tinha aberto kiosks/TVs, apague os dados do site (ou use janelas anónimas) para aparecer um código novo.
`);
})();
