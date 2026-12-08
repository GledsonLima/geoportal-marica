/* =====================================================================
   mapa-relatorio.js — mapa de localização do relatório (v3.6.0)

   Gera uma imagem do local analisado com TODAS as camadas ligadas no
   momento (mapa base, grade de risco com a camada/filtro/opacidade atuais,
   áreas prioritárias, camadas auxiliares, arquivo carregado), mais o local
   em destaque, escala gráfica, seta do norte e créditos do mapa base.

   Como funciona
   * Um segundo mapa OpenLayers, fora da tela, com tamanho fixo. Ele usa as
     MESMAS fontes (dados já baixados, nada é buscado de novo além dos tiles
     do mapa base para o novo enquadramento) e os MESMOS estilos — por isso o
     resultado é idêntico ao que se vê, sem mexer no mapa principal.
   * Quando o mapa termina de desenhar ("rendercomplete"), os canvas de cada
     camada são combinados num único canvas (técnica do exemplo "Export Map"
     do OpenLayers) e os elementos cartográficos são desenhados por cima.
   * Os tiles são pedidos com crossOrigin "anonymous": um provedor sem CORS
     não "contamina" o canvas — o tile apenas não aparece.
   ===================================================================== */
(function (NS) {
  'use strict';

  var M = NS.mapa, esc = NS.esc;
  var LARG = 960, ALT = 600;     // tamanho do mapa em px de tela
  var PR = 2;                    // densidade: a imagem final tem 1920 × 1200 px
  var FONTE = '"Segoe UI", Arial, sans-serif';

  // ---------------------------------------------------------------- camadas
  /** Camadas visíveis do mapa principal, achatando grupos, na ordem de desenho. */
  function camadasVisiveis() {
    var out = [];
    function percorre(col, opPai) {
      col.forEach(function (l) {
        if (!l.getVisible()) return;
        var op = opPai * l.getOpacity();
        if (l instanceof ol.layer.Group) { percorre(l.getLayers(), op); return; }
        out.push({ l: l, op: op, z: l.getZIndex() || 0, ordem: out.length });
      });
    }
    percorre(M.map.getLayers(), 1);
    return out;
  }

  /** Clona uma camada compartilhando fonte e estilo (uma camada não pode estar em dois mapas). */
  function clonar(c, ignorar) {
    var l = c.l;
    if (ignorar.indexOf(l) >= 0 || l.get('interna')) return null;
    var base = { source: l.getSource(), opacity: c.op, zIndex: c.z };
    if (l instanceof ol.layer.Tile) return new ol.layer.Tile(base);
    if (l instanceof ol.layer.VectorImage || l instanceof ol.layer.Vector) {
      base.style = l.getStyle();
      base.declutter = typeof l.getDeclutter === 'function' ? l.getDeclutter() : false;
      return l instanceof ol.layer.VectorImage ? new ol.layer.VectorImage(base) : new ol.layer.Vector(base);
    }
    return null;
  }

  // ------------------------------------------------------- destaque do local
  var DESTAQUE = [
    new ol.style.Style({ stroke: new ol.style.Stroke({ color: 'rgba(255,255,255,0.95)', width: 7 }) }),
    new ol.style.Style({
      stroke: new ol.style.Stroke({ color: '#bc1f28', width: 3, lineDash: [12, 7] }),
      fill: new ol.style.Fill({ color: 'rgba(188,31,40,0.08)' }),
      image: new ol.style.Circle({ radius: 9, fill: new ol.style.Fill({ color: '#bc1f28' }),
        stroke: new ol.style.Stroke({ color: '#ffffff', width: 3 }) })
    })
  ];

  // ------------------------------------------------- elementos cartográficos
  /** Escala gráfica "redonda" (1-2-5 × 10ⁿ m) com no máximo ~22% da largura. */
  function escala(ctx, res, centro) {
    var mpp = ol.proj.getPointResolution('EPSG:3857', res, centro, 'm');     // metros reais por px de tela
    var alvo = mpp * LARG * 0.22, pot = Math.pow(10, Math.floor(Math.log10(alvo))), passo = pot;
    [1, 2, 5, 10].forEach(function (f) { if (f * pot <= alvo) passo = f * pot; });
    var px = passo / mpp, x = 18, y = ALT - 24, h = 7, txt = passo >= 1000 ? NS.num(passo / 1000, passo % 1000 ? 1 : 0) + ' km' : passo + ' m';
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    caixa(ctx, x - 8, y - 26, px + 16 + 4, 40, 6); ctx.fill();
    // barra alternada em 2 segmentos
    ctx.fillStyle = '#1e2a38'; ctx.fillRect(x, y, px / 2, h);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(x + px / 2, y, px / 2, h);
    ctx.strokeStyle = '#1e2a38'; ctx.lineWidth = 1.2; ctx.strokeRect(x, y, px, h);
    ctx.fillStyle = '#1e2a38'; ctx.font = '600 12px ' + FONTE; ctx.textBaseline = 'bottom';
    ctx.textAlign = 'left'; ctx.fillText('0', x - 3, y - 3);
    ctx.textAlign = 'right'; ctx.fillText(txt, x + px + 4, y - 3);
    ctx.restore();
    return { metros: passo, texto: txt };
  }

  function norte(ctx) {
    var cx = LARG - 34, cy = 40;
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.beginPath(); ctx.arc(cx, cy + 2, 24, 0, 2 * Math.PI); ctx.fill();
    ctx.strokeStyle = 'rgba(30,42,56,0.25)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx, cy - 15); ctx.lineTo(cx + 8, cy + 10); ctx.lineTo(cx, cy + 5); ctx.closePath();
    ctx.fillStyle = '#bc1f28'; ctx.fill();
    ctx.beginPath(); ctx.moveTo(cx, cy - 15); ctx.lineTo(cx - 8, cy + 10); ctx.lineTo(cx, cy + 5); ctx.closePath();
    ctx.fillStyle = '#1e2a38'; ctx.fill();
    ctx.font = '700 11px ' + FONTE; ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillStyle = '#1e2a38';
    ctx.fillText('N', cx, cy + 12);
    ctx.restore();
  }

  function creditos(ctx, texto) {
    if (!texto) return;
    ctx.save();
    ctx.font = '10px ' + FONTE;
    var w = Math.min(LARG * 0.62, ctx.measureText(texto).width + 12);
    ctx.fillStyle = 'rgba(255,255,255,0.82)'; ctx.fillRect(LARG - w, ALT - 16, w, 16);
    ctx.fillStyle = '#3d4b59'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    var t = texto;
    while (ctx.measureText(t).width > w - 12 && t.length > 10) t = t.slice(0, -2);
    ctx.fillText(t === texto ? t : t + '…', LARG - 6, ALT - 8);
    ctx.restore();
  }

  function caixa(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  /** Créditos do mapa base atual em texto simples (sem HTML). */
  function creditosBase() {
    var d = M.BASEMAPS.filter(function (b) { return b.id === M.baseAtual(); })[0];
    if (!d) return '';
    var div = document.createElement('div'); div.innerHTML = String(d.attributions || '');
    return 'Mapa base: ' + d.nome + ' · ' + div.textContent.replace(/\s+/g, ' ').trim();
  }

  // ---------------------------------------------------------------- legenda
  function itemLeg(simbolo, txt) { return '<li>' + simbolo + '<span>' + esc(txt) + '</span></li>'; }
  function simArea(fundo, borda, extra) {
    return '<i class="ml-area" style="background:' + esc(fundo) + ';border-color:' + esc(borda) + (extra || '') + '"></i>';
  }
  function simLinha(cor, tipo, w) { return '<i class="ml-linha" style="border-top:' + (w || 2) + 'px ' + (tipo || 'solid') + ' ' + esc(cor) + '"></i>'; }

  /** Legenda só do que está ligado (e, no zoneamento, só das zonas que aparecem no enquadramento). */
  function legenda(extent) {
    var g = [];
    // Só entra na legenda o que aparece no recorte do mapa
    var noRecorte = function (src) { return src.getFeaturesInExtent(extent).length > 0; };
    // local analisado
    g.push({ t: 'Local analisado', itens: [itemLeg(simLinha('#bc1f28', 'dashed', 3), 'Ponto ou área do relatório')] });
    if (M.hexLayer.getVisible()) {
      var cam = M.camadaAtiva();
      g.push({ t: cam.nome || cam.curto, itens: cam.classes.map(function (c, i) {
        return itemLeg(simArea(M.corDaClasse(cam, i), 'rgba(0,0,0,.15)'), c.label);
      }) });
    }
    var areas = [];
    if (M.areasBaseLayer.getVisible() && noRecorte(M.areasSource)) areas.push(itemLeg(simLinha('#2d3a46', 'solid', 2), 'Áreas prioritárias para adaptação'));
    if (M.areasLayer.getVisible()) {
      var presentes = {};
      M.areasSource.getFeaturesInExtent(extent).forEach(function (f) {
        (f.get('temas') || []).forEach(function (t) { presentes[t] = true; });
      });
      M.temas().forEach(function (t) {
        if (M.temasVisiveis.has(t.id) && presentes[t.id]) areas.push(itemLeg(simLinha(t.cor, 'solid', 4), t.nome_curto || t.nome));
      });
    }
    if (areas.length) g.push({ t: 'Áreas prioritárias', itens: areas });

    var aux = [];
    if (M.distritosLayer.getVisible() && noRecorte(M.distritosSource)) aux.push(itemLeg(simLinha('#1e2a38', 'solid', 2), 'Limite distrital'));
    var A = NS.aux && NS.aux.camadas;
    if (A) {
      var vis = function (id) { return A[id].layer.getVisible() && noRecorte(A[id].source); };
      if (vis('bairros')) aux.push(itemLeg(simLinha('#6d5d8a', 'dashed', 2), 'Limite de bairro'));
      if (vis('unidades_conservacao')) {
        aux.push(itemLeg(simLinha('#14632f', 'solid', 3), 'UC — proteção integral'));
        aux.push(itemLeg(simLinha('#4d9a2a', 'dashed', 3), 'UC — uso sustentável'));
      }
      if (vis('corpos_hidricos')) aux.push(itemLeg(simArea('rgba(116,169,207,.6)', '#3a7fb5'), 'Corpo hídrico'));
      if (A.zoneamento.layer.getVisible()) {
        var vistas = {};
        A.zoneamento.source.getFeaturesInExtent(extent).forEach(function (f) { vistas[f.get('sigla')] = f.get('zona'); });
        Object.keys(vistas).sort().forEach(function (s) {
          aux.push(itemLeg(simArea(NS.aux.cor(s) + '99', NS.aux.cor(s)), s + ' — ' + vistas[s]));
        });
      }
      if (vis('zoneamento_viario')) aux.push(itemLeg(simLinha('#474747', 'solid', 3), 'Hierarquia viária (LC 400/2025)'));
      if (vis('zoneamento_pontos')) aux.push(itemLeg('<i class="ml-ponto" style="background:#0868ac"></i>', 'Interesse pesqueiro/indígena'));
    }
    if (M.uploadedLayer.getVisible() && noRecorte(M.uploadedSource)) {
      aux.push(itemLeg(simArea('rgba(255,0,208,.15)', '#ff00d0'), 'Arquivo carregado'));
    }
    if (aux.length) g.push({ t: 'Referências', itens: aux });

    return '<div class="ml-legenda">' + g.map(function (x) {
      return '<div class="ml-grupo"><b>' + esc(x.t) + '</b><ul>' + x.itens.join('') + '</ul></div>';
    }).join('') + '</div>';
  }

  // ------------------------------------------------------------------ gerar
  /**
   * @param {ol.Feature} feature  local analisado (EPSG:3857)
   * @returns {Promise<{imagem: string, legenda: string, escala: string, creditos: string, avisos: string[]}>}
   */
  function gerar(feature) {
    return new Promise(function (resolve, reject) {
      var alvo = document.createElement('div');
      // Fora da tela, mas com tamanho real (o OpenLayers precisa medir o elemento)
      alvo.style.cssText = 'position:fixed;left:-10000px;top:0;width:' + LARG + 'px;height:' + ALT + 'px;';
      document.body.appendChild(alvo);

      var ignorar = [];
      if (NS.desenho && NS.desenho._camadasInternas) ignorar = NS.desenho._camadasInternas();
      var camadas = camadasVisiveis().map(function (c) { return clonar(c, ignorar); }).filter(Boolean);
      var destaque = new ol.layer.Vector({
        source: new ol.source.Vector({ features: [feature.clone()] }), style: DESTAQUE, zIndex: 999
      });
      camadas.push(destaque);

      var geom = feature.getGeometry(), ext = geom.getExtent().slice();
      // Ponto: janela de ~800 m; área: a geometria + 30% de folga em volta (contexto)
      if (geom.getType() === 'Point' || ol.extent.getWidth(ext) < 300) {
        var c = ol.extent.getCenter(ext); ext = [c[0] - 550, c[1] - 380, c[0] + 550, c[1] + 380];
      } else {
        ext = ol.extent.buffer(ext, Math.max(ol.extent.getWidth(ext), ol.extent.getHeight(ext)) * 0.3);
      }

      var mapa = new ol.Map({
        target: alvo, layers: camadas, controls: [], interactions: [], pixelRatio: PR,
        view: new ol.View({ projection: 'EPSG:3857' })
      });
      mapa.getView().fit(ext, { size: [LARG, ALT], maxZoom: 17 });

      var fim = false;
      var limite = setTimeout(function () { compor(true); }, 15000);   // tiles lentos: segue com o que houver
      mapa.once('rendercomplete', function () { compor(false); });

      function compor(porTempo) {
        if (fim) return; fim = true; clearTimeout(limite);
        try {
          var cv = document.createElement('canvas');
          cv.width = LARG * PR; cv.height = ALT * PR;
          var ctx = cv.getContext('2d');
          ctx.fillStyle = '#eef1f3'; ctx.fillRect(0, 0, cv.width, cv.height);
          Array.prototype.forEach.call(alvo.querySelectorAll('.ol-layer canvas, canvas.ol-layer'), function (c) {
            if (!c.width) return;
            var op = c.parentNode.style.opacity || c.style.opacity;
            ctx.globalAlpha = op === '' ? 1 : Number(op);
            var m = c.style.transform
              ? c.style.transform.match(/^matrix\(([^(]*)\)$/)[1].split(',').map(Number)
              : [parseFloat(c.style.width) / c.width, 0, 0, parseFloat(c.style.height) / c.height, 0, 0];
            // a matriz leva px do canvas da camada para px de TELA; ×PR para a imagem final
            ctx.setTransform(m[0] * PR, m[1] * PR, m[2] * PR, m[3] * PR, m[4] * PR, m[5] * PR);
            var bg = c.parentNode.style.backgroundColor;
            if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, c.width, c.height); }
            ctx.drawImage(c, 0, 0);
          });
          ctx.globalAlpha = 1;
          ctx.setTransform(PR, 0, 0, PR, 0, 0);
          var view = mapa.getView();
          var esc_ = escala(ctx, view.getResolution(), view.getCenter());
          norte(ctx);
          var cred = creditosBase();
          creditos(ctx, cred);
          ctx.strokeStyle = 'rgba(30,42,56,0.35)'; ctx.lineWidth = 1; ctx.strokeRect(0.5, 0.5, LARG - 1, ALT - 1);

          var extFinal = view.calculateExtent([LARG, ALT]);
          var ll = ol.proj.toLonLat(view.getCenter());
          var out = {
            imagem: cv.toDataURL('image/jpeg', 0.88),
            legenda: legenda(extFinal),
            escala: esc_.texto,
            creditos: cred,
            centro: ll,
            avisos: porTempo ? ['O mapa base demorou a responder; alguns tiles podem não aparecer.'] : []
          };
          resolve(out);
        } catch (e) {
          reject(e);
        } finally {
          mapa.setTarget(null);
          alvo.remove();
        }
      }
    });
  }

  /** HTML do bloco "Mapa de localização" (painel e arquivo exportado). */
  function blocoHTML(m, titulo) {
    if (!m) return '';
    var c = m.centro;
    return '<section class="rel-bloco rel-mapa" aria-label="Mapa de localização">' +
      '<h4>Mapa de localização</h4>' +
      '<div class="ml-grade">' +
        '<figure class="ml-figura"><img src="' + m.imagem + '" alt="Mapa de localização de ' + esc(titulo || 'local analisado') +
          ' com as camadas ligadas no portal" width="' + LARG + '" height="' + ALT + '"></figure>' +
        m.legenda +
      '</div>' +
      '<p class="ml-rodape">Centro do mapa: ' + NS.num(c[1], 5) + ', ' + NS.num(c[0], 5) + ' (graus, WGS 84) · ' +
        'Projeção de exibição: Web Mercator (EPSG:3857) — as medidas do relatório são geodésicas. ' +
        (m.avisos.length ? esc(m.avisos.join(' ')) : '') + '</p>' +
    '</section>';
  }

  NS.mapaRelatorio = { gerar: gerar, blocoHTML: blocoHTML, LARG: LARG, ALT: ALT };

})(window.SIGWEB);
