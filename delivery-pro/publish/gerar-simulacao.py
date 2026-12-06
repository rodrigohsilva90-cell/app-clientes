# Gera delivery-pro/simulacao-guia-de-lojas.html: o Guia com lojas de exemplo num arquivo só, que abre sem internet.
# Como rodar (de qualquer pasta):  python3 delivery-pro/publish/gerar-simulacao.py
# Usa o código real do app (js/guia-dados.js + js/guia.js + css). Não é publicado no site.
import os, re
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..') + '/'
ler = lambda f: open(R + f, encoding='utf-8').read()
css = ler('css/design-tokens.css') + '\n' + ler('css/styles.css')
tirar = lambda s: re.sub(r'^import .*?;\n', '', s, flags=re.M).replace('export ', '')
dados = tirar(ler('js/guia-dados.js'))
guia = tirar(ler('js/guia.js')).replace("new URLSearchParams(location.search).has('simulacao')", 'true')
apoio = '''const auth = { currentUser: null };
function esc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function formatarCentavos(c){return 'R$ '+((Number(c)||0)/100).toFixed(2).replace('.',',');}
function showToast(m,d=3000){const t=document.getElementById('toast-container');const e=document.createElement('div');e.className='toast';e.textContent=m;t.appendChild(e);setTimeout(()=>e.remove(),d);}
'''
apelidos = 'const normal = normalizar, longe = entregaLonge; // nomes usados em guia.js (import ... as ...)\n'
html = f'''<!DOCTYPE html>
<html lang="pt-BR" data-theme="light"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Simulação do Guia de Lojas — Delivery Pro</title>
<style>{css}</style></head>
<body><main id="app-root" class="app-container"></main>
<div id="toast-container" class="toast-container" aria-live="polite"></div>
<script>
{apoio}
{dados}
{apelidos}
{guia}
renderizarGuia(document.getElementById('app-root'));
</script></body></html>'''
open(R + 'simulacao-guia-de-lojas.html', 'w', encoding='utf-8').write(html)
print('Simulação gerada:', R + 'simulacao-guia-de-lojas.html')
