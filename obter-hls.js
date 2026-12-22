// Descarrega o leitor de emissões em direto (hls.js, licença Apache 2.0) para public/lib/hls.min.js.
// Só é preciso nos PCs/browsers que não reproduzem HLS sozinhos (as TVs Android, Samsung e LG não precisam).
//   node obter-hls.js
const fs = require('fs'), path = require('path');
const URL_HLS = 'https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js';
const destino = path.join(__dirname, 'public', 'lib', 'hls.min.js');
(async () => {
  try {
    const r = await fetch(URL_HLS); if (!r.ok) throw new Error('HTTP ' + r.status);
    const t = await r.text(); if (t.length < 100000) throw new Error('ficheiro inesperado');
    fs.mkdirSync(path.dirname(destino), { recursive: true }); fs.writeFileSync(destino, t);
    console.log('OK: leitor HLS guardado em public/lib/hls.min.js');
  } catch (e) { console.error('Não foi possível descarregar o hls.js:', e.message); process.exitCode = 1; }
})();
