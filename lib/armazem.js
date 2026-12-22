'use strict';
// Armazenamento do Vez.
//  - SQLite (node:sqlite, incluído no Node 22.13+; no 22.5–22.12 com --experimental-sqlite): ficheiro vez.db em modo WAL,
//    escrita transacional e incremental (só grava o que mudou). Não corrompe se o PC desligar a meio.
//  - JSON (data.json): usado se o Node não tiver SQLite ou com VEZ_ARMAZEM=json.
// Na primeira arranque com SQLite, um data.json existente é importado e guardado como data.json.migrado.
const fs = require('fs');
const path = require('path');

function abrirSqlite(dir) {
  // Esconde o aviso "SQLite is an experimental feature" (é estável para o uso que fazemos)
  const aviso = process.emitWarning;
  process.emitWarning = function (w, ...r) { if (String(w && w.message || w).includes('SQLite')) return; return aviso.call(process, w, ...r); };
  let DatabaseSync;
  try { ({ DatabaseSync } = require('node:sqlite')); } catch { return null; }
  const ficheiro = path.join(dir, 'vez.db');
  const sql = new DatabaseSync(ficheiro);
  sql.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS meta (chave TEXT PRIMARY KEY, valor TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS senhas (id TEXT PRIMARY KEY, loja TEXT, dia TEXT, dados TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS senhas_loja_dia ON senhas (loja, dia);`);
  const q = {
    metaTodas: sql.prepare('SELECT chave, valor FROM meta'),
    metaPor: sql.prepare('INSERT INTO meta (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor'),
    metaApaga: sql.prepare('DELETE FROM meta WHERE chave = ?'),
    senhasTodas: sql.prepare('SELECT id, dados FROM senhas ORDER BY rowid'),
    senhaPor: sql.prepare('INSERT INTO senhas (id, loja, dia, dados) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET loja = excluded.loja, dia = excluded.dia, dados = excluded.dados'),
    senhaApaga: sql.prepare('DELETE FROM senhas WHERE id = ?'),
    conta: sql.prepare('SELECT (SELECT COUNT(*) FROM meta) m, (SELECT COUNT(*) FROM senhas) s'),
  };
  const cache = new Map(); // chave -> JSON gravado (para só escrever o que mudou)
  return {
    tipo: 'sqlite', ficheiro,
    vazio() { const c = q.conta.get(); return !c.m && !c.s; },
    carregar() {
      if (this.vazio()) return null;
      const db = {};
      for (const r of q.metaTodas.all()) { db[r.chave] = JSON.parse(r.valor); cache.set('m:' + r.chave, r.valor); }
      db.senhas = q.senhasTodas.all().map(r => { cache.set('s:' + r.id, r.dados); return JSON.parse(r.dados); });
      return db;
    },
    // completo=false: só verifica as senhas de ontem e hoje (rápido); completo=true: verifica tudo e apaga o que já não existe
    guardar(db, completo, desdeDia) {
      let n = 0;
      sql.exec('BEGIN');
      try {
        const chaves = new Set();
        for (const k of Object.keys(db)) {
          if (k === 'senhas' || db[k] === undefined) continue;
          chaves.add(k);
          const v = JSON.stringify(db[k]);
          if (cache.get('m:' + k) !== v) { q.metaPor.run(k, v); cache.set('m:' + k, v); n++; }
        }
        for (const k of [...cache.keys()]) if (k.startsWith('m:') && !chaves.has(k.slice(2))) { q.metaApaga.run(k.slice(2)); cache.delete(k); n++; }
        const vistos = completo ? new Set() : null;
        for (const s of db.senhas) {
          if (completo) vistos.add('s:' + s.id); else if (desdeDia && s.dia < desdeDia) continue;
          const v = JSON.stringify(s);
          if (cache.get('s:' + s.id) !== v) { q.senhaPor.run(s.id, s.loja ?? null, s.dia ?? null, v); cache.set('s:' + s.id, v); n++; }
        }
        if (completo) for (const k of [...cache.keys()]) if (k.startsWith('s:') && !vistos.has(k)) { q.senhaApaga.run(k.slice(2)); cache.delete(k); n++; }
        sql.exec('COMMIT');
      } catch (e) { sql.exec('ROLLBACK'); throw e; }
      return n;
    },
    fechar() { try { sql.exec('PRAGMA wal_checkpoint(TRUNCATE)'); sql.close(); } catch {} },
  };
}

function abrirJson(dir) {
  const ficheiro = path.join(dir, 'data.json');
  return {
    tipo: 'json', ficheiro,
    carregar() { try { return JSON.parse(fs.readFileSync(ficheiro, 'utf8')); } catch { return null; } },
    guardar(db) {
      const tmp = ficheiro + '.tmp';
      const fd = fs.openSync(tmp, 'w'); fs.writeSync(fd, JSON.stringify(db)); fs.fsyncSync(fd); fs.closeSync(fd);
      fs.renameSync(tmp, ficheiro); return 1;
    },
    fechar() {},
  };
}

function abrir(dir) {
  const jsonFile = path.join(dir, 'data.json');
  const a = process.env.VEZ_ARMAZEM === 'json' ? null : abrirSqlite(dir);
  if (!a) return { armazem: abrirJson(dir), migrado: false };
  let migrado = false;
  if (a.vazio() && fs.existsSync(jsonFile)) {
    try {
      const antigo = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
      a.guardar({ ...antigo, senhas: antigo.senhas || [] }, true);
      fs.renameSync(jsonFile, jsonFile + '.migrado');
      migrado = true;
    } catch (e) { console.error('[armazem] não consegui importar data.json:', e.message); }
  }
  return { armazem: a, migrado };
}

module.exports = { abrir };
