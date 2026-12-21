#!/usr/bin/env python3
"""Gera o site HTML do manual técnico a partir dos capítulos Markdown de docs/sistema/.

  docs/sistema/NN-*.md + README.md  →  docs/sistema/site/  (index.html, NN-*.html, img/, assets/)

Os Markdown são a fonte de verdade; o site regenera-se, nunca se edita à mão.

Uso (na raiz do repositório):
    pip install markdown-it-py          # uma vez (a mesma dependência do build_pdf.py)
    python3 docs/sistema/tools/build_site.py [--out pasta]

O que faz:
  * uma página por capítulo, com índice lateral, «Nesta página», anterior/seguinte e pesquisa;
  * âncoras ao estilo do GitHub (as mesmas que os .md já usam), por isso as ligações entre
    capítulos e para secções continuam a funcionar;
  * ligações para ficheiros fora do manual (ADRs, runbooks, CLAUDE.md) apontam para o .md no
    repositório, relativas à pasta do site;
  * copia os diagramas referidos (../diagramas/*.png|svg) para site/img/;
  * o bloco ```mermaid é desenhado no browser (Mermaid via jsDelivr); sem rede, mostra a fonte;
  * a pesquisa corre no browser sobre um índice gerado (assets/pesquisa.js), também em file://.
"""
from __future__ import annotations

import argparse
import datetime as dt
import html
import json
import os
import re
import shutil
import subprocess
import sys
import unicodedata
from pathlib import Path
from urllib.parse import unquote

try:
    from markdown_it import MarkdownIt
except ImportError:  # pragma: no cover
    sys.exit("Falta o markdown-it-py: pip install markdown-it-py")

SISTEMA = Path(__file__).resolve().parent.parent
# Favicon: o símbolo da marca, o mesmo do ERP (packages/brand).
ICONE = SISTEMA.parent.parent / "packages" / "brand" / "logo" / "gespro-mark.svg"
REPO = SISTEMA.parent.parent
CHAPTER_RE = re.compile(r"^(\d{2})-[\w-]+\.md$")
TITULO_SITE = "GestPro — Manual técnico"
MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto",
         "Setembro", "Outubro", "Novembro", "Dezembro"]

_MD = MarkdownIt("commonmark", {"html": True}).enable(["table", "strikethrough"])


def gh_slug(value: str) -> str:
    """Slug igual ao do GitHub: minúsculas, sem pontuação (mantém acentos), espaços → '-'."""
    value = re.sub(r"<[^>]+>", "", value)
    value = html.unescape(value).strip().lower()
    value = re.sub(r"[^\w\- ]", "", value)
    return value.replace(" ", "-")


def texto_simples(fragmento_html: str) -> str:
    t = re.sub(r"<[^>]+>", " ", fragmento_html)
    return re.sub(r"\s+", " ", html.unescape(t)).strip()


