/* =====================================================================
   painel.js — barra superior, busca de endereços, faixa de ícones,
               painéis, avisos, janela de detalhes e clique no mapa.

   Acessibilidade: cada botão da faixa tem aria-expanded/aria-controls,
   o combobox da busca segue o padrão WAI-ARIA (listbox + setas + Enter),
   Esc fecha painel, sugestões e janela de detalhes, e toda a animação
   é desligada quando o sistema pede menos movimento.
   ===================================================================== */
window.SIGWEB = window.SIGWEB || {};
(function (NS) {
  'use strict';

  var CFG = window.GEOPORTAL_CONFIG || {};
  var $ = NS.$, esc = NS.esc, num = NS.num, isNum = NS.isNum;
  var M = NS.mapa;

  // =================== 1. AVISOS SOBRE O MAPA =========================
  var avisoTimer = null;
  NS.avisarMapa = function (texto) {
    var cx = $('aviso-mapa');
    $('aviso-mapa-texto').textContent = texto;
    cx.hidden = false;
    clearTimeout(avisoTimer);
    avisoTimer = setTimeout(function () { cx.hidden = true; }, 9000);
  };
  $('aviso-mapa-fechar').addEventListener('click', function () {
    clearTimeout(avisoTimer); $('aviso-mapa').hidden = true;
  });

  // =================== 2. FAIXA DE ÍCONES E PAINÉIS ===================
  var appEl = $('app');
  var painelEl = $('painel');
  var TITULOS = {
    'camadas': 'Camadas', 'mapa-base': 'Mapa base', 'legenda': 'Legenda',
    'ferramentas': 'Ferramentas', 'exportar': 'Exportar dados', 'sobre': 'Sobre'
  };
  var painelAtual = null;

  function mostrarSecao(id) {
    painelEl.querySelectorAll('.painel-secao').forEach(function (s) {
      s.hidden = s.dataset.secao !== id;
    });
    $('painel-titulo').textContent = TITULOS[id] || '';
  }

  function abrirPainel(id) {
    painelAtual = id;
    mostrarSecao(id);
    painelEl.hidden = false;
    requestAnimationFrame(function () { appEl.classList.add('painel-aberto'); });
    document.querySelectorAll('.rail-btn').forEach(function (b) {
      b.setAttribute('aria-expanded', String(b.dataset.painel === id));
      b.classList.toggle('ativo', b.dataset.painel === id);
    });
  }

  function fecharPainel() {
    painelAtual = null;
    appEl.classList.remove('painel-aberto');
    document.querySelectorAll('.rail-btn').forEach(function (b) {
      b.setAttribute('aria-expanded', 'false'); b.classList.remove('ativo');
    });
    var ms = NS.menosMovimento() ? 0 : 230;
    setTimeout(function () { if (!painelAtual) painelEl.hidden = true; }, ms);
  }

  function alternarPainel(id) {
    if (painelAtual === id) { fecharPainel(); return; }
    abrirPainel(id);
  }
  NS.fecharPainel = fecharPainel;
  NS.painelAberto = function () { return painelAtual; };

  document.querySelectorAll('.rail-btn').forEach(function (btn) {
    btn.addEventListener('click', function () { alternarPainel(btn.dataset.painel); });
  });
  $('painel-fechar').addEventListener('click', function () {
    fecharPainel();
    var b = document.querySelector('.rail-btn.ativo') || document.querySelector('.rail-btn');
    if (b) b.focus();
  });

  // =================== 3. BARRA SUPERIOR: LOGO ========================
  $('brand').addEventListener('click', function () { M.irParaVisaoInicial(); });

  // =================== 4. BUSCA DE ENDEREÇOS ==========================
  // Nominatim (OpenStreetMap). Política de uso: no máximo 1 requisição por
  // segundo, por isso o debounce somado ao intervalo mínimo abaixo. A busca
  // é limitada à caixa envolvente de Maricá (bounded=1).
  var buscaWrap = $('busca');
  var inputBusca = $('busca-input');
  var listaSug = $('busca-sugestoes');
  var statusBusca = $('busca-status');
  var INTERVALO_MIN = 1100;
  var ultimoPedido = 0;
  var abortar = null;
  var sugestoes = [];
  var destacado = -1;

  function bboxViewbox() {
    var b = CFG.BBOX_MARICA || [-43.05, -23.10, -42.55, -22.80];   // [oeste, sul, leste, norte]
    return b[0] + ',' + b[3] + ',' + b[2] + ',' + b[1];            // Nominatim: esq,cima,dir,baixo
  }

  function fecharSugestoes() {
    listaSug.hidden = true; listaSug.innerHTML = '';
    inputBusca.setAttribute('aria-expanded', 'false');
    inputBusca.removeAttribute('aria-activedescendant');
    sugestoes = []; destacado = -1;
  }

  function desenharSugestoes() {
    if (!sugestoes.length) { fecharSugestoes(); return; }
    listaSug.innerHTML = sugestoes.map(function (s, i) {
      return '<li id="sug-' + i + '" role="option" aria-selected="' + (i === destacado) + '"' +
        (i === destacado ? ' class="destacado"' : '') + ' data-i="' + i + '">' +
        '<span class="sug-titulo">' + esc(s.titulo) + '</span>' +
        '<span class="sug-detalhe">' + esc(s.detalhe) + '</span></li>';
    }).join('');
    listaSug.hidden = false;
    inputBusca.setAttribute('aria-expanded', 'true');
    if (destacado >= 0) inputBusca.setAttribute('aria-activedescendant', 'sug-' + destacado);
    listaSug.querySelectorAll('li').forEach(function (li) {
      li.addEventListener('mousedown', function (e) {   // mousedown: antes do blur do input
        e.preventDefault(); escolher(Number(li.dataset.i));
      });
    });
  }

  function escolher(i) {
    var s = sugestoes[i];
    if (!s) return;
    inputBusca.value = s.titulo;
    fecharSugestoes();
    var coord = ol.proj.fromLonLat([s.lon, s.lat]);
    M.map.getView().animate({ center: coord, zoom: 17, duration: 800 });
    M.searchMarkerOverlay.setPosition(coord);
    statusBusca.textContent = 'Local encontrado: ' + s.titulo;
    $('busca-limpar').hidden = false;
    if (NS.ehCelular()) fecharCampoBusca();
  }

  async function procurar(texto) {
    var espera = INTERVALO_MIN - (Date.now() - ultimoPedido);
    if (espera > 0) await new Promise(function (r) { setTimeout(r, espera); });
    if (inputBusca.value.trim() !== texto) return;      // o usuário já digitou outra coisa

    if (abortar) abortar.abort();
    abortar = new AbortController();
    ultimoPedido = Date.now();

    var url = 'https://nominatim.openstreetmap.org/search' +
      '?format=jsonv2&q=' + encodeURIComponent(texto) +
      '&viewbox=' + bboxViewbox() + '&bounded=1&countrycodes=br&limit=6&accept-language=pt-BR';
    try {
      var r = await fetch(url, { signal: abortar.signal });
      var res = await r.json();
      sugestoes = (res || []).map(function (o) {
        var partes = String(o.display_name || '').split(',');
        return {
          titulo: (o.name && o.name.trim()) ? o.name : partes[0].trim(),
          detalhe: partes.slice(1, 4).join(',').trim(),
          lat: parseFloat(o.lat), lon: parseFloat(o.lon)
        };
      }).filter(function (s) { return isFinite(s.lat) && isFinite(s.lon); });
      destacado = -1;
      desenharSugestoes();
      statusBusca.textContent = sugestoes.length
        ? sugestoes.length + ' resultado(s). Use as setas para navegar.'
        : 'Nenhum endereço encontrado dentro de Maricá.';
      if (!sugestoes.length) {
        listaSug.innerHTML = '<li class="sug-vazio" role="option" aria-selected="false">Nenhum endereço encontrado dentro de Maricá.</li>';
        listaSug.hidden = false;
      }
    } catch (e) {
      if (e.name === 'AbortError') return;
      console.error('[busca] falha no geocodificador:', e);
      statusBusca.textContent = 'Não foi possível buscar agora.';
      fecharSugestoes();
    }
  }

  var procurarAdiado = NS.debounce(function () {
    var t = inputBusca.value.trim();
    if (t.length < 3) { fecharSugestoes(); return; }
    procurar(t);
  }, 450);

  /** No celular o campo aberto cobre a lupa, então o X também serve de "fechar". */
  function fecharCampoBusca() {
    buscaWrap.classList.remove('aberto');
    $('busca-abrir').setAttribute('aria-expanded', 'false');
    fecharSugestoes();
    $('busca-abrir').focus();
  }

  function atualizarBotaoLimpar() {
    $('busca-limpar').hidden = !inputBusca.value && !buscaWrap.classList.contains('aberto');
  }

  inputBusca.addEventListener('input', function () {
    atualizarBotaoLimpar();
    procurarAdiado();
  });

  inputBusca.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!sugestoes.length) return;
      e.preventDefault();
      destacado = e.key === 'ArrowDown'
        ? (destacado + 1) % sugestoes.length
        : (destacado - 1 + sugestoes.length) % sugestoes.length;
      desenharSugestoes();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (destacado >= 0) escolher(destacado);
      else if (sugestoes.length) escolher(0);
      else procurar(inputBusca.value.trim());
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      if (!listaSug.hidden) { fecharSugestoes(); return; }
      if (buscaWrap.classList.contains('aberto')) fecharCampoBusca();
    }
  });

  inputBusca.addEventListener('blur', function () { setTimeout(fecharSugestoes, 120); });

  $('busca-limpar').addEventListener('click', function () {
    if (inputBusca.value) {
      inputBusca.value = '';
      fecharSugestoes();
      M.searchMarkerOverlay.setPosition(undefined);
      statusBusca.textContent = '';
      atualizarBotaoLimpar();
      inputBusca.focus();
      return;
    }
    if (buscaWrap.classList.contains('aberto')) fecharCampoBusca();
  });

  $('busca-abrir').addEventListener('click', function () {
    var abriu = !buscaWrap.classList.contains('aberto');
    buscaWrap.classList.toggle('aberto', abriu);
    $('busca-abrir').setAttribute('aria-expanded', String(abriu));
    atualizarBotaoLimpar();
    if (abriu) inputBusca.focus();
  });

  // =================== 5. SELETOR DE MAPA BASE ========================
  function montarSeletorMapaBase() {
    var lista = $('basemap-list');
    // Um subtítulo por grupo (Neutros, Ruas, Relevo, Imagem); o radiogroup segue único.
    var grupo = null;
    lista.innerHTML = M.BASEMAPS.map(function (d) {
      var cab = '';
      if (d.grupo !== grupo) {
        grupo = d.grupo;
        cab = '<div class="basemap-grupo" role="presentation">' + esc((M.GRUPOS_BASE || {})[grupo] || '') + '</div>';
      }
      return cab + '<div class="basemap-item" role="radio" tabindex="-1" aria-checked="false" data-base="' + esc(d.id) + '">' +
        '<img class="basemap-thumb" src="' + esc(M.urlExemplo(d.url)) + '" alt="" loading="lazy" width="56" height="56">' +
        '<span class="basemap-nome">' + esc(d.nome) + '</span></div>';
    }).join('');
    lista.querySelectorAll('.basemap-item').forEach(function (el) {
      el.addEventListener('click', function () { M.trocarBase(el.dataset.base); });
      el.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); M.trocarBase(el.dataset.base); }
      });
      el.querySelector('img').addEventListener('error', function () { el.classList.add('sem-thumb'); });
    });
    M.trocarBase(M.baseAtual());
  }

  // =================== 6. JANELA DE DETALHES DA CÉLULA ================
  var dashboardOverlay = $('dashboard-overlay');
  var grafico = null;
  var cliqueToken = 0;   // descarta respostas atrasadas se o usuário clicar em outra célula

  function fecharDashboard() { cliqueToken++; dashboardOverlay.style.display = 'none'; selSource.clear(); }

  // ---- Hexágono em leitura: destaque no mapa (v3.6.1) ----------------
  // Camada "interna": não entra na legenda nem no mapa do relatório.
  var selSource = new ol.source.Vector();
  var selLayer = new ol.layer.Vector({
    source: selSource, zIndex: 70,
    style: [
      new ol.style.Style({ stroke: new ol.style.Stroke({ color: 'rgba(255,255,255,0.95)', width: 6 }) }),
      new ol.style.Style({ stroke: new ol.style.Stroke({ color: '#111c27', width: 2.5 }) })
    ]
  });
  selLayer.set('interna', true);
  M.map.addLayer(selLayer);
  function destacarCelula(f) {
    selSource.clear();
    if (f) selSource.addFeature(new ol.Feature(f.getGeometry().clone()));
  }

  /** Onde a célula está: áreas prioritárias, feições do arquivo e local do relatório. */
  function nomeDaFeicao(f) {
    return f.get('name') || f.get('Name') || f.get('nome') || f.get('NOME') || 'feição sem nome';
  }
  function contextoDaCelula(coord) {
    var itens = [];
    M.areasSource.getFeaturesAtCoordinate(coord).forEach(function (a) {
      var n = a.get('num_area');
      var temas = (a.get('temas') || []).map(function (id) {
        var t = M.temaPorId(id);
        return t ? '<span class="dash-tema" style="border-color:' + esc(t.cor) + '"><i style="background:' + esc(t.cor) + '"></i>' +
          esc(t.nome_curto || t.nome) + '</span>' : '';
      }).join('');
      itens.push('<div class="dash-ctx-linha"><span>Área prioritária <strong>' + esc(n) + '</strong> ' + temas + '</span>' +
        (NS.fichas ? '<button type="button" class="btn btn-secondary btn-ctx" data-abrir-area="' + esc(n) + '">Temas e soluções</button>' : '') + '</div>');
    });
    var nomes = M.uploadedSource.getFeaturesAtCoordinate(coord).map(nomeDaFeicao);
    if (nomes.length) {
      itens.push('<div class="dash-ctx-linha"><span>Dentro de <strong>' + nomes.map(esc).join('</strong>, <strong>') +
        '</strong> (arquivo carregado)</span></div>');
    }
    var rel = NS.desenho && NS.desenho._camadasInternas ? NS.desenho._camadasInternas()[0] : null;
    if (rel && rel.getVisible() && rel.getSource().getFeaturesAtCoordinate(coord).length) {
      itens.push('<div class="dash-ctx-linha"><span>Dentro do local do <strong>relatório</strong> aberto</span></div>');
    }
    var box = $('dash-contexto');
    box.innerHTML = itens.join('');
    box.hidden = !itens.length;
  }
  $('dash-contexto').addEventListener('click', function (e) {
    var b = e.target.closest('[data-abrir-area]');
    if (!b || !NS.fichas) return;
    fecharDashboard(); fecharInfo();
    NS.fichas.abrirArea(Number(b.dataset.abrirArea));
  });

  function destruirGrafico() { if (grafico) { grafico.destroy(); grafico = null; } }

  /**
   * Barras em escala 1–5: 1 = vazia, 5 = cheia.
   *
   * A COR de cada barra sai da classificação de quem a barra representa, e não
   * de uma camada qualquer. Isso importa: as quebras de Jenks foram calculadas
   * mapa a mapa, então 3,30 é "Média" na Exposição e "Altíssimo" no índice
   * final — pintar as duas com a mesma régua daria uma leitura errada.
   *
   * Os GRUPOS não têm classificação publicada no estudo: são escores de 1 a 5.
   * Por isso saem numa cor neutra única, com o valor ao lado — inventar classes
   * para eles seria atribuir um significado que o estudo não deu.
   */
  function barrasHTML(lista, props) {
    return lista.map(function (m) {
      var v = props[m.field];
      var pct = isNum(v) ? Math.max(0, Math.min(100, ((v - 1) / 4) * 100)) : 0;
      // Mapas intermediários têm camada própria; grupos, não.
      var camDaBarra = null;
      M.CAMADAS.forEach(function (c) { if (c.campo === m.field) camDaBarra = c; });
      var cor = camDaBarra ? M.classifica(v, camDaBarra).color : 'var(--cor-barra-neutra)';
      var titulo = camDaBarra ? esc(m.label) + ' — ' + M.classifica(v, camDaBarra).label : esc(m.label);
      return '<div class="dash-bar-row"><div class="dash-bar-top"><span>' + esc(m.label) +
        '</span><span class="dash-bar-value">' + num(v, 2) + '</span></div>' +
        '<div class="dash-bar-track" role="meter" aria-valuemin="1" aria-valuemax="5" aria-valuenow="' +
        (isNum(v) ? v : '') + '" aria-label="' + titulo + '" title="' + titulo + '">' +
        '<div class="dash-bar-fill" style="width:' + pct + '%; background:' + cor + ';"></div>' +
        '</div></div>';
    }).join('');
  }

  function desenharRadar(grupos, props) {
    destruirGrafico();
    grafico = new Chart($('dash-radar-canvas').getContext('2d'), {
      type: 'radar',
      data: {
        labels: grupos.map(function (g) { return g.label; }),
        datasets: [{
          label: 'Indicador de grupo',
          data: grupos.map(function (g) { return isNum(props[g.field]) ? props[g.field] : null; }),
          backgroundColor: 'rgba(47, 127, 209, 0.25)', borderColor: '#2f7fd1', borderWidth: 2,
          pointBackgroundColor: '#2f7fd1', pointRadius: 3, spanGaps: true
        }]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        layout: { padding: NS.telaEstreita() ? { left: 4, right: 4 } : 0 },
        scales: { r: {
          min: 1, max: 5,
          ticks: { stepSize: 1, backdropColor: 'transparent', font: { size: 9 } },
          pointLabels: {
            font: { size: NS.telaEstreita() ? 9 : 10 }, color: '#1e2a38',
            callback: function (rotulo) { return NS.quebraRotulo(rotulo, NS.telaEstreita() ? 14 : 18); }
          },
          grid: { color: '#e5e9ee' }, angleLines: { color: '#e5e9ee' }
        } },
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: function (ctx) { return 'Valor: ' + num(ctx.parsed.r, 2); } } }
        }
      }
    });
  }

  function abrirDashboard(props, cam) {
    cam = cam || M.camadaAtiva();
    var grupos = M.gruposDaCamada(cam);
    var temGrupos = props[grupos[0].field] !== undefined;
    var temIntermediarios = props.indicador_mapa1 !== undefined;

    $('dash-h3id').textContent = props.h3_index || '-';
    $('dash-title').textContent = cam.nome;

    var v = props[cam.campo], cat = M.classifica(v, cam);
    $('dash-final-value').textContent = num(v, 2);
    var badge = $('dash-final-badge');
    badge.textContent = cat.label; badge.style.background = cat.color; badge.style.color = cat.text;

    // Bloco 1 — os três mapas que compõem o índice (ou aviso de carregamento)
    if (temIntermediarios) {
      $('dash-bars').innerHTML = barrasHTML(M.INTERMEDIATE_MAPS, props);
      $('dash-bars-titulo').textContent = 'Mapas que compõem o índice (escala 1–5)';
    } else {
      $('dash-bars').innerHTML = '<div class="dash-loading">Carregando indicadores…</div>';
    }

    // Bloco 2 — grupos da camada ativa. Com menos de 3 grupos um radar não
    // existe (2 eixos não formam polígono), então viram barras.
    var tituloGrupos = cam.mapa
      ? 'Grupos que compõem ' + cam.curto
      : 'Grupos que compõem os mapas';
    $('dash-grupos-titulo').textContent = tituloGrupos;

    if (!temGrupos) {
      $('dash-grupos').innerHTML = '<div class="dash-loading">Carregando detalhes da célula…</div>';
      $('dash-radar-wrap').hidden = true;
      destruirGrafico();
    } else if (grupos.length >= 3) {
      $('dash-grupos').innerHTML = '';
      $('dash-radar-wrap').hidden = false;
      desenharRadar(grupos, props);
    } else {
      destruirGrafico();
      $('dash-radar-wrap').hidden = true;
      $('dash-grupos').innerHTML = barrasHTML(grupos, props);
    }

    dashboardOverlay.style.display = 'flex';
    // Computador: cartão lateral, sem fundo escuro — o mapa segue clicável para comparar células.
    // Celular: janela sobre o mapa (como antes).
    $('dashboard-card').setAttribute('aria-modal', String(NS.ehCelular()));
    if (NS.ehCelular()) $('dashboard-close').focus();
  }

  function erroNoDashboard(msg) {
    $('dash-grupos').innerHTML = '<div class="dash-loading erro">' + esc(msg) + '</div>';
    $('dash-radar-wrap').hidden = true;
    destruirGrafico();
  }

  $('dashboard-close').addEventListener('click', fecharDashboard);
  dashboardOverlay.addEventListener('click', function (e) {
    if (e.target === dashboardOverlay) fecharDashboard();
  });

  // =================== 7. PAINEL DE ATRIBUTOS =========================
  function fecharInfo() { $('info-panel').hidden = true; }
  NS.fecharInfo = fecharInfo;
  $('info-close').addEventListener('click', fecharInfo);

  /**
   * Pop-up simples (chave do radar desligada): mostra só o que já está
   * carregado na memória, sem nenhuma consulta nova ao banco.
   */
  function popupSimples(props, cam) {
    var cat = M.classifica(props[cam.campo], cam);
    var linhas = '<tr><th>' + esc(cam.curto) + '</th><td><strong>' + num(props[cam.campo], 2) +
      '</strong> <span class="pill" style="background:' + cat.color + ';color:' + cat.text + '">' +
      esc(cat.label) + '</span></td></tr>';
    if (props.indicador_mapa1 !== undefined) {
      linhas += M.INTERMEDIATE_MAPS.filter(function (m) { return m.field !== cam.campo; })
        .map(function (m) { return '<tr><th>' + esc(m.label) + '</th><td>' + num(props[m.field], 2) + '</td></tr>'; })
        .join('');
      if (cam.campo !== 'indicador_final') {
        linhas += '<tr><th>Índice de Risco Climático</th><td>' + num(props.indicador_final, 2) + '</td></tr>';
      }
    }
    $('info-content').innerHTML =
      '<div class="info-title">Célula ' + esc(props.h3_index || '') + '</div>' +
      '<table>' + linhas + '</table>' +
      '<div class="hint-text">Ligue o "Gráfico de radar" em Camadas → Ferramentas da camada para ver os grupos que compõem o valor.</div>';
    $('info-panel').hidden = false;
  }

  // =================== 8. CLIQUE NO MAPA ==============================
  M.map.on('singleclick', function (evt) {
    // Com uma ferramenta de desenho ativa (medir/relatório), o clique é um vértice.
    if (NS.desenho && NS.desenho.ativo()) return;
    // No celular, tocar no mapa com um painel aberto só fecha o painel.
    if (painelAtual && NS.ehCelular()) { fecharPainel(); return; }

    // Estratégia de sobreposição (v3.6.1):
    //  * Gráfico de radar LIGADO -> o clique sempre lê o HEXÁGONO, mesmo sob áreas prioritárias,
    //    temas, arquivo carregado ou local do relatório. O cartão diz onde a célula está e oferece
    //    o botão "Temas e soluções" da área.
    //  * Radar DESLIGADO -> comportamento anterior: área prioritária primeiro, depois resumo da célula.
    //  * Feições do arquivo não abrem mais janela de atributos (o resultado está no painel Ferramentas).
    var radar = $('toggle-radar').checked;

    // Áreas prioritárias -> painel inferior (só com o radar desligado, ou fora da grade)
    var celulaAqui = M.hexLayer.getVisible() && M.hexSource.getFeaturesAtCoordinate(evt.coordinate)
      .some(function (f) { return M.passaFiltro(M.valorAtivo(f)); });
    if ((!radar || !celulaAqui) && (M.areasLayer.getVisible() || M.areasBaseLayer.getVisible())) {
      var area = null;
      M.map.forEachFeatureAtPixel(evt.pixel, function (f) { area = f; return true; }, {
        hitTolerance: 3,
        layerFilter: function (l) { return l === M.areasLayer || l === M.areasBaseLayer; }
      });
      if (area && NS.fichas) {
        fecharDashboard(); fecharInfo();
        NS.fichas.abrirArea(area.get('num_area'));
        return;
      }
    }

    // 3º: grade hexagonal (só se visível e se a célula passa no filtro)
    if (!M.hexLayer.getVisible()) return;
    var cand = M.hexSource.getFeaturesAtCoordinate(evt.coordinate)
      .filter(function (f) { return M.passaFiltro(M.valorAtivo(f)); });
    if (!cand.length) return;

    var f = cand[0], cam = M.camadaAtiva();

    // Chave desligada: pop-up simples, sem consulta nova ao banco.
    if (!radar) {
      fecharDashboard();
      popupSimples(f.getProperties(), cam);
      return;
    }

    fecharInfo();
    destacarCelula(f);
    contextoDaCelula(evt.coordinate);
    abrirDashboard(f.getProperties(), cam);    // mostra já o que está em memória
    if (!M.modoLeve()) return;                 // modo completo: nada mais a buscar
    var meuToken = ++cliqueToken;
    M.detalhesDaCelula(f.getId())
      .then(function (p) { if (meuToken === cliqueToken) abrirDashboard(p, cam); })
      .catch(function (e) {
        if (meuToken === cliqueToken) erroNoDashboard('Não foi possível carregar os detalhes: ' + e.message);
      });
  });

  M.map.on('pointermove', function (evt) {
    if (evt.dragging) return;
    var hit = M.map.hasFeatureAtPixel(evt.pixel, {
      layerFilter: function (l) { return l === M.hexLayer || l === M.areasLayer || l === M.areasBaseLayer; }
    });
    M.map.getTargetElement().style.cursor = hit ? 'pointer' : '';
  });

  // =================== 8b. BOTÕES ⓘ (explicações recolhíveis) =========
  document.addEventListener('click', function (e) {
    var b = e.target.closest('.info-btn');
    if (!b) return;
    var alvo = $(b.getAttribute('aria-controls'));
    if (!alvo) return;
    var abrir = b.getAttribute('aria-expanded') !== 'true';
    b.setAttribute('aria-expanded', String(abrir));
    alvo.hidden = !abrir;
  });

  // =================== 9. TECLA ESC GLOBAL ============================
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    // Primeiro cancela um desenho em curso (medir/relatório), depois o resto.
    if (NS.desenho && NS.desenho.cancelarDesenho()) return;
    if (dashboardOverlay.style.display === 'flex') { fecharDashboard(); return; }
    if (!$('info-panel').hidden) { fecharInfo(); return; }
    if (!listaSug.hidden) { fecharSugestoes(); return; }
    if (painelAtual) { fecharPainel(); return; }
    if (NS.fichas && NS.fichas.aberto()) NS.fichas.fechar();
  });

  // =================== 10. CONTROLES DAS CAMADAS ======================
  /**
   * As quatro camadas do índice compartilham a mesma geometria, então são
   * botões de rádio: só uma colore o mapa por vez.
   */
  function ligarControlesCamadas() {
    document.querySelectorAll('input[name="indice"]').forEach(function (r) {
      r.addEventListener('change', function () { if (r.checked) M.trocarIndice(r.value); });
    });

    $('toggle-hex').addEventListener('change', function (e) {
      M.hexLayer.setVisible(e.target.checked);
      $('risk-legend').style.display = e.target.checked ? 'block' : 'none';
      document.querySelectorAll('input[name="indice"]').forEach(function (r) { r.disabled = !e.target.checked; });
    });
    $('toggle-distritos').addEventListener('change', function (e) {
      M.distritosLayer.setVisible(e.target.checked);
      $('distritos-legend').style.display = e.target.checked ? 'block' : 'none';
    });
    // (v3.4.0) "Mostrar nomes dos distritos" virou "Mostrar rótulos", de todas as
    // camadas auxiliares: está em js/auxiliares.js.
    $('areas-fill-slider').addEventListener('input', function (e) {
      M.setOpacidadeAreas(e.target.value / 100);
      $('areas-fill-value').textContent = e.target.value;
    });
    $('enquadrar-temas').addEventListener('click', function () {
      var n = M.enquadrarTemas();
      $('enquadrar-status').textContent = n ? '' : 'Ligue ao menos um tema para enquadrar.';
      if (n && NS.ehCelular()) fecharPainel();     // no celular, mostra o mapa enquadrado
    });
    $('opacity-slider').addEventListener('input', function (e) {
      M.hexLayer.setOpacity(e.target.value / 100);
      $('opacity-value').textContent = e.target.value;
    });
    // Opacidade do PREENCHIMENTO (estilo) x opacidade da GRADE (camada inteira)
    $('fill-opacity-slider').addEventListener('input', function (e) {
      M.setOpacidadePreenchimento(e.target.value / 100);
      $('fill-opacity-value').textContent = e.target.value;
    });
    $('toggle-areas-base').addEventListener('change', function (e) {
      M.setAreasBaseVisiveis(e.target.checked);
      if (!e.target.checked && !M.areasLayer.getVisible() && NS.fichas) NS.fichas.fechar();
    });
    $('toggle-paleta').addEventListener('change', function (e) {
      M.setPaletaAcessivel(e.target.checked);
    });
    // Áreas prioritárias: chave geral + uma por tema (criadas em montarTemas)
    $('toggle-areas').addEventListener('change', function (e) {
      M.setAreasVisiveis(e.target.checked);
      document.querySelectorAll('#temas-lista input').forEach(function (i) { i.disabled = !e.target.checked; });
      $('toggle-areas-rotulos').disabled = !e.target.checked;
      $('areas-fill-slider').disabled = !e.target.checked;
      $('enquadrar-temas').disabled = !e.target.checked;
      if (!e.target.checked && !M.areasBaseLayer.getVisible() && NS.fichas) NS.fichas.fechar();
    });
    $('toggle-areas-rotulos').addEventListener('change', function (e) {
      M.setRotulosAreas(e.target.checked);
    });
    $('toggle-radar').addEventListener('change', function () {
      if (!$('toggle-radar').checked) fecharDashboard(); else fecharInfo();
    });
  }

  /**
   * Chamado depois da carga: se a função da grade ainda devolve só o índice
   * final (script 05 não rodado), as três camadas intermediárias ficam
   * desabilitadas com a explicação, em vez de desenharem um mapa vazio.
   */
  function atualizarDisponibilidade() {
    var ok = M.temIntermediarios();
    document.querySelectorAll('input[name="indice"]').forEach(function (r) {
      if (r.value !== 'final') r.disabled = !ok;
    });
    $('indice-aviso').hidden = ok;
  }

  /** Uma caixa por tema, com a cor e o número de áreas. Chamado depois da carga. */
  function montarTemas() {
    var lista = $('temas-lista'), cont = M.contagemPorTema();
    lista.innerHTML = M.temas().map(function (t) {
      return '<div class="tema-linha"><input type="checkbox" id="tema-' + esc(t.id) + '" data-tema="' + esc(t.id) + '" checked>' +
        '<label for="tema-' + esc(t.id) + '"><span class="tema-cor" style="background:' + esc(t.cor) + '"></span>' +
        '<span>' + esc(t.nome) + ' <span class="tema-n">(' + (cont[t.id] || 0) + ((cont[t.id] || 0) === 1 ? ' área' : ' áreas') + ')</span></span></label></div>';
    }).join('');
    lista.querySelectorAll('input').forEach(function (i) {
      i.addEventListener('change', function () { M.setTemaVisivel(Number(i.dataset.tema), i.checked); });
    });
    M.montarLegendaAreas();
  }

  /** O script 06 ainda não rodou (ou a view não está publicada): explica em vez de falhar calado. */
  function areasIndisponiveis() {
    $('toggle-areas').checked = false; $('toggle-areas').disabled = true;
    $('toggle-areas-base').checked = false; $('toggle-areas-base').disabled = true;
    M.setAreasBaseVisiveis(false);
    $('toggle-areas-rotulos').disabled = true;
    $('areas-aviso').hidden = false;
    M.setAreasVisiveis(false);
  }

  // Mantém o rótulo do filtro em dia quando a camada muda.
  NS.aoTrocarIndice = function () {
    if (NS.atualizarRotuloFiltro) NS.atualizarRotuloFiltro();
    if (NS.atualizarStatusFiltro) NS.atualizarStatusFiltro();
    var r = document.querySelector('input[name="indice"][value="' + M.camadaAtiva().id + '"]');
    if (r && !r.checked) r.checked = true;
  };

  // =================== 11. EXPOSIÇÃO ==================================
  NS.painel = {
    ligar: function () { montarSeletorMapaBase(); ligarControlesCamadas(); },
    atualizarDisponibilidade: atualizarDisponibilidade,
    montarTemas: montarTemas, areasIndisponiveis: areasIndisponiveis,
    abrirPainel: abrirPainel, fecharPainel: fecharPainel,
    abrirDashboard: abrirDashboard
  };

})(window.SIGWEB);
