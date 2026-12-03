const { chromium } = require('playwright');
const fs = require('fs');
const APP = '/home/user/app-clientes/delivery-pro';
const S = process.argv[2];
const MOBILE = process.argv[3] === 'mobile';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext(MOBILE ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 860 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  if (MOBILE) { const orig = p.click.bind(p); p.click = async (sel, o) => { const dentro = await p.evaluate(s => { const e = document.querySelector(s); return !!(e && e.closest('.pdv-dir') && !e.closest('.pdv-dir.aberta') && !e.closest('.pdv-modal')); }, sel).catch(() => false); if (dentro) { await orig('[data-abrir-gaveta]'); await p.waitForTimeout(250); } return orig(sel, o); }; }
  const erros = []; p.on('pageerror', e => erros.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/ERR_|pdv fila/.test(m.text())) erros.push(m.text()); });
  const api = [];
  await p.route('**/*', async (route) => {
    const u = route.request().url();
    if (u.startsWith('http://app.test/js/')) {
      const f = u.replace('http://app.test/js/', '').split('?')[0];
      let body;
      if (f === 'config.js') body = `export const db={}; export const auth={currentUser:{uid:'op1', getIdToken: async()=>'t'}};
        export function formatarCentavos(c){return 'R$ '+((Number(c)||0)/100).toFixed(2).replace('.',',')}
        export function showToast(m){window.__toasts=(window.__toasts||[]).concat(m)}
        export function esc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c])}`;
      else if (f === 'router.js') body = `export const AppState={slug:'loja',lojaId:'L1',lojaDados:{nome:'Mercadinho Bom',slug:'loja',layoutVitrine:'varejo',frete:{modo:'fixo',fixoCentavos:700}}};`;
      else if (f === 'repasse.js') body = `export function abrirAcertos(){ window.__acertos=true; }`;
      else body = fs.readFileSync(APP + '/js/' + f, 'utf8');
      return route.fulfill({ body, contentType: 'application/javascript' });
    }
    if (u.includes('gstatic.com')) return route.fulfill({ contentType: 'application/javascript', body: `
      let n = 0;
      const ts = (ms) => ({ toMillis: () => ms, toDate: () => new Date(ms) });
      export const Timestamp = { fromMillis: ts, fromDate: d => ts(d.getTime()), now: () => ts(Date.now()) };
      export const serverTimestamp = () => ({ __st: 1 });
      export const collection = (...a) => a.slice(1).join('/');
      export const doc = (...a) => a.length === 1 ? { id: 'novo' + (++n) + 'abcdef', path: a[0] } : { id: a[a.length - 1], path: a.slice(1).join('/') };
      export const query = (c, ...w) => ({ path: c, w });
      export const where = (...x) => x;
      window.__set = []; window.__upd = []; window.__add = [];
      window.__estado = { caixaAberto: true, turnoId: 't9', numeroTurno: 4, fundoTrocoCentavos: 10000 };
      window.__ped = [
        { id: 'ret1', status: 'preparo', tipoEntrega: 'retirada', numeroPedido: 21, clienteNome: 'Ana Souza', clienteWhatsapp: '11911112222', totalCentavos: 3500, formaPagamento: 'dinheiro', itens: [{ nome: 'X', quantidade: 1, unitarioCentavos: 3500 }], pronto: true },
        { id: 'rua1', status: 'entrega', tipoEntrega: 'entrega', numeroPedido: 22, motoboyNome: 'João', totalCentavos: 4000, formaPagamento: 'dinheiro', trocoParaCentavos: 5000 }
      ];
      window.__vendas = [{ id: 'v1', canal: 'balcao', status: 'concluido', numeroPedido: 3, totalCentavos: 1900, formaPagamento: 'pix', itens: [{ produtoId: 'coca', nome: 'Coca', quantidade: 2, unitarioCentavos: 950 }], criadoEm: ts(Date.now()) }];
      export const onSnapshot = (ref, cb) => {
        const path = ref.path || '';
        if (path.endsWith('cardapio_completo')) cb({ exists: () => true, data: () => window.__CARD });
        else if (path.endsWith('publico/estado')) cb({ exists: () => true, data: () => window.__estado });
        else if (ref.w && ref.w[0] && ref.w[0][0] === 'turnoId') cb({ docs: window.__vendas.map(d => ({ id: d.id, data: () => d })) });
        else cb({ docs: window.__ped.map(d => ({ id: d.id, data: () => d })) });
        return () => {};
      };
      export const setDoc = async (ref, d) => { window.__set.push([ref.path, d]); };
      export const updateDoc = async (ref, d) => { window.__upd.push([ref.path, d]); };
      export const addDoc = async (c, d) => { window.__add.push([c, d]); return { id: 'tx' }; };
      export const getDoc = async (ref) => ({ exists: () => true, data: () => (ref.path.endsWith('estado') ? window.__estado : { movimentos: [{ tipo: 'suprimento', valorCentavos: 2000, descricao: 'troco' }] }) });
      export const getDocs = async () => ({ docs: [{ id: 'q1', data: () => ({ status: 'concluido', formaPagamento: 'misto', pagamentos: [{ forma: 'pix', valorCentavos: 2000 }, { forma: 'dinheiro', valorCentavos: 3000 }], totalCentavos: 5000, canal: 'balcao' }) }] });
      export const arrayUnion = (...a) => ({ __au: a });
    `});
    if (u.includes('/api/')) {
      const corpo = route.request().postData(); api.push(u.replace('http://app.test', '') + ' ' + corpo);
      if (u.endsWith('/api/numero')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ numero: 5 + api.filter(x => x.startsWith('/api/numero')).length - 1 }) });
      if (u.endsWith('/api/clientes')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ clientes: [{ nome: 'Maria Lima', whatsapp: '11987654321', ultimoEnderecoTexto: 'Rua das Flores, 10 - Centro' }] }) });
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, acertos: [] }) });
    }
    if (u.includes('images.example')) return route.fulfill({ status: 404, body: '' });
    if (u === 'http://app.test/') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${fs.readFileSync(APP + '/css/styles.css', 'utf8')}</style></head><body><div id="app-root"></div><div id="print-receipt"></div><script type="module">import { abrirPdv } from '/js/pdv.js'; window.__abrir = abrirPdv;</script></body></html>` });
    return route.abort();
  });
  await p.addInitScript(() => {
    window.confirm = () => true;
    window.__prompts = []; window.prompt = (m, d) => { window.__prompts.push(m); return window.__respPrompt.shift() ?? d; }; window.__respPrompt = [];
    window.__CARD = { categorias: [{ id: 'beb', nome: 'Bebidas' }, { id: 'mer', nome: 'Mercearia' }, { id: 'pad', nome: 'Padaria' }, { id: 'rou', nome: 'Roupas' }], produtos: [
      { id: 'coca', categoriaId: 'beb', nome: 'Refrigerante Coca-Cola 2L', precoCentavos: 950, controlarEstoque: true, estoque: 32, codigoBarras: '7891000100103' },
      { id: 'agua', categoriaId: 'beb', nome: 'Água Mineral 500ml', precoCentavos: 300, controlarEstoque: true, estoque: 45, codigo: '015' },
      { id: 'pao', categoriaId: 'pad', nome: 'Pão de Forma', precoCentavos: 790, controlarEstoque: true, estoque: 12 },
      { id: 'oleo', categoriaId: 'mer', nome: 'Óleo de Soja 900ml', precoCentavos: 680, controlarEstoque: true, estoque: 3 },
      { id: 'bisc', categoriaId: 'mer', nome: 'Biscoito Recheado 130g', precoCentavos: 350 },
      { id: 'det', categoriaId: 'mer', nome: 'Detergente Líquido 500ml', precoCentavos: 250, controlarEstoque: true, estoque: 0 },
      { id: 'cam', categoriaId: 'rou', nome: 'Camiseta', precoCentavos: 0, controlarGrade: true, estoqueGrade: { 'P|Preto': 2, 'M|Preto': 0 },
        grupos: [{ tipo: 'tamanho', titulo: 'Tamanho', minimo: 1, maximo: 1, opcoes: [{ nome: 'P', precoCentavos: 4990 }, { nome: 'M', precoCentavos: 4990 }] }, { tipo: 'cor', titulo: 'Cor', minimo: 1, maximo: 1, opcoes: [{ nome: 'Preto', precoCentavos: 0 }] }] }
    ] };
  });
  await p.goto('http://app.test/');
  await p.waitForFunction(() => window.__abrir);
  await p.evaluate(() => { window.__pin = []; window.__est = []; window.__abrir({ papel: 'balcao', nome: 'Rodrigo Silva', pedirPin: async (a) => { window.__pin.push(a); return true; }, apiEstoque: async (c) => { window.__est.push(c); return { ok: true }; } }); });
  await p.waitForTimeout(400);
  const r = {};
  const busca = async (t) => { await p.fill('#pdv-busca', t); await p.press('#pdv-busca', 'Enter'); await p.waitForTimeout(80); };
  r.topo = await p.$eval('.pdv-topo', e => e.innerText.replace(/\s+/g, ' '));
  r.selos = await p.$$eval('.pdv-prod', els => els.map(e => e.querySelector('.pdv-prod-nome').innerText.split('\n')[0] + ':' + ((e.querySelector('.pdv-selo') || {}).className || '-') + (e.disabled ? ':bloq' : '')));
  await busca('3*7891000100103');
  await busca('015');
  await busca('pão');
  await busca('9999999999999');
  r.naoAchou = await p.evaluate(() => window.__toasts.slice(-1)[0]); await p.fill('#pdv-busca', '');
  // camiseta com tamanho/cor
  await p.click('[data-prod="cam"]'); await p.waitForTimeout(150);
  await p.click('.pdv-opcao[data-g="0"][data-o="1"]'); r.semEstoqueM = await p.$eval('[data-aviso-var]', e => e.textContent);
  await p.click('.pdv-opcao[data-g="0"][data-o="0"]'); await p.click('.pdv-opcao[data-g="1"][data-o="0"]');
  await p.keyboard.press('F4'); await p.waitForTimeout(150);
  // óleo: só 3 em estoque
  await busca('4*óleo'); r.limiteOleo = await p.evaluate(() => window.__toasts.slice(-1)[0]);
  r.itens = await p.$$eval('.pdv-item', els => els.map(e => e.innerText.replace(/\s+/g, ' ')));
  r.totalAntes = await p.textContent('[data-total]');
  if (MOBILE) { r.larguraCedo = await p.evaluate(() => [...document.querySelectorAll('.pdv-topo, .pdv-busca, .pdv-busca *, .pdv-grade, .pdv-prod, .pdv-barra, .pdv-barra *')].filter(e => e.getBoundingClientRect().right > window.innerWidth + 1).map(e => e.className || e.tagName)); await p.screenshot({ path: S + '/pdv-cel.png' }); await p.click('[data-abrir-gaveta]'); await p.waitForTimeout(300); }
  await p.evaluate(() => { window.__respPrompt = ['10%']; }); await p.click('[data-desconto]'); await p.waitForTimeout(150);
  r.pinDesconto = await p.evaluate(() => window.__pin.slice());
  r.total = await p.textContent('[data-total]');
  await p.screenshot({ path: S + (MOBILE ? '/pdv-cel-recibo.png' : '/pdv-desk.png') });
  // pagamento misto: F4, 2 (pix) 20, Enter, 1 (dinheiro) 200, Enter
  await p.keyboard.press('F4'); await p.waitForTimeout(150);
  if (!MOBILE) await p.screenshot({ path: S + '/pdv-pag.png' });
  await p.keyboard.press('2'); await p.keyboard.type('20'); await p.keyboard.press('Enter'); await p.waitForTimeout(80);
  r.faltaDepoisPix = await p.$eval('[data-falta]', e => e.innerText);
  await p.keyboard.press('1'); await p.keyboard.type('200'); r.trocoTela = await p.$eval('[data-troco]', e => e.innerText);
  await p.keyboard.press('Enter'); await p.waitForTimeout(500);
  r.concluida = await p.$eval('.pdv-ok', e => e.innerText.replace(/\s+/g, ' ')).catch(e => 'ERRO ' + e.message);
  if (!MOBILE) await p.screenshot({ path: S + '/pdv-ok.png' });
  r.gravado = await p.evaluate(() => { const [path, d] = window.__set[0] || []; return d && { path, numero: d.numeroPedido, status: d.status, forma: d.formaPagamento, pag: d.pagamentos, sub: d.subtotalCentavos, desc: d.descontoCentavos, total: d.totalCentavos, turno: d.turnoId, entregue: Boolean(d.entregueEm), origem: d.origem }; });
  r.baixa = await p.evaluate(() => window.__est.map(e => e.acao + ':' + e.itens.map(i => i.produtoId + 'x' + i.quantidade).join(',')));
  await p.keyboard.press('F9'); await p.waitForTimeout(300);
  r.recibo = await p.evaluate(() => { const f = document.getElementById('pdv-iframe-recibo'); return f && f.srcdoc.includes('RECIBO NÃO FISCAL') && f.srcdoc.includes('Pedido #5') && f.srcdoc.includes('Troco'); });
  await p.keyboard.press('Enter'); await p.waitForTimeout(150);
  r.reciboVazio = await p.$eval('[data-itens]', e => e.innerText);
  // telefone / entrega com autocompletar
  if (MOBILE) { await p.click('[data-abrir-gaveta]'); await p.waitForTimeout(300); }
  await p.click('[data-modo="telefone"]');
  await p.fill('[data-c="tel"]', '98765'); await p.waitForTimeout(400);
  await p.fill('[data-c="tel"]', '987654'); await p.waitForTimeout(100);
  await p.click('[data-cli="0"]');
  await p.click('[data-tipo="entrega"]');
  r.form = await p.evaluate(() => ({ nome: document.querySelector('[data-c="nome"]').value, end: document.querySelector('[data-c="endereco"]').value, frete: document.querySelector('[data-c="frete"]').value }));
  await p.fill('[data-c="obs"]', 'portão azul');
  await busca('015');
  r.totalTel = await p.textContent('[data-total]');
  await p.keyboard.press('F4'); await p.waitForTimeout(500);
  r.tel = await p.evaluate(() => { const d = window.__set[1] && window.__set[1][1]; return d && { status: d.status, tipo: d.tipoEntrega, end: d.enderecoTexto, frete: d.freteCentavos, total: d.totalCentavos, obs: d.observacao, nome: d.clienteNome, tel: d.clienteWhatsapp, forma: d.formaPagamento, origem: d.origem }; });
  await p.keyboard.press('Enter'); await p.waitForTimeout(100);
  await p.click('[data-modo="balcao"]');
  // sem internet
  await ctx.setOffline(true); await p.waitForTimeout(200);
  await busca('015'); await p.keyboard.press('F4'); await p.waitForTimeout(100); await p.keyboard.press('Enter'); await p.waitForTimeout(400);
  r.offline = { rede: await p.textContent('[data-rede]'), tela: await p.$eval('.pdv-ok', e => e.innerText.replace(/\s+/g, ' ')).catch(() => '?'), gravados: await p.evaluate(() => window.__set.length) };
  await p.keyboard.press('Enter');
  await ctx.setOffline(false); await p.waitForTimeout(800);
  r.online = { rede: await p.textContent('[data-rede]'), gravados: await p.evaluate(() => window.__set.length), conf: await p.evaluate(() => window.__set[2] && window.__set[2][1].numeroPedido) };
  // gaveta delivery: cobrar retirada, estornar venda
  r.badge = await p.textContent('[data-qtd-delivery]');
  await p.click('[data-delivery]'); await p.waitForTimeout(150);
  if (!MOBILE) await p.screenshot({ path: S + '/pdv-delivery.png' });
  await p.click('[data-cobrar="ret1"]'); await p.waitForTimeout(150);
  await p.keyboard.press('Enter'); await p.waitForTimeout(300);
  r.cobrou = await p.evaluate(() => { const u = window.__upd.find(x => x[0].endsWith('ret1')); return u && { status: u[1].status, forma: u[1].formaPagamento, pag: u[1].pagamentos }; });
  await p.keyboard.press('Enter'); await p.waitForTimeout(100);
  await p.click('[data-delivery]'); await p.waitForTimeout(150);
  await p.click('[data-estornar="v1"]'); await p.waitForTimeout(150);
  r.reintegrarMarcado = await p.$eval('[data-reintegrar]', e => e.checked);
  await p.fill('[data-motivo]', 'cliente desistiu'); await p.click('.pdv-modal [data-ok]'); await p.waitForTimeout(200);
  r.estorno = await p.evaluate(() => ({ upd: (window.__upd.find(x => x[0].endsWith('v1')) || [])[1]?.status, devolver: window.__est.filter(e => e.acao === 'devolver').map(e => e.pedidoId), pin: window.__pin.slice(-1)[0] }));
  // ESC fecha modais; F8 abre sangria/suprimento
  await p.keyboard.press('Escape'); await p.keyboard.press('F8'); await p.waitForTimeout(150);
  r.f8 = await p.evaluate(() => [...document.querySelectorAll('.gc-overlay h3')].map(h => h.textContent).slice(-1)[0]);
  await p.evaluate(() => document.querySelector('.gc-overlay [data-fechar]').click());
  if (MOBILE) {
    await busca('015');
    await p.screenshot({ path: S + '/pdv-cel.png' });
    await p.click('[data-abrir-gaveta]'); await p.waitForTimeout(400);
    await p.screenshot({ path: S + '/pdv-cel-recibo.png' });
    r.larguraOk = await p.evaluate(() => [...document.querySelectorAll('.pdv-topo, .pdv-busca, .pdv-busca *, .pdv-grade, .pdv-prod, .pdv-barra, .pdv-barra *')].filter(e => e.getBoundingClientRect().right > window.innerWidth + 1).map(e => e.className || e.tagName));
  }
  r.api = api.map(a => a.slice(0, 60));
  r.erros = erros;
  console.log(JSON.stringify(r, null, 1));
  await b.close();
})();