def sem_acentos(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", s.lower()) if unicodedata.category(c) != "Mn")


class Pagina:
    def __init__(self, fonte: Path, destino: str, numero: str | None):
        self.fonte = fonte
        self.destino = destino
        self.numero = numero
        self.markdown = fonte.read_text(encoding="utf-8")
        m = re.search(r"^#\s+(.+)$", self.markdown, re.M)
        self.titulo = m.group(1).strip() if m else fonte.stem
        self.titulo_curto = re.sub(r"^\d+\.\s*", "", self.titulo)
        self.corpo = ""
        self.titulos: list[tuple[int, str, str]] = []  # (nível, id, texto)
        self.tem_mermaid = False


def paginas() -> list[Pagina]:
    caps = sorted((m.group(1), p) for p in SISTEMA.iterdir() if (m := CHAPTER_RE.match(p.name)))
    if not caps:
        sys.exit(f"Nenhum capítulo NN-*.md em {SISTEMA}")
    out = [Pagina(SISTEMA / "README.md", "index.html", None)]
    out += [Pagina(p, p.stem + ".html", n) for n, p in caps]
    return out


def renderizar(pag: Pagina, mapa_md: dict[str, str], site: Path, imagens: dict[Path, str]) -> None:
    corpo = _MD.render(pag.markdown)
    vistos: dict[str, int] = {}

    def com_id(m: re.Match) -> str:
        nivel, interior = m.group(1), m.group(2)
        slug = gh_slug(interior)
        n = vistos.get(slug, 0)
        vistos[slug] = n + 1
        hid = slug if n == 0 else f"{slug}-{n}"
        if nivel in ("h2", "h3"):
            pag.titulos.append((int(nivel[1]), hid, texto_simples(interior)))
        ancora = "" if nivel == "h1" else f'<a class="ancora" href="#{hid}" aria-label="Ligação para esta secção">#</a>'
        return f'<{nivel} id="{hid}">{interior}{ancora}</{nivel}>'

    corpo = re.sub(r"<(h[1-6])>(.*?)</\1>", com_id, corpo, flags=re.S)

    def ligacao(m: re.Match) -> str:
        antes, href, depois = m.group(1), html.unescape(m.group(2)), m.group(3)
        if href.startswith(("http://", "https://", "mailto:")):
            return f'<a{antes}href="{html.escape(href)}" target="_blank" rel="noopener" class="externa"{depois}>'
        if href.startswith("#"):
            return m.group(0)
        alvo, _, frag = unquote(href).partition("#")
        frag = f"#{frag}" if frag else ""
        if "/" not in alvo and alvo in mapa_md:
            return f'<a{antes}href="{mapa_md[alvo]}{frag}"{depois}>'
        caminho = (pag.fonte.parent / alvo).resolve()
        rel = os.path.relpath(caminho, site).replace(os.sep, "/")
        if caminho.is_dir():
            rel += "/"
        return f'<a{antes}href="{html.escape(rel)}{frag}" class="fonte" title="Ficheiro no repositório"{depois}>'

    corpo = re.sub(r'<a([^>]*?)href="([^"]+)"([^>]*)>', ligacao, corpo)

    def imagem(m: re.Match) -> str:
        src, alt = html.unescape(m.group(1)), html.unescape(m.group(2))
        if src.startswith(("http://", "https://", "data:")):
            return m.group(0)
        caminho = (pag.fonte.parent / unquote(src)).resolve()
        if not caminho.exists():
            print(f"AVISO: imagem em falta: {src} ({pag.fonte.name})")
            return f'<p class="em-falta">[diagrama em falta: {html.escape(src)}]</p>'
        nome = imagens.setdefault(caminho, caminho.name)
        return (f'<figure><a href="img/{nome}" target="_blank" rel="noopener">'
                f'<img src="img/{nome}" alt="{html.escape(alt)}" loading="lazy"></a>'
                f'<figcaption>{html.escape(alt)}</figcaption></figure>')

    corpo = re.sub(r'<p><img src="([^"]+)" alt="([^"]*)"\s*/?></p>', imagem, corpo)

    if 'class="language-mermaid"' in corpo:
        pag.tem_mermaid = True
        corpo = re.sub(r'<pre><code class="language-mermaid">(.*?)</code></pre>',
                       lambda m: f'<pre class="mermaid">{m.group(1)}</pre>', corpo, flags=re.S)

    corpo = re.sub(r"<table>", '<div class="tabela"><table>', corpo)
    corpo = re.sub(r"</table>", "</table></div>", corpo)

    def caixa(m: re.Match) -> str:
        interior = m.group(1)
        classe = "estado" if re.match(r"\s*<p><strong>\s*Estado", interior) else "nota"
        return f'<blockquote class="{classe}">{interior}</blockquote>'

    corpo = re.sub(r"<blockquote>(.*?)</blockquote>", caixa, corpo, flags=re.S)
    pag.corpo = corpo


def indice_pesquisa(pags: list[Pagina]) -> list[dict]:
    entradas = []
    for p in pags:
        partes = re.split(r'(<h[23] id="[^"]+">.*?</h[23]>)', p.corpo, flags=re.S)
        titulo, ancora = p.titulo_curto, ""
        for parte in partes:
            m = re.match(r'<h[23] id="([^"]+)">(.*?)</h[23]>', parte, flags=re.S)
            if m:
                ancora, titulo = m.group(1), texto_simples(re.sub(r'<a class="ancora".*?</a>', "", m.group(2)))
                continue
            texto = texto_simples(parte)
            if not texto and not ancora:
                continue
            entradas.append({
                "p": p.destino + (f"#{ancora}" if ancora else ""),
                "c": p.titulo_curto if p.numero is None else f"{int(p.numero)}. {p.titulo_curto}",
                "t": titulo,
                "x": texto[:4000],
                "n": sem_acentos(f"{titulo} {texto}")[:4000],
            })
    return entradas


def git_commit() -> str:
    try:
        return subprocess.run(["git", "-C", str(REPO), "rev-parse", "--short", "HEAD"],
                              capture_output=True, text=True, check=True).stdout.strip()
    except Exception:
        return ""


def pagina_html(p: Pagina, pags: list[Pagina], gerado: str) -> str:
    e = html.escape
    nav = []
    for q in pags:
        rotulo = "Início" if q.numero is None else f"{int(q.numero)}. {q.titulo_curto}"
        actual = q is p
        item = f'<li{" class=actual" if actual else ""}><a href="{q.destino}"{" aria-current=page" if actual else ""}>{e(rotulo)}</a>'
        if actual and q.numero is not None:
            subs = [t for t in q.titulos if t[0] == 2]
            if subs:
                item += "<ul>" + "".join(f'<li><a href="#{i}">{e(t)}</a></li>' for _, i, t in subs) + "</ul>"
        nav.append(item + "</li>")

    toc = "".join(f'<li class="n{n}"><a href="#{i}">{e(t)}</a></li>' for n, i, t in p.titulos)
    idx = pags.index(p)
    ant = pags[idx - 1] if idx > 0 else None
    seg = pags[idx + 1] if idx + 1 < len(pags) else None

    def rot(q: Pagina) -> str:
        return "Início" if q.numero is None else f"{int(q.numero)}. {q.titulo_curto}"

    paginacao = '<nav class="paginacao" aria-label="Capítulos">'
    paginacao += f'<a class="ant" href="{ant.destino}"><span>Anterior</span>{e(rot(ant))}</a>' if ant else "<span></span>"
    paginacao += f'<a class="seg" href="{seg.destino}"><span>Seguinte</span>{e(rot(seg))}</a>' if seg else "<span></span>"
    paginacao += "</nav>"

    fonte_rel = os.path.relpath(p.fonte, SISTEMA / "site").replace(os.sep, "/")
    mermaid = ""
    if p.tem_mermaid:
        mermaid = ('<script type="module">import m from "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs";'
                   'const escuro=document.documentElement.dataset.tema==="escuro";'
                   'm.initialize({startOnLoad:false,theme:escuro?"dark":"neutral",securityLevel:"strict"});'
                   'm.run({querySelector:"pre.mermaid"}).catch(()=>{});</script>')
    titulo_pag = TITULO_SITE if p.numero is None else f"{p.titulo_curto} — {TITULO_SITE}"
    return f"""<!DOCTYPE html>
<html lang="pt-PT">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(titulo_pag)}</title>
<script>try{{const t=localStorage.getItem("gestpro-doc-tema");document.documentElement.dataset.tema=t||(matchMedia("(prefers-color-scheme: dark)").matches?"escuro":"claro")}}catch(_){{document.documentElement.dataset.tema="claro"}}</script>
<link rel="icon" href="assets/icone.svg" type="image/svg+xml">
<link rel="stylesheet" href="assets/estilo.css">
</head>
<body>
<a class="saltar" href="#conteudo">Saltar para o conteúdo</a>
<header class="topo">
  <button class="botao-menu" type="button" aria-label="Abrir o índice" aria-expanded="false" aria-controls="lateral">☰</button>
  <a class="marca" href="index.html"><span class="logo" aria-hidden="true">G</span><span>GestPro <em>Manual técnico</em></span></a>
  <div class="pesquisa" role="search">
    <input id="pesquisa" type="search" placeholder="Pesquisar ( / )" autocomplete="off" aria-label="Pesquisar no manual" aria-controls="resultados">
    <ol id="resultados" class="resultados" hidden></ol>
  </div>
  <button class="botao-tema" type="button" aria-label="Alternar tema claro/escuro"><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg></button>
</header>
<div class="grelha">
  <aside id="lateral" class="lateral"><nav aria-label="Capítulos"><ul>{"".join(nav)}</ul></nav></aside>
  <main id="conteudo">
    <article class="documento">{p.corpo}</article>
    {paginacao}
    <footer class="rodape">Fonte: <a class="fonte" href="{e(fonte_rel)}">docs/sistema/{e(p.fonte.name)}</a> · {e(gerado)} · Gerado por <code>docs/sistema/tools/build_site.py</code> — não editar à mão.</footer>
  </main>
  <aside class="nesta-pagina" aria-label="Nesta página">{"<p>Nesta página</p><ul>" + toc + "</ul>" if toc else ""}</aside>
</div>
<script src="assets/pesquisa.js"></script>
<script src="assets/site.js"></script>
{mermaid}
</body>
</html>
"""


CSS = r"""
:root{--fundo:#f6f8fc;--superficie:#ffffff;--tinta:#0f1b33;--suave:#52607a;--linha:#dde3ee;--accao:#1d5fe0;
--accao-suave:#e8f0ff;--codigo:#eef2f8;--estado:#fff7e6;--estado-borda:#e8a33d;--nota-borda:#1d5fe0;--marca:#123a8c;
--largura:760px;--sombra:0 8px 24px rgba(15,27,51,.12)}
[data-tema=escuro]{--fundo:#0c1220;--superficie:#121a2c;--tinta:#e6ecf7;--suave:#9aa8c2;--linha:#24304a;--accao:#7aa7ff;
--accao-suave:#1a2a4a;--codigo:#18223a;--estado:#2a2113;--estado-borda:#c98a2e;--nota-borda:#7aa7ff;--marca:#0e2a66;
--sombra:0 8px 24px rgba(0,0,0,.5)}
*{box-sizing:border-box}
html{scroll-padding-top:72px}
body{margin:0;background:var(--fundo);color:var(--tinta);font:16px/1.65 Inter,"Segoe UI",system-ui,-apple-system,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--accao);text-underline-offset:3px}
code,pre{font-family:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.86em}
.saltar{position:absolute;left:-999px}.saltar:focus{left:8px;top:8px;z-index:50;background:var(--superficie);padding:8px 12px}
.topo{position:sticky;top:0;z-index:20;display:flex;align-items:center;gap:16px;height:60px;padding:0 20px;background:var(--marca);color:#fff}
.marca{display:flex;align-items:center;gap:10px;color:#fff;text-decoration:none;font-weight:600;white-space:nowrap}
.marca em{font-style:normal;font-weight:400;opacity:.8;margin-left:4px}
.logo{display:grid;place-items:center;width:30px;height:30px;border-radius:8px;background:#fff;color:var(--marca);font-weight:800}
.pesquisa{position:relative;flex:1;max-width:520px;margin-left:auto}
.pesquisa input{width:100%;height:38px;border-radius:8px;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.12);color:#fff;padding:0 12px;font:inherit;font-size:14px}
.pesquisa input::placeholder{color:rgba(255,255,255,.7)}
.pesquisa input:focus{outline:2px solid #fff;background:rgba(255,255,255,.18)}
.resultados{position:absolute;top:44px;left:0;right:0;max-height:70vh;overflow:auto;margin:0;padding:6px;list-style:none;background:var(--superficie);color:var(--tinta);border:1px solid var(--linha);border-radius:10px;box-shadow:var(--sombra)}
.resultados li a{display:block;padding:8px 10px;border-radius:6px;color:inherit;text-decoration:none}
.resultados li a[aria-selected=true],.resultados li a:hover{background:var(--accao-suave)}
.resultados .cap{font-size:12px;color:var(--suave)}.resultados .tit{font-weight:600}.resultados .exc{font-size:13px;color:var(--suave)}
.resultados mark{background:none;color:var(--accao);font-weight:700}
.resultados .vazio{padding:10px;color:var(--suave)}
.botao-menu,.botao-tema{display:inline-grid;place-items:center;background:none;border:1px solid rgba(255,255,255,.3);color:#fff;border-radius:8px;height:38px;min-width:38px;font-size:18px;cursor:pointer}
.botao-menu{display:none!important}
.grelha{display:grid;grid-template-columns:270px minmax(0,1fr) 230px;max-width:1440px;margin:0 auto}
.lateral{position:sticky;top:60px;height:calc(100vh - 60px);overflow:auto;padding:24px 12px 40px 20px;border-right:1px solid var(--linha)}
.lateral ul{list-style:none;margin:0;padding:0}
.lateral>nav>ul>li>a{display:block;padding:6px 10px;border-radius:6px;color:var(--tinta);text-decoration:none;font-size:15px}
.lateral>nav>ul>li>a:hover{background:var(--accao-suave)}
.lateral li.actual>a{background:var(--accao-suave);color:var(--accao);font-weight:600}
.lateral li ul{margin:4px 0 8px 12px;border-left:1px solid var(--linha)}
.lateral li ul a{display:block;padding:3px 10px;font-size:13.5px;color:var(--suave);text-decoration:none}
.lateral li ul a:hover,.lateral li ul a.visivel{color:var(--accao)}
main{min-width:0;padding:32px 48px 64px}
.documento{max-width:var(--largura);margin:0 auto}
.documento h1{font-size:2.1rem;line-height:1.2;margin:0 0 20px;letter-spacing:-.01em}
.documento h2{font-size:1.45rem;margin:2.4em 0 .6em;padding-top:.4em;border-top:1px solid var(--linha)}
.documento h3{font-size:1.15rem;margin:1.8em 0 .5em}
.documento h4{font-size:1rem;margin:1.5em 0 .4em}
.ancora{margin-left:8px;color:var(--suave);text-decoration:none;opacity:0;font-weight:400}
h2:hover .ancora,h3:hover .ancora,h4:hover .ancora,.ancora:focus{opacity:1}
.documento :not(pre)>code{background:var(--codigo);padding:.12em .36em;border-radius:5px;word-break:break-word}
td code{word-break:normal;white-space:nowrap}
.documento pre{position:relative;background:var(--codigo);border:1px solid var(--linha);border-radius:10px;padding:14px 16px;overflow:auto;line-height:1.5}
.documento pre.mermaid{background:var(--superficie);text-align:center}
.copiar{position:absolute;top:8px;right:8px;font:12px/1 inherit;padding:5px 8px;border-radius:6px;border:1px solid var(--linha);background:var(--superficie);color:var(--suave);cursor:pointer;opacity:0;transition:opacity .15s}
pre:hover .copiar,.copiar:focus{opacity:1}
.tabela{overflow-x:auto;margin:1.2em 0;border:1px solid var(--linha);border-radius:10px;background:var(--superficie)}
table{border-collapse:collapse;width:100%;font-size:14.5px;line-height:1.5}
th,td{padding:9px 12px;border-bottom:1px solid var(--linha);text-align:left;vertical-align:top}
th{background:var(--codigo);font-weight:600;white-space:nowrap}
tr:last-child td{border-bottom:none}
blockquote{margin:1.4em 0;padding:12px 16px;border-left:4px solid var(--nota-borda);background:var(--accao-suave);border-radius:0 10px 10px 0}
blockquote.estado{border-color:var(--estado-borda);background:var(--estado);font-size:14.5px}
blockquote p{margin:.3em 0}
figure{margin:1.6em 0;text-align:center}
figure img{max-width:100%;height:auto;border:1px solid var(--linha);border-radius:10px;background:#fff;padding:8px}
figcaption{font-size:13.5px;color:var(--suave);margin-top:6px}
a.fonte::after{content:" ↗";font-size:.8em;color:var(--suave)}
a.externa::after{content:" ↗";font-size:.8em}
.em-falta{color:var(--estado-borda);font-style:italic}
.paginacao{display:grid;grid-template-columns:1fr 1fr;gap:16px;max-width:var(--largura);margin:56px auto 0}
.paginacao a{display:block;padding:14px 16px;border:1px solid var(--linha);border-radius:10px;background:var(--superficie);text-decoration:none;color:var(--tinta);font-weight:600}
.paginacao a:hover{border-color:var(--accao)}
.paginacao span{display:block;font-size:12.5px;font-weight:400;color:var(--suave)}
.paginacao .seg{text-align:right}
.rodape{max-width:var(--largura);margin:32px auto 0;padding-top:16px;border-top:1px solid var(--linha);font-size:13px;color:var(--suave)}
.nesta-pagina{position:sticky;top:60px;height:calc(100vh - 60px);overflow:auto;padding:32px 16px 40px 8px;font-size:13.5px}
.nesta-pagina p{margin:0 0 8px;font-weight:600;color:var(--suave);text-transform:uppercase;font-size:12px;letter-spacing:.06em}
.nesta-pagina ul{list-style:none;margin:0;padding:0;border-left:1px solid var(--linha)}
.nesta-pagina a{display:block;padding:3px 10px;color:var(--suave);text-decoration:none;border-left:2px solid transparent;margin-left:-1px}
.nesta-pagina .n3 a{padding-left:22px;font-size:12.5px}
.nesta-pagina a:hover{color:var(--tinta)}
.nesta-pagina a.visivel{color:var(--accao);border-left-color:var(--accao)}
@media (max-width:1200px){.grelha{grid-template-columns:250px minmax(0,1fr)}.nesta-pagina{display:none}}
@media (max-width:860px){
 .grelha{display:block}.botao-menu{display:inline-grid!important}.marca em{display:none}
 .lateral{position:fixed;top:60px;left:0;bottom:0;width:min(86vw,320px);z-index:15;background:var(--superficie);transform:translateX(-102%);transition:transform .2s;box-shadow:var(--sombra)}
 body.menu-aberto .lateral{transform:none}
 main{padding:24px 18px 48px}.documento h1{font-size:1.7rem}
}
@media print{.topo,.lateral,.nesta-pagina,.paginacao{display:none}.grelha{display:block}main{padding:0}}
"""

JS = r"""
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
"""


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default=str(SISTEMA / "site"), help="pasta de saída (omissão: docs/sistema/site)")
    args = ap.parse_args()
    site = Path(args.out).resolve()

    pags = paginas()
    mapa_md = {p.fonte.name: p.destino for p in pags}
    imagens: dict[Path, str] = {}
    for p in pags:
        renderizar(p, mapa_md, site, imagens)

    hoje = dt.date.today()
    commit = git_commit()
    gerado = f"gerado em {hoje.day} de {MESES[hoje.month - 1]} de {hoje.year}" + (f" a partir de {commit}" if commit else "")

    if site.exists():
        shutil.rmtree(site)
    (site / "assets").mkdir(parents=True)
    (site / "img").mkdir()
    for origem, nome in imagens.items():
        shutil.copy2(origem, site / "img" / nome)
    shutil.copy2(ICONE, site / "assets" / "icone.svg")
    (site / "assets" / "estilo.css").write_text(CSS.strip() + "\n", encoding="utf-8")
    (site / "assets" / "site.js").write_text(JS.strip() + "\n", encoding="utf-8")
    indice = json.dumps(indice_pesquisa(pags), ensure_ascii=False, separators=(",", ":"))
    (site / "assets" / "pesquisa.js").write_text(f"window.PESQUISA={indice};\n", encoding="utf-8")
    for p in pags:
        (site / p.destino).write_text(pagina_html(p, pags, gerado), encoding="utf-8")
    print(f"Site gerado: {site} ({len(pags)} páginas, {len(imagens)} diagramas)")


if __name__ == "__main__":
    main()
