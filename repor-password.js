// Repor a palavra-passe de um utilizador do Vez (pare o servidor antes).
// Uso:  node repor-password.js admin NovaPalavraPasse
//       (app Windows: node repor-password.js admin NovaPalavraPasse "%LOCALAPPDATA%\Vez\dados")
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const [utilizador = 'admin', nova, pasta] = process.argv.slice(2);
if (!nova || nova.length < 8) { console.log('Uso: node repor-password.js <utilizador> <nova palavra-passe (mín. 8)> [pasta dos dados]'); process.exit(1); }
const dir = pasta || process.env.VEZ_DADOS || __dirname;
const { armazem } = require('./lib/armazem').abrir(dir);
const db = armazem.carregar();
if (!db) { console.log('Não encontrei dados em ' + dir + ' — arranque o servidor uma vez primeiro.'); process.exit(1); }
const u = (db.utilizadores || []).find(x => x.utilizador === utilizador.toLowerCase());
if (!u) { console.log('Utilizador "' + utilizador + '" não existe. Existentes: ' + (db.utilizadores || []).map(x => x.utilizador).join(', ')); process.exit(1); }
const sal = crypto.randomBytes(16).toString('hex');
u.hash = sal + ':' + crypto.scryptSync(nova, sal, 32).toString('hex');
db.sessoes = (db.sessoes || []).filter(s => s.u !== u.id);
armazem.guardar(db, true); armazem.fechar();
console.log('✓ Palavra-passe de "' + u.utilizador + '" alterada. Pode arrancar o servidor e entrar em /login.');
