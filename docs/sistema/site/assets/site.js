(() => {
  const raiz = document.documentElement, corpo = document.body;
  // tema
  document.querySelector('.botao-tema')?.addEventListener('click', () => {
    const t = raiz.dataset.tema === 'escuro' ? 'claro' : 'escuro';
    raiz.dataset.tema = t;
    try { localStorage.setItem('gestpro-doc-tema', t); } catch (_) {}
  });
  // menu em ecrãs estreitos
  const bm = document.querySelector('.botao-menu');
  bm?.addEventListener('click', () => {
    const aberto = corpo.classList.toggle('menu-aberto');
    bm.setAttribute('aria-expanded', String(aberto));
  });
  document.querySelectorAll('.lateral a').forEach(a => a.addEventListener('click', () => corpo.classList.remove('menu-aberto')));
  // copiar blocos de código
  document.querySelectorAll('.documento pre:not(.mermaid)').forEach(pre => {
    const b = document.createElement('button');
    b.className = 'copiar'; b.type = 'button'; b.textContent = 'Copiar';
    b.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(pre.querySelector('code')?.innerText ?? pre.innerText); b.textContent = 'Copiado'; }
      catch (_) { b.textContent = 'Sem acesso'; }
      setTimeout(() => (b.textContent = 'Copiar'), 1500);
    });
    pre.appendChild(b);
  });
  // secção visível
  const ligs = [...document.querySelectorAll('.nesta-pagina a, .lateral li ul a')];
  const alvos = [...new Set(ligs.map(a => a.getAttribute('href')))].map(h => document.getElementById(decodeURIComponent(h.slice(1)))).filter(Boolean);
  if (alvos.length && 'IntersectionObserver' in window) {
    const marcar = id => ligs.forEach(a => a.classList.toggle('visivel', decodeURIComponent(a.getAttribute('href').slice(1)) === id));
    const obs = new IntersectionObserver(es => {
      const v = es.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (v) marcar(v.target.id);
    }, { rootMargin: '-70px 0px -70% 0px' });
    alvos.forEach(a => obs.observe(a));
  }
  // pesquisa
  const entrada = document.getElementById('pesquisa'), lista = document.getElementById('resultados');
  const IDX = window.PESQUISA || [];
  const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let sel = -1;
  function excerto(texto, termos) {
    const n = norm(texto); let i = -1;
    for (const t of termos) { i = n.indexOf(t); if (i >= 0) break; }
    const ini = Math.max(0, i - 60), fim = Math.min(texto.length, (i < 0 ? 0 : i) + 140);
    let s = esc((ini > 0 ? '…' : '') + texto.slice(ini, fim) + (fim < texto.length ? '…' : ''));
    for (const t of termos) {
      const re = new RegExp('(' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi');
      s = s.replace(re, '<mark>$1</mark>');
    }
    return s;
  }
  function pesquisar() {
    const q = norm(entrada.value.trim());
    sel = -1;
    if (q.length < 2) { lista.hidden = true; lista.innerHTML = ''; return; }
    const termos = q.split(/\s+/).filter(Boolean);
    const res = [];
    for (const e of IDX) {
      if (!termos.every(t => e.n.includes(t))) continue;
      const nt = norm(e.t);
      const pont = termos.reduce((s, t) => s + (nt.includes(t) ? 10 : 0) + (e.n.split(t).length - 1), 0);
      res.push([pont, e]);
    }
    res.sort((a, b) => b[0] - a[0]);
    lista.innerHTML = res.length
      ? res.slice(0, 12).map(([, e]) => `<li><a href="${e.p}"><div class="cap">${esc(e.c)}</div><div class="tit">${esc(e.t)}</div><div class="exc">${excerto(e.x, termos)}</div></a></li>`).join('')
      : '<li class="vazio">Sem resultados.</li>';
    lista.hidden = false;
  }
  function mover(d) {
    const as = [...lista.querySelectorAll('a')]; if (!as.length) return;
    sel = (sel + d + as.length) % as.length;
    as.forEach((a, i) => a.setAttribute('aria-selected', String(i === sel)));
    as[sel].scrollIntoView({ block: 'nearest' });
  }
  entrada?.addEventListener('input', pesquisar);
  entrada?.addEventListener('keydown', ev => {
    if (ev.key === 'ArrowDown') { ev.preventDefault(); mover(1); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); mover(-1); }
    else if (ev.key === 'Enter') { const a = lista.querySelectorAll('a')[sel < 0 ? 0 : sel]; if (a) location.href = a.href; }
    else if (ev.key === 'Escape') { entrada.value = ''; pesquisar(); entrada.blur(); }
  });
  document.addEventListener('keydown', ev => {
    if (ev.key === '/' && document.activeElement !== entrada && !/input|textarea/i.test(document.activeElement?.tagName || '')) { ev.preventDefault(); entrada.focus(); }
  });
  document.addEventListener('click', ev => { if (!ev.target.closest('.pesquisa')) lista.hidden = true; });
  entrada?.addEventListener('focus', () => { if (entrada.value.trim().length >= 2) pesquisar(); });
})();
