"""Converte as fichas finais (PNG 7016 px) em WebP para a web, com o nome = slug do banco.
   <slug>.webp     3508 px  (ampliar / baixar; texto legível)
   <slug>-m.webp   1800 px  (exibição no painel)
   mini/<slug>.webp  recorte da ilustração, 520 px (cartões da lista)
Uso: python3 -I processar_fichas.py <pasta_fichas> <06_areas_prioritarias_e_sbn.sql> <saida>"""
import sys, re, os, glob, unicodedata, difflib, json
from PIL import Image
pasta, sqlf, out = sys.argv[1:4]
sql = open(sqlf, encoding='utf-8').read()
db = [(int(t), slug, nome.replace("''", "'")) for _, t, slug, nome, _ in
      re.findall(r"^\s*\((\d+), (\d+), '([^']+)', '((?:[^']|'')+)', (\d+),", sql, re.M)]
def norm(s): return unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().lower().strip()
def dec(n): return re.sub(r'#U([0-9a-f]{4})', lambda m: chr(int(m.group(1), 16)), n)
imgs = [(int(f.split('TEMA ')[1][:2]), dec(os.path.basename(f))[len('SBN_Catálogo - '):-4], f)
        for f in glob.glob(os.path.join(pasta, 'TEMA */*.png'))]
mapa, usados = {}, set()
for t, slug, nome in db:
    cands = [x for x in imgs if x[0] == t and x[2] not in usados]
    best = max(cands, key=lambda x: difflib.SequenceMatcher(None, norm(x[1]), norm(nome)).ratio())
    usados.add(best[2]); mapa[slug] = {'tema': t, 'nome_banco': nome, 'nome_ficha': best[1], 'arquivo': best[2]}
assert len(usados) == len(imgs) == len(db) == 43, (len(usados), len(imgs), len(db))
for slug, m in mapa.items():
    im = Image.open(m['arquivo']).convert('RGB'); W, H = im.size
    for w, suf, q in [(3508, '', 80), (1800, '-m', 82)]:
        im.resize((w, round(H * w / W)), Image.LANCZOS).save(os.path.join(out, slug + suf + '.webp'), 'WEBP', quality=q, method=5)
    c = im.crop((int(W * 0.183), int(H * 0.265), int(W * 0.468), int(H * 0.868))); c.thumbnail((520, 520), Image.LANCZOS)
    c.save(os.path.join(out, 'mini', slug + '.webp'), 'WEBP', quality=78, method=5)
    m['arquivo'] = os.path.basename(m['arquivo'])
json.dump(mapa, open(os.path.join(out, '..', '..', 'ferramentas_dados', 'fichas_mapa.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('ok', len(mapa))
