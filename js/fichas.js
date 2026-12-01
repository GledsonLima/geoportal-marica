/* =====================================================================
   fichas.js — painel inferior: Área -> Tema -> lista de SbN -> ficha.

   Fluxo (um clique do usuário = uma consulta pequena ao banco):
     clique na área      -> rpc/temas_da_area?p_num_area=N     (cards de tema)
     escolhe o tema      -> rpc/sbn_do_tema?p_tema=T           (cards de SbN)
     escolhe a solução   -> rpc/ficha_sbn?p_slug=...           (a ficha)
   As três são funções do banco com ARGUMENTO TIPADO (script 06): o valor nunca
   é concatenado em SQL. Do lado do navegador, o número passa por Number.isInteger
   e o slug por uma expressão regular antes de entrar na URL.
   Tudo o que já foi buscado fica em cache: voltar e avançar não vão à rede.

   O painel mora DENTRO da coluna do mapa. Ao abrir, o mapa encolhe
   (map.updateSize) e é reenquadrado na área — nada fica coberto.
   ===================================================================== */
(function (NS) {
  'use strict';

  var CFG = window.GEOPORTAL_CONFIG || {};
  var $ = NS.$, esc = NS.esc, M = NS.mapa;

  // Limites de altura, como fração da coluna do mapa (briefing: 30–60%; 70% no celular)
  var FRACAO_MIN = 0.30, FRACAO_MAX = 0.60, FRACAO_MAX_CELULAR = 0.70, FRACAO_INICIAL = 0.50;
  var LIMIAR_FECHAR = 0.20;     // arrastar a alça abaixo disto fecha o painel

  var coluna = $('coluna-mapa'), painel = $('sbn-painel'), corpo = $('sbn-corpo');
  var alca = $('sbn-alca'), trilha = $('sbn-trilha'), btnVoltar = $('sbn-voltar');

  var fracao = FRACAO_INICIAL;
  var aberto = false;
  var visaoAnterior = null;      // enquadramento do mapa antes de abrir (para restaurar ao fechar)
  var ficha = { nivel: 'tema', area: null, areaHa: null, temas: [], tema: null, lista: [], solucao: null };
  var token = 0;                 // descarta respostas atrasadas quando o usuário já foi para outro lugar

  var cacheTemas = new Map(), cacheLista = new Map(), cacheFicha = new Map(), cacheFuncoes = null;

  // =================== 1. ALTURA, ARRASTE E TECLADO ====================
  function maxFracao() { return NS.ehCelular() ? FRACAO_MAX_CELULAR : FRACAO_MAX; }
  function limitar(f) { return Math.max(FRACAO_MIN, Math.min(maxFracao(), f)); }

  var rafId = 0;
  function atualizarMapa() {
    if (rafId) return;
    rafId = requestAnimationFrame(function () { rafId = 0; M.map.updateSize(); });
  }

  /** A ficha (proporção ~3,2:1) cabe inteira na altura disponível do painel. */
  function ajustarFicha() {
    var im = corpo.querySelector('[data-ficha-img]');
    if (!im) return;
    var acoes = corpo.querySelector('.ficha-acoes');
    var livre = corpo.clientHeight - (acoes ? acoes.offsetHeight + 10 : 0) - 44;   // 44: margens + linha "versão em texto"
    im.style.maxHeight = Math.max(140, livre) + 'px';
  }

  function aplicarAltura(f) {
    var H = coluna.clientHeight;
    painel.style.height = Math.round(H * f) + 'px';
    requestAnimationFrame(ajustarFicha);
    alca.setAttribute('aria-valuenow', String(Math.round(limitar(fracao) * 100)));
    alca.setAttribute('aria-valuemax', String(Math.round(maxFracao() * 100)));
    atualizarMapa();
  }

  alca.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    alca.setPointerCapture(e.pointerId);
    painel.classList.add('arrastando');
    var H = coluna.clientHeight, base = coluna.getBoundingClientRect().bottom;
    var bruta = fracao;

    function mover(ev) {
      bruta = (base - ev.clientY) / H;
      // Enquanto arrasta dá para ir um pouco abaixo do mínimo: é o gesto de fechar.
      aplicarAltura(Math.max(0.1, Math.min(maxFracao(), bruta)));
      painel.style.opacity = bruta < LIMIAR_FECHAR ? '0.55' : '';
    }
    function soltar(ev) {
      alca.removeEventListener('pointermove', mover);
      alca.removeEventListener('pointerup', soltar);
      alca.removeEventListener('pointercancel', soltar);
      try { alca.releasePointerCapture(ev.pointerId); } catch (x) { /* já liberado */ }
      painel.classList.remove('arrastando');
      painel.style.opacity = '';
      if (bruta < LIMIAR_FECHAR) { fechar(); return; }
      fracao = limitar(bruta);
      aplicarAltura(fracao);
    }
    alca.addEventListener('pointermove', mover);
    alca.addEventListener('pointerup', soltar);
    alca.addEventListener('pointercancel', soltar);
  });

  // Teclado: o mesmo ajuste para quem não usa o mouse
  alca.addEventListener('keydown', function (e) {
    var passo = 0.05;
    if (e.key === 'ArrowUp') fracao = limitar(fracao + passo);
    else if (e.key === 'ArrowDown') fracao = limitar(fracao - passo);
    else return;
    e.preventDefault();
    aplicarAltura(fracao);
  });

  window.addEventListener('resize', function () {
    if (!aberto) return;
    fracao = limitar(fracao);
    aplicarAltura(fracao);
  });

  // =================== 2. ABRIR / FECHAR ==============================
  function mostrarPainel() {
    if (aberto) return;
    aberto = true;
    visaoAnterior = { centro: M.map.getView().getCenter(), zoom: M.map.getView().getZoom() };
    painel.hidden = false;
    coluna.classList.add('com-sbn');
    fracao = limitar(fracao);
    aplicarAltura(fracao);
    M.map.updateSize();          // já, de forma síncrona: o enquadramento abaixo depende do tamanho novo
  }

  function enquadrarArea(num) {
    var f = M.areaPorNum(num);
    var g = f && f.getGeometry();
    if (!g) return;
    // maxZoom evita encostar na área: o entorno (e o município) continua à vista
    M.map.getView().fit(g.getExtent(), { padding: [50, 50, 50, 50], maxZoom: 15, duration: NS.menosMovimento() ? 0 : 450 });
  }

  function fechar() {
    fecharZoom();
    if (!aberto) return;
    aberto = false;
    token++;                      // qualquer resposta em andamento deixa de valer
    painel.hidden = true;
    painel.style.opacity = '';
    coluna.classList.remove('com-sbn');
    M.selecionarArea(null);
    M.map.updateSize();
    if (visaoAnterior && visaoAnterior.centro) {
      M.map.getView().animate({
        center: visaoAnterior.centro, zoom: visaoAnterior.zoom, duration: NS.menosMovimento() ? 0 : 350
      });
    }
    visaoAnterior = null;
  }

  $('sbn-fechar').addEventListener('click', fechar);

  // =================== 3. CONSULTAS COM CACHE ==========================
  function inteiro(n) {
    n = Number(n);
    if (!Number.isInteger(n) || n < 0 || n > 32767) throw new Error('Identificador inválido.');
    return n;
  }

  async function temasDaArea(num) {
    num = inteiro(num);
    if (!cacheTemas.has(num)) {
      cacheTemas.set(num, await NS.api.get('rpc/' + (CFG.RPC_TEMAS_DA_AREA || 'temas_da_area') + '?p_num_area=' + num));
    }
    return cacheTemas.get(num);
  }
  async function listaDoTema(id) {
    id = inteiro(id);
    if (!cacheLista.has(id)) {
      cacheLista.set(id, await NS.api.get('rpc/' + (CFG.RPC_SBN_DO_TEMA || 'sbn_do_tema') + '?p_tema=' + id));
    }
    return cacheLista.get(id);
  }
  async function fichaDa(slug) {
    if (!/^[a-z0-9-]{1,80}$/.test(slug)) throw new Error('Identificador de solução inválido.');
    if (!cacheFicha.has(slug)) {
      var r = await NS.api.get('rpc/' + (CFG.RPC_FICHA || 'ficha_sbn') + '?p_slug=' + encodeURIComponent(slug));
      if (Array.isArray(r)) r = r[0];
      if (!r) throw new Error('Ficha não encontrada.');
      cacheFicha.set(slug, r);
    }
    return cacheFicha.get(slug);
  }
  async function funcoes() {
    if (!cacheFuncoes) cacheFuncoes = await NS.api.get('rpc/' + (CFG.RPC_FUNCOES || 'sbn_funcoes'));
    return cacheFuncoes;
  }

  // =================== 4. TRILHA E BOTÃO VOLTAR ========================
  function atualizarTrilha() {
    var partes = [];
    partes.push({ txt: 'Área ' + ficha.area, nivel: 'tema' });
    if (ficha.tema) partes.push({ txt: ficha.tema.nome_curto || ficha.tema.nome, nivel: 'lista' });
    if (ficha.solucao) partes.push({ txt: ficha.solucao.nome, nivel: 'ficha' });

    trilha.innerHTML = partes.map(function (p, i) {
      var ultimo = i === partes.length - 1;
      var sep = i ? '<svg class="icone sep" aria-hidden="true"><use href="#i-chevron"></use></svg>' : '';
      return sep + (ultimo
        ? '<span class="atual" aria-current="page">' + esc(p.txt) + '</span>'
        : '<button type="button" data-ir="' + p.nivel + '">' + esc(p.txt) + '</button>');
    }).join('');

    var pode = ficha.nivel !== 'tema';
    btnVoltar.hidden = !pode;
    btnVoltar.setAttribute('aria-label', ficha.nivel === 'ficha' ? 'Voltar à lista de soluções' : 'Voltar à escolha do tema');
  }

  function voltar() {
    if (ficha.nivel === 'ficha') irPara('lista');
    else if (ficha.nivel === 'lista') irPara('tema');
  }
  btnVoltar.addEventListener('click', voltar);

  function irPara(nivel) {
    token++;
    if (nivel === 'tema') { ficha.tema = null; ficha.solucao = null; ficha.nivel = 'tema'; desenharTemas(); }
    else if (nivel === 'lista') { ficha.solucao = null; ficha.nivel = 'lista'; desenharLista(); }
  }

  trilha.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-ir]');
    if (b) irPara(b.dataset.ir);
  });

  function paraOTopo() { corpo.scrollTop = 0; corpo.focus({ preventScroll: true }); }

  // =================== 5. TELAS =======================================
  function carregando(msg) {
    corpo.innerHTML = '<div class="sbn-vazio" role="status">' + esc(msg) + '</div>';
  }
  function erro(e) {
    corpo.innerHTML = '<div class="sbn-erro" role="alert">' + esc(e && e.message ? e.message : 'Algo deu errado.') + '</div>';
  }
  function plural(n, um, varios) { return n + ' ' + (n === 1 ? um : varios); }

  /** Passo 1 — temas da área */
  function desenharTemas() {
    atualizarTrilha();
    tingirCorpo(null);
    var ha = typeof ficha.areaHa === 'number' ? ficha.areaHa.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' ha' : '';
    var cartoes = ficha.temas.map(function (t) {
      return '<button type="button" class="sbn-cartao' + (ficha.tema && ficha.tema.id === t.id ? ' marcado' : '') +
        '" style="border-left-color:' + esc(t.cor) + '" data-tema="' + esc(t.id) + '">' +
        '<span class="t">' + esc(t.nome) + '</span>' +
        '<span class="s">' + plural(Number(t.n_solucoes), 'solução indicada', 'soluções indicadas') + '</span>' +
        '<span class="mais">Ver soluções ›</span></button>';
    }).join('');
    corpo.innerHTML =
      '<div class="sbn-cabeca"><h3>Área prioritária ' + esc(ficha.area) + '</h3>' +
      '<p>' + (ha ? esc(ha) + ' · ' : '') + plural(ficha.temas.length, 'tema estratégico', 'temas estratégicos') + '</p></div>' +
      '<p class="sbn-instrucao">' + (ficha.temas.length > 1
        ? 'Esta área é prioritária para mais de um tema. Escolha um para ver as soluções baseadas na natureza indicadas:'
        : 'Tema estratégico desta área:') + '</p>' +
      '<div class="sbn-grade">' + (cartoes || '<div class="sbn-vazio">Esta área ainda não tem tema associado.</div>') + '</div>';
    paraOTopo();
  }

  /** Passo 2 — soluções do tema */
  function desenharLista() {
    atualizarTrilha();
    var t = ficha.tema;
    tingirCorpo(t.cor);
    var cartoes = ficha.lista.map(function (s) {
      var desc = String(s.descricao || '');
      if (desc.length > 150) desc = desc.slice(0, 147).replace(/\s+\S*$/, '') + '…';
      var mini = urlFicha(s.slug, 'mini');
      return '<button type="button" class="sbn-cartao com-mini" style="border-left-color:' + esc(t.cor) + '" data-slug="' + esc(s.slug) + '">' +
        (mini ? '<img class="sbn-mini" src="' + esc(mini) + '" alt="" loading="lazy" width="520" height="346" onerror="this.remove()">' : '') +
        '<span class="t">' + esc(s.nome) + '</span>' +
        (s.grupo_funcional ? '<span class="s"><strong>' + esc(s.grupo_funcional) + '</strong></span>' : '') +
        (desc ? '<span class="s">' + esc(desc) + '</span>' : '') +
        '<span class="mais">Abrir a ficha ›</span></button>';
    }).join('');
    corpo.innerHTML =
      '<div class="sbn-cabeca"><h3>' + esc(t.nome) + '</h3>' +
      '<p>Área ' + esc(ficha.area) + ' · ' + plural(ficha.lista.length, 'solução baseada na natureza', 'soluções baseadas na natureza') + '</p></div>' +
      '<div class="sbn-grade">' + (cartoes || '<div class="sbn-vazio">Nenhuma solução cadastrada para este tema.</div>') + '</div>';
    paraOTopo();
  }

  // ---- Fichas finais em imagem (v3.5.0) -------------------------------
  /*  As fichas diagramadas pela equipe (PNG 7016 px) foram convertidas para
      WebP com o nome = slug da solução no banco (ferramentas_dados/
      processar_fichas.py):  <slug>-m.webp (1800 px, painel), <slug>.webp
      (3508 px, ampliar/baixar) e mini/<slug>.webp (ilustração, cartões).
      A ficha em HTML continua existindo como "versão em texto" — é ela que
      leitores de tela e buscadores leem — e substitui a imagem se o arquivo
      faltar.                                                                 */
  var PASTA_FICHAS = CFG.FICHAS_PASTA || 'img/fichas/';
  function urlFicha(slug, tam) {
    if (!/^[a-z0-9-]{1,80}$/.test(String(slug || ''))) return '';
    if (tam === 'mini') return PASTA_FICHAS + 'mini/' + slug + '.webp';
    return PASTA_FICHAS + slug + (tam === 'm' ? '-m' : '') + '.webp';
  }
  function nomeArquivo(nome) {
    return 'Ficha SbN - ' + String(nome || 'solucao').replace(/[\\/:*?"<>|]+/g, '-') + '.webp';
  }

  function fichaImagemHTML(d, todasFuncoes) {
    var m = urlFicha(d.slug, 'm'), g = urlFicha(d.slug, 'g');
    var alt = 'Ficha técnica da solução ' + d.nome + ' (tema ' + (d.tema_nome || '') +
      '). O mesmo conteúdo está na versão em texto, logo abaixo.';
    return '<article class="ficha-img" style="' + varsDoTema(d.tema_cor) + '" aria-label="Ficha: ' + esc(d.nome) + '">' +
      '<div class="ficha-acoes" role="group" aria-label="Ações da ficha">' +
        '<button type="button" class="btn btn-ferr" data-ficha-zoom>Ampliar</button>' +
        '<a class="btn btn-ferr" href="' + esc(g) + '" download="' + esc(nomeArquivo(d.nome)) + '">Baixar a ficha</a>' +
      '</div>' +
      '<figure class="ficha-figura">' +
        '<button type="button" class="ficha-img-btn" data-ficha-zoom aria-label="Ampliar a ficha ' + esc(d.nome) + '">' +
          '<img src="' + esc(m) + '" srcset="' + esc(m) + ' 1800w, ' + esc(g) + ' 3508w" ' +
          'sizes="(max-width: 768px) 100vw, calc(100vw - 140px)" width="1800" height="567" alt="' + esc(alt) + '" data-ficha-img>' +
        '</button>' +
      '</figure>' +
      '<details class="ficha-texto"><summary>Versão em texto da ficha</summary>' + fichaHTML(d, todasFuncoes) + '</details>' +
    '</article>';
  }

  // ---- Visualizador ampliado (tela cheia, zoom e arraste) ---------------
  var zoom = null;
  function criarZoom() {
    zoom = document.createElement('div');
    zoom.id = 'ficha-zoom';
    zoom.hidden = true;
    zoom.setAttribute('role', 'dialog');
    zoom.setAttribute('aria-modal', 'true');
    zoom.setAttribute('aria-labelledby', 'ficha-zoom-titulo');
    zoom.innerHTML =
      '<div class="fz-barra">' +
        '<h2 id="ficha-zoom-titulo"></h2>' +
        '<div class="fz-botoes">' +
          '<button type="button" data-fz="menos" aria-label="Diminuir">−</button>' +
          '<button type="button" data-fz="ajustar">Ajustar à tela</button>' +
          '<button type="button" data-fz="mais" aria-label="Aumentar">+</button>' +
          '<a data-fz="baixar" download>Baixar</a>' +
          '<button type="button" data-fz="fechar" aria-label="Fechar">✕</button>' +
        '</div>' +
      '</div>' +
      '<div class="fz-area" tabindex="0" aria-label="Ficha ampliada; arraste ou use as setas para percorrer"><img alt="" draggable="false"></div>';
    document.body.appendChild(zoom);
    var area = zoom.querySelector('.fz-area'), img = area.querySelector('img');
    var escala = 1;     // 1 = ajustada à tela; máximo = tamanho real do arquivo

    function ajustada() {
      var w = area.clientWidth - 24, h = area.clientHeight - 24;
      return Math.min(w / (img.naturalWidth || 3508), h / (img.naturalHeight || 1105));
    }
    function aplicar(nova, cx, cy) {
      var base = ajustada(), max = 1 / base;              // até 100% do arquivo
      var antes = escala;
      escala = Math.max(1, Math.min(Math.max(max, 1), nova));
      // mantém o ponto sob o cursor (ou o centro) no mesmo lugar
      var rx = (area.scrollLeft + (cx == null ? area.clientWidth / 2 : cx)) / (img.offsetWidth || 1);
      var ry = (area.scrollTop + (cy == null ? area.clientHeight / 2 : cy)) / (img.offsetHeight || 1);
      img.style.width = Math.round((img.naturalWidth || 3508) * base * escala) + 'px';
      area.classList.toggle('ampliada', escala > 1.001);
      if (antes !== escala) {
        area.scrollLeft = rx * img.offsetWidth - (cx == null ? area.clientWidth / 2 : cx);
        area.scrollTop = ry * img.offsetHeight - (cy == null ? area.clientHeight / 2 : cy);
      }
    }
    zoom.addEventListener('click', function (e) {
      var b = e.target.closest('[data-fz]');
      if (!b) return;
      var a = b.dataset.fz;
      if (a === 'fechar') fecharZoom();
      else if (a === 'mais') aplicar(escala * 1.6);
      else if (a === 'menos') aplicar(escala / 1.6);
      else if (a === 'ajustar') aplicar(1);
    });
    img.addEventListener('dblclick', function (e) {
      var r = area.getBoundingClientRect();
      aplicar(escala > 1.001 ? 1 : 1 / ajustada(), e.clientX - r.left, e.clientY - r.top);
    });
    area.addEventListener('wheel', function (e) {
      if (!e.ctrlKey && !e.metaKey && escala <= 1.001 && e.deltaY > 0) return;
      if (!e.ctrlKey && !e.metaKey && escala > 1.001) return;       // rolagem normal percorre a ficha
      e.preventDefault();
      var r = area.getBoundingClientRect();
      aplicar(escala * (e.deltaY < 0 ? 1.25 : 0.8), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    // arrastar para percorrer (mouse); no toque, a rolagem nativa já faz isso
    var arr = null;
    area.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'mouse' || escala <= 1.001) return;
      arr = { x: e.clientX, y: e.clientY, l: area.scrollLeft, t: area.scrollTop };
      e.preventDefault();      // sem isso o navegador inicia o "arrastar imagem" e interrompe o movimento
      area.setPointerCapture(e.pointerId); area.classList.add('arrastando');
    });
    area.addEventListener('pointermove', function (e) {
      if (!arr) return;
      area.scrollLeft = arr.l - (e.clientX - arr.x); area.scrollTop = arr.t - (e.clientY - arr.y);
    });
    function soltar() { arr = null; area.classList.remove('arrastando'); }
    area.addEventListener('pointerup', soltar); area.addEventListener('pointercancel', soltar);
    // Esc fecha só o visualizador (captura: antes do Esc global, que fecharia o painel)
    document.addEventListener('keydown', function (e) {
      if (zoom.hidden) return;
      if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); fecharZoom(); }
      else if (e.key === '+' || e.key === '=') aplicar(escala * 1.6);
      else if (e.key === '-') aplicar(escala / 1.6);
      else if (e.key === 'Tab') {               // mantém o foco dentro do diálogo
        var f = zoom.querySelectorAll('button, a, .fz-area'), pri = f[0], ult = f[f.length - 1];
        if (e.shiftKey && document.activeElement === pri) { e.preventDefault(); ult.focus(); }
        else if (!e.shiftKey && document.activeElement === ult) { e.preventDefault(); pri.focus(); }
      }
    }, true);
    window.addEventListener('resize', function () { if (!zoom.hidden) aplicar(escala); });
    zoom._aplicar = aplicar;
  }
  var focoAntes = null;
  function abrirZoom(slug, nome) {
    if (!zoom) criarZoom();
    focoAntes = document.activeElement;
    var img = zoom.querySelector('.fz-area img');
    zoom.querySelector('#ficha-zoom-titulo').textContent = nome;
    var b = zoom.querySelector('[data-fz="baixar"]');
    b.href = urlFicha(slug, 'g'); b.setAttribute('download', nomeArquivo(nome));
    img.alt = 'Ficha técnica da solução ' + nome;
    img.style.width = '';
    zoom.hidden = false;
    document.body.classList.add('sem-rolagem');
    var pronto = function () { zoom._aplicar(1); };
    img.onload = pronto;
    img.src = urlFicha(slug, 'g');
    if (img.complete && img.naturalWidth) pronto();
    zoom.querySelector('[data-fz="fechar"]').focus();
  }
  function fecharZoom() {
    if (!zoom || zoom.hidden) return;
    zoom.hidden = true;
    document.body.classList.remove('sem-rolagem');
    if (focoAntes && focoAntes.focus) focoAntes.focus();
  }

  // ---- Paleta do tema (v3.3.0) ----------------------------------------
  /*  Cada ficha (e a lista de soluções) assume os tons do seu tema: roxo para
      Saneamento Ecológico, verde para Infraestrutura Verde etc. A cor do banco
      (tema_estrategico.cor) é escurecida só o necessário para que o texto
      branco sobre ela e ela sobre o branco passem de 4,5:1 (WCAG AA).          */
  function rgbDe(hex) {
    hex = String(hex || '').replace('#', '');
    if (!/^[0-9a-f]{6}$/i.test(hex)) return [43, 92, 138];      // azul padrão
    return [0, 2, 4].map(function (i) { return parseInt(hex.substr(i, 2), 16); });
  }
  function hexDe(rgb) {
    return '#' + rgb.map(function (v) { return ('0' + Math.round(Math.max(0, Math.min(255, v))).toString(16)).slice(-2); }).join('');
  }
  function luminancia(rgb) {
    var c = rgb.map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function contrasteComBranco(rgb) { return 1.05 / (luminancia(rgb) + 0.05); }
  function misturar(rgb, alvo, t) { return rgb.map(function (v, i) { return v + (alvo[i] - v) * t; }); }

  var cachePaleta = new Map();
  function paletaDoTema(cor) {
    if (cachePaleta.has(cor)) return cachePaleta.get(cor);
    var base = rgbDe(cor), forte = base, t = 0;
    while (contrasteComBranco(forte) < 4.6 && t < 0.9) { t += 0.04; forte = misturar(base, [0, 0, 0], t); }
    var p = {
      forte: hexDe(forte),                                   // títulos, chips, benefícios
      ativa: hexDe(misturar(forte, [0, 0, 0], 0.25)),       // função indicada
      clara: hexDe(misturar(base, [255, 255, 255], 0.88)),  // fundos
      borda: hexDe(misturar(base, [255, 255, 255], 0.45))   // moldura da ilustração
    };
    cachePaleta.set(cor, p);
    return p;
  }
  function varsDoTema(cor) {
    var p = paletaDoTema(cor);
    return '--cor-ficha:' + p.forte + ';--cor-ficha-ativa:' + p.ativa + ';--cor-ficha-clara:' + p.clara + ';--cor-ficha-borda:' + p.borda;
  }
  /** Aplica os tons do tema ao corpo do painel (lista e ficha); sem tema, volta ao padrão. */
  function tingirCorpo(cor) {
    if (!cor) { corpo.removeAttribute('style'); return; }
    corpo.setAttribute('style', varsDoTema(cor));
  }

  // ---- Ficha ---------------------------------------------------------
  var NIVEL = { 'baixa': 1, 'baixo': 1, 'média': 2, 'media': 2, 'médio': 2, 'alta': 3, 'alto': 3 };

  function nivelHTML(rotulo, valor) {
    var n = NIVEL[String(valor || '').trim().toLowerCase()] || 0;
    if (!n) return '';
    var q = '';
    for (var i = 1; i <= 3; i++) q += '<i class="' + (i <= n ? 'on' : '') + '"></i>';
    return '<div class="nivel" role="img" aria-label="' + esc(rotulo + ': ' + valor + ' (' + n + ' de 3)') + '">' +
      '<span class="rot">' + esc(rotulo) + '</span><span class="q" aria-hidden="true">' + q + '</span></div>';
  }

  function texto(v) { return v == null ? '' : String(v).trim(); }

  /** Campo vazio não aparece (nem o título dele): o visitante só vê conteúdo. */
  function secao(titulo, v) {
    v = texto(v);
    if (!v) return '';
    return (titulo ? '<h4>' + esc(titulo) + '</h4>' : '') + '<p>' + esc(v) + '</p>';
  }

  /** "Poluição hídrica; aporte de sedimentos." -> ["Poluição hídrica", "Aporte de sedimentos"] */
  function itens(v) {
    return String(v || '').split(/[;\n]+/).map(function (x) {
      x = x.trim().replace(/[.\s]+$/, '');
      return x ? x.charAt(0).toUpperCase() + x.slice(1) : '';
    }).filter(Boolean);
  }

  function urlSegura(u) {
    u = String(u || '').trim();
    return /^(https:\/\/|img\/)/i.test(u) ? u : '';
  }

  function fichaHTML(d, todasFuncoes) {
    var ativas = new Set((d.funcoes || []).map(Number));
    var desafios = itens(d.desafio_ambiental), ameacas = itens(d.ameaca_climatica);
    var custo = texto(d.custo), unidade = texto(d.custo_unidade);
    var img = urlSegura(d.ilustracao_url);
    var restricoes = texto(d.restricoes);

    var grade = todasFuncoes.map(function (f) {
      var on = ativas.has(Number(f.id));
      return '<div class="funcao' + (on ? ' on' : '') + '" role="listitem"><svg class="icone" aria-hidden="true"><use href="#i-folha"></use></svg>' +
        '<span>' + esc(f.nome) + (on ? '<span class="sr-only"> (indicada)</span>' : '') + '</span></div>';
    }).join('');

    var ben = [['Ambientais', d.beneficios_ambientais], ['Sociais', d.beneficios_sociais], ['Econômicos', d.beneficios_economicos]]
      .filter(function (b) { return texto(b[1]); });
    var chips = function (lista, linha) {
      return '<div class="chips' + (linha ? ' linha' : '') + '">' +
        lista.map(function (x) { return '<span class="chip">' + esc(x) + '</span>'; }).join('') + '</div>';
    };

    // Coluna da esquerda: só o que tem conteúdo
    var esquerda =
      (custo ? '<div class="ficha-custo"><span class="moeda" aria-hidden="true">$</span><span>' +
        esc(custo) + (unidade ? ' / ' + esc(unidade) : '') + '</span></div>' : '') +
      secao('', d.descricao) +
      secao('Aplicação:', d.aplicacao) +
      (desafios.length ? '<h4>Desafios:</h4>' + chips(desafios) : '') +
      (ameacas.length ? '<h4>Ameaças climáticas relacionadas:</h4>' + chips(ameacas, true) : '');

    var rodape = [['Escala de aplicação', d.escala_aplicacao], ['Tempo até o resultado', d.tempo_resultado], ['Referências', d.referencias]]
      .filter(function (r) { return texto(r[1]); })
      .map(function (r) { return '<div><b>' + esc(r[0]) + ':</b> ' + esc(texto(r[1])) + '</div>'; }).join('');

    return '<article class="ficha" style="' + varsDoTema(d.tema_cor) + '" aria-label="Ficha: ' + esc(d.nome) + '">' +
      '<div class="ficha-topo">' +
        '<div class="ficha-num" aria-hidden="true">' + esc(d.ordem) + '</div>' +
        '<div class="ficha-titulo"><h3>' + esc(d.nome) + '</h3>' +
          '<span class="chip-tema">' + esc(d.tema_nome) + '</span></div>' +
        '<div class="ficha-niveis">' + nivelHTML('Complexidade', d.complexidade) + nivelHTML('Manutenção', d.manutencao) + '</div>' +
      '</div>' +

      // Sem ilustração, a coluna dela some e o texto ganha o espaço
      '<div class="ficha-corpo' + (img ? '' : ' sem-ilustracao') + '">' +
        (esquerda ? '<div class="ficha-col">' + esquerda + '</div>' : '') +
        (img ? '<div class="ficha-col"><div class="ficha-ilustra"><img src="' + esc(img) + '" alt="Ilustração: ' +
          esc(d.nome) + '" loading="lazy"></div></div>' : '') +
        '<div class="ficha-col direita">' +
          '<div class="ficha-grupo"><svg class="icone" aria-hidden="true"><use href="#i-folha"></use></svg><h4>' +
            esc(d.grupo_funcional || 'Funções') + '</h4></div>' +
          '<div class="ficha-direita' + (restricoes ? '' : ' sem-restricoes') + '">' +
            '<div class="funcoes" role="list" aria-label="Funções da solução">' + grade + '</div>' +
            (restricoes ? '<div class="restricoes"><h4>Restrições e situações não indicadas</h4>' + esc(restricoes) + '</div>' : '') +
          '</div>' +
          (ben.length ? '<section class="beneficios" aria-label="Benefícios"><h4>Benefícios</h4><div class="beneficios-cols">' +
            ben.map(function (b) { return '<div><h5>' + esc(b[0]) + '</h5><p>' + esc(texto(b[1])) + '</p></div>'; }).join('') +
          '</div></section>' : '') +
        '</div>' +
      '</div>' +
      (rodape ? '<div class="ficha-rodape">' + rodape + '</div>' : '') +
    '</article>';
  }

  // =================== 6. NAVEGAÇÃO ENTRE OS PASSOS ===================
  async function abrirTema(id) {
    var t = ficha.temas.filter(function (x) { return Number(x.id) === Number(id); })[0];
    if (!t) return;
    var meu = ++token;
    ficha.tema = t; ficha.solucao = null; ficha.nivel = 'lista';
    atualizarTrilha();
    carregando('Carregando as soluções do tema…');
    try {
      var lista = await listaDoTema(t.id);
      if (meu !== token) return;
      ficha.lista = lista;
      desenharLista();
    } catch (e) { if (meu === token) erro(e); }
  }

  async function abrirFicha(slug) {
    var meu = ++token;
    var resumo = ficha.lista.filter(function (s) { return s.slug === slug; })[0];
    ficha.solucao = { slug: slug, nome: resumo ? resumo.nome : 'Ficha' };
    ficha.nivel = 'ficha';
    atualizarTrilha();
    carregando('Carregando a ficha…');
    try {
      var r = await Promise.all([fichaDa(slug), funcoes()]);
      if (meu !== token) return;
      ficha.solucao = { slug: slug, nome: r[0].nome };
      atualizarTrilha();
      var d = r[0];
      corpo.innerHTML = urlFicha(d.slug, 'm') ? fichaImagemHTML(d, r[1]) : fichaHTML(d, r[1]);
      // A ficha pede espaço: o painel sobe até o máximo permitido (60%; 70% no celular)
      if (fracao < maxFracao()) { fracao = maxFracao(); aplicarAltura(fracao); }
      ajustarFicha();
      var im = corpo.querySelector('[data-ficha-img]');
      if (im) {
        // Sem o arquivo da ficha: mostra a ficha em texto no lugar, sem botões órfãos.
        im.addEventListener('error', function () {
          if (meu !== token) return;
          corpo.innerHTML = fichaHTML(d, r[1]);
        });
      }
      paraOTopo();
    } catch (e) { if (meu === token) erro(e); }
  }

  corpo.addEventListener('click', function (e) {
    if (e.target.closest('[data-ficha-zoom]') && ficha.solucao) {
      abrirZoom(ficha.solucao.slug, ficha.solucao.nome);
      return;
    }
    var t = e.target.closest('[data-tema]'), s = e.target.closest('[data-slug]');
    if (t) abrirTema(t.dataset.tema);
    else if (s) abrirFicha(s.dataset.slug);
  });

  /** Ponto de entrada: clique numa área do mapa. */
  async function abrirArea(num) {
    var f = M.areaPorNum(num);
    if (!f) return;
    num = Number(num);
    var meu = ++token;
    mostrarPainel();
    M.selecionarArea(num);
    enquadrarArea(num);
    ficha.area = num;
    ficha.areaHa = Number(f.get('area_ha'));
    if (!isFinite(ficha.areaHa)) ficha.areaHa = null;
    ficha.tema = null; ficha.solucao = null; ficha.lista = []; ficha.nivel = 'tema';
    atualizarTrilha();
    carregando('Carregando os temas da área ' + num + '…');
    try {
      var temas = await temasDaArea(num);
      if (meu !== token) return;
      ficha.temas = temas;
      // Um único tema: segue direto para a lista (o passo "escolher tema" ainda
      // existe e fica a um clique de distância, pelo Voltar ou pela trilha).
      if (temas.length === 1) { await abrirTema(temas[0].id); return; }
      desenharTemas();
    } catch (e) { if (meu === token) erro(e); }
  }

  /**
   * Conteúdo avulso no mesmo painel inferior — usado pelo relatório de um
   * local (js/desenho.js). Mesmo comportamento: o mapa encolhe e se reenquadra
   * em `opcoes.extent`; X, Esc e arraste fecham.
   */
  function mostrarConteudo(opcoes) {
    token++;
    mostrarPainel();
    M.selecionarArea(null);
    ficha.nivel = 'avulso'; ficha.tema = null; ficha.solucao = null;
    trilha.innerHTML = '<span class="atual" aria-current="page">' + esc(opcoes.titulo || '') + '</span>';
    btnVoltar.hidden = true;
    tingirCorpo(null);
    corpo.innerHTML = opcoes.html || '';
    if (opcoes.extent) {
      M.map.getView().fit(opcoes.extent, { padding: [50, 50, 50, 50], maxZoom: 16, duration: NS.menosMovimento() ? 0 : 450 });
    }
    paraOTopo();
    return corpo;
  }

  NS.fichas = {
    abrirArea: abrirArea,
    mostrarConteudo: mostrarConteudo,
    fechar: fechar,
    aberto: function () { return aberto; },
    zoomAberto: function () { return !!(zoom && !zoom.hidden); },
    _abrirZoom: abrirZoom,
    fracao: function () { return fracao; }
  };

})(window.SIGWEB);
