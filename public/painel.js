// Vez — utilidades do backoffice e do painel do fornecedor: tema claro/escuro e paleta de comandos (Ctrl+K)
(function () {
  // ---- Tema (guardado neste browser)
  const ler = () => { try { return localStorage.getItem('vez:tema'); } catch { return null; } };
  const aplicar = t => document.documentElement.classList.toggle('dark', t === 'escuro');
  aplicar(ler() || (matchMedia('(prefers-color-scheme: dark)').matches ? 'escuro' : 'claro'));
  window.vezTema = {
    alternar() {
      const novo = document.documentElement.classList.contains('dark') ? 'claro' : 'escuro';
      try { localStorage.setItem('vez:tema', novo); } catch {}
      aplicar(novo); document.querySelectorAll('.tema-bt').forEach(b => { b.textContent = novo === 'escuro' ? '☀️' : '🌙'; });
    },
    botao() {
      const b = document.createElement('button'); b.className = 'tema-bt'; b.type = 'button'; b.title = 'Tema claro / escuro';
      b.textContent = document.documentElement.classList.contains('dark') ? '☀️' : '🌙'; b.onclick = () => window.vezTema.alternar(); return b;
    },
  };

  // ---- Paleta de comandos: Ctrl+K (ou Cmd+K) para saltar para qualquer página, loja ou ação
  let fonte = () => [], itens = [], sel = 0;
  const raiz = document.createElement('div'); raiz.id = 'paleta';
  raiz.innerHTML = '<div class="caixa"><input placeholder="Ir para… (páginas, lojas, ações)" autocomplete="off" spellcheck="false"><ul></ul>'
    + '<div class="rp"><span>↑↓ navegar</span><span>Enter abrir</span><span>Esc fechar</span></div></div>';
  const input = raiz.querySelector('input'), ul = raiz.querySelector('ul');
  const sem = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const escH = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function pintar() {
    const q = sem(input.value.trim());
    itens = fonte().filter(i => !q || q.split(/\s+/).every(p => sem(`${i.nome} ${i.grupo || ''} ${i.palavras || ''}`).includes(p))).slice(0, 40);
    sel = Math.min(sel, Math.max(0, itens.length - 1));
    ul.innerHTML = itens.map((i, n) => `<li class="${n === sel ? 'on' : ''}" data-n="${n}"><span class="ic">${i.ic || '›'}</span>${escH(i.nome)}<span class="g">${escH(i.grupo || '')}</span></li>`).join('')
      || '<div class="vazio">Nada encontrado</div>';
    const on = ul.querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest' });
  }
  const abrir = () => { if (!document.body.contains(raiz)) document.body.appendChild(raiz); raiz.classList.add('on'); input.value = ''; sel = 0; pintar(); setTimeout(() => input.focus(), 10); };
  const fechar = () => raiz.classList.remove('on');
  const executar = i => { if (!i) return; fechar(); i.ir(); };
  input.addEventListener('input', () => { sel = 0; pintar(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { sel = Math.min(sel + 1, itens.length - 1); pintar(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sel = Math.max(sel - 1, 0); pintar(); e.preventDefault(); }
    else if (e.key === 'Enter') executar(itens[sel]);
    else if (e.key === 'Escape') fechar();
  });
  ul.addEventListener('click', e => { const li = e.target.closest('[data-n]'); if (li) executar(itens[+li.dataset.n]); });
  raiz.addEventListener('mousedown', e => { if (e.target === raiz) fechar(); });
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); raiz.classList.contains('on') ? fechar() : abrir(); }
  });
  window.vezPaleta = { fonte(f) { fonte = f; }, abrir };
})();
