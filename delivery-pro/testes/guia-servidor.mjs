// Testes do servidor do Guia de Lojas (/api/guia): quem aparece, taxa, aberto/fechado, selos, segurança.
// Como rodar (na pasta delivery-pro):  node testes/guia-servidor.mjs
// Não precisa de internet nem de Firebase: usa um banco de mentira na memória e testa o código de worker/index.js.
import fs from 'fs';
const W = fs.readFileSync(process.argv[2] || new URL('../worker/index.js', import.meta.url), 'utf8');
const ini = W.indexOf('const GUIA_CATEGORIAS'); const fim = W.indexOf('\n}\n', W.indexOf('async function guiaDeLojas')) + 3;
const bloco = W.slice(ini, fim);
const db = {};
const fsMock = { ler: async (c) => db[c] ? JSON.parse(JSON.stringify(db[c])) : null, atualizar: async (c, d) => { db[c] = { ...(db[c] || {}), ...d }; },
  listar: async (col) => Object.entries(db).filter(([k]) => k.startsWith(col + '/') && k.split('/').length === 2).map(([k, v]) => ({ id: k.split('/')[1], ...v })) };
let papelAtual = 'dono', lancado = false, uidToken = null;
const extrair = (nome) => { const i = W.indexOf(nome); return W.slice(i, W.indexOf('\n}\n', i) + 3); };
const extra = new Function(W.slice(W.indexOf('const DIAS = '), W.indexOf('\n', W.indexOf('const DIAS = '))) + '\nconst DIA_INGLES = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };\n' + extrair('function agoraNoFuso') + extrair('function ofertaDoDia') + 'return { ofertaDoDia, DIAS, agoraNoFuso };')();
const ctx = {
  ofertaDoDia: extra.ofertaDoDia,
  ErroPedido: class extends Error { constructor(m, s = 400) { super(m); this.status = s; } },
  jsonResponse: (d, s = 200) => ({ s, d }),
  usuarioDaEquipe: async (_r, _e, _l, papeis) => { if (!papeis.includes(papelAtual)) throw new ctx.ErroPedido('Sem permissão', 403); return { fs: fsMock, uid: 'u1' }; },
  configSaasPublica: async () => ({ guiaLancado: lancado }),
  verificarTokenFirebase: async (t) => { if (!uidToken) throw new Error('x'); return { sub: uidToken }; },
  firestore: async () => fsMock, dentroDoLimite: () => true,
  statusAssinatura: (l) => ({ ativa: l.plano !== 'bloqueada' }),
  situacaoLoja: (l, e) => e && e.pausada ? { aberta: false, texto: 'Pausada no momento' } : { aberta: true, texto: 'Aberto' },
  modoOperacaoAtual: () => 'ambos', coordsValidas: (c) => c && Number.isFinite(c.lat), distanciaRetaKm: () => 1, FATOR_RUAS: 1.35,
  calcularFrete: (l, d) => l.frete ? (l.frete.raio < 2 ? { configurado: true, fora: true, distanciaKm: 3 } : { configurado: true, freteCentavos: 500, distanciaKm: 1.4 }) : { configurado: false }
};
const f = new Function(...Object.keys(ctx), bloco + '\nreturn { guiaDeLojas, limpar: () => { guiaCache = { lista: null, expira: 0 }; guiaCacheTodas = { lista: null, expira: 0 }; } };')(...Object.values(ctx));
const req = (method, corpo, token) => ({ method, headers: { get: (h) => h === 'Authorization' ? (token ? 'Bearer ' + token : '') : null }, json: async () => corpo });
const env = { FIREBASE_SERVICE_ACCOUNT: '{"project_id":"p"}', MASTER_UIDS: 'M1' };
const U = (q = '') => new URL('https://x/api/guia' + q);
let passou = 0, falhou = 0;
const ok = (c, m) => { console.log(c ? '✔' : '✘ FALHOU', m); if (c) passou++; else { falhou++; process.exitCode = 1; } };
db['lojas/A'] = { nome: 'Farma+', slug: 'farma', guia: { aparecer: true, categoria: 'farmacia', produtosNaBusca: true }, localizacao: { lat: 1, lng: 1 }, frete: { raio: 5 }, avaliacoesSoma: 14, avaliacoesQtd: 3, whatsapp: '119999', chavePix: 'segredo' };
db['slugs/farma'] = { ativo: true, lojaId: 'A' };
db['lojas/A/publico/cardapio_completo'] = { produtos: [{ nome: 'Dipirona', precoCentavos: 900 }, { nome: 'Velho', precoCentavos: 100, excluido: true }] };
db['lojas/B'] = { nome: 'Pizza', slug: 'pizza', guia: { aparecer: false } }; db['slugs/pizza'] = { ativo: true, lojaId: 'B' };
db['lojas/C'] = { nome: 'Longe', slug: 'longe', guia: { aparecer: true, categoria: 'pizzaria', produtosNaBusca: false }, frete: { raio: 1 }, localizacao: { lat: 1, lng: 1 } }; db['slugs/longe'] = { ativo: true, lojaId: 'C' };
db['lojas/D'] = { nome: 'Bloq', slug: 'bloq', plano: 'bloqueada', guia: { aparecer: true } }; db['slugs/bloq'] = { ativo: true, lojaId: 'D' };
db['lojas/E'] = { nome: 'Demo', slug: 'demo1', demo: true, guia: { aparecer: true } }; db['slugs/demo1'] = { ativo: true, lojaId: 'E' };

let r = await f.guiaDeLojas(req('GET'), env, U());
ok(r.d.lancado === false && r.d.lojas.length === 0, 'antes do lançamento: cliente não vê nada');
uidToken = 'X9'; r = await f.guiaDeLojas(req('GET', null, 't'), env, U()); ok(r.d.lojas.length === 0, 'logado comum também não vê');
uidToken = 'M1'; r = await f.guiaDeLojas(req('GET', null, 't'), env, U('?lat=-23.5&lng=-46.6'));
ok(r.d.lojas.length === 2, 'Master vê prévia (só lojas que ligaram, ativas, sem demo)');
const a = r.d.lojas.find(l => l.slug === 'farma'), c = r.d.lojas.find(l => l.slug === 'longe');
ok(a.nota === 4.7 && a.freteCentavos === 500 && a.entrega === 'ok' && a.produtos.length === 1, 'nota, frete e produtos (sem excluído)');
ok(c.entrega === 'fora' && c.freteCentavos === undefined && c.produtos.length === 0, 'loja longe: fora e sem produtos na busca');
const txt = JSON.stringify(r.d); ok(!txt.includes('segredo') && !txt.includes('119999') && !txt.includes('"lat"'), 'não vaza Pix, WhatsApp nem localização da loja');
uidToken = null; lancado = true; f.limpar();
r = await f.guiaDeLojas(req('GET'), env, U()); ok(r.d.lancado === true && r.d.lojas.length === 2 && r.d.lojas[0].distanciaKm === undefined, 'lançado: todos veem; sem endereço não mostra distância');
papelAtual = 'balcao'; r = await f.guiaDeLojas(req('POST', { acao: 'config', lojaId: 'B', aparecer: true }), env, U()); ok(r.s === 403, 'balcão não liga o guia');
papelAtual = 'dono'; r = await f.guiaDeLojas(req('POST', { acao: 'config', lojaId: 'B', aparecer: true, categoria: 'pizzaria', produtosNaBusca: true }), env, U());
ok(r.s === 200 && db['lojas/B'].guia.aparecer === true, 'dono liga a loja');
r = await f.guiaDeLojas(req('GET'), env, U()); ok(r.d.lojas.length === 3, 'loja nova aparece na hora');
r = await f.guiaDeLojas(req('POST', { acao: 'config', lojaId: 'B', aparecer: true, categoria: 'hackeado' }), env, U()); ok(db['lojas/B'].guia.categoria === 'outros', 'categoria inválida vira outros');
// Simulação do Master: todas as lojas
f.limpar(); lancado = false; uidToken = 'X9';
r = await f.guiaDeLojas(req('GET', null, 't'), env, U('?todas=1')); ok(r.d.lojas.length === 0, 'todas=1: não-Master não recebe nada');
uidToken = 'M1'; r = await f.guiaDeLojas(req('GET', null, 't'), env, U('?todas=1'));
const nomes = r.d.lojas.map(l => l.slug).sort().join(',');
ok(nomes === 'bloq,demo1,farma,longe,pizza', 'Master recebe todas as lojas criadas: ' + nomes);
const bq = r.d.lojas.find(l => l.slug === 'bloq'), fa = r.d.lojas.find(l => l.slug === 'farma');
ok(bq.real && bq.inativa && bq.categoria === null, 'loja vencida marcada');
ok(fa.freteExemplo === true && fa.freteCentavos === 500 && !fa.noGuia, 'taxa de exemplo a ~1 km');
ok(!JSON.stringify(r.d).includes('segredo') && !JSON.stringify(r.d).includes('"lat"'), 'mesmo na simulação não vaza Pix nem localização');
r = await f.guiaDeLojas(req('GET', null, 't'), env, U()); ok(r.d.lojas.every(l => !l.real) && r.d.lojas.length === 3, 'lista normal continua só com as que ligaram');

// ---- Selos (promos) ----
const hoje = extra.DIAS[extra.agoraNoFuso('America/Sao_Paulo', new Date()).dia];
const outro = extra.DIAS[(extra.DIAS.indexOf(hoje) + 3) % 7];
f.limpar(); lancado = true; uidToken = null;
db['lojas/A'].fidelidade = { ativo: true }; db['lojas/A'].frete = { raio: 5, gratisAcimaCentavos: 5000 };
db['lojas/A/publico/cardapio_completo'] = { produtos: [{ nome: 'Dipirona', precoCentavos: 900, oferta: { dias: [hoje], precoCentavos: 700 } }] };
db['lojas/C'].frete = { raio: 1, gratisAcimaCentavos: 4990 }; db['lojas/C'].fidelidade = { ativo: true };
db['lojas/C/publico/cardapio_completo'] = { produtos: [{ nome: 'Pizza', precoCentavos: 5000, oferta: { dias: [outro], precoCentavos: 4000 } }] };
r = await f.guiaDeLojas(req('GET'), env, U('?lat=-23.5&lng=-46.6'));
let A = r.d.lojas.find(l => l.slug === 'farma'), C = r.d.lojas.find(l => l.slug === 'longe');
console.log(JSON.stringify(A.promos), JSON.stringify(C.promos), C.produtos.length);
ok(A.promos.length === 2 && A.promos[0].rotulo === 'Ofertas hoje' && A.promos[1].rotulo === 'Grátis acima R$ 50', 'no máximo 2 selos, na ordem: oferta, depois entrega grátis');
ok(C.promos.length === 1 && C.promos[0].tipo === 'fidelidade', 'oferta de outro dia e entrega grátis fora da área NÃO aparecem');
ok(C.produtos.length === 0, 'loja sem "produtos na busca" continua sem produtos (só o selo usa o cardápio)');
f.limpar(); r = await f.guiaDeLojas(req('GET'), env, U());
C = r.d.lojas.find(l => l.slug === 'longe');
ok(C.promos.some(p => p.rotulo === 'Grátis acima R$ 49,90'), 'sem endereço: mostra entrega grátis acima (centavos certos)');
db['lojas/A/publico/cardapio_completo'].produtos[0].oferta.precoCentavos = 1000; f.limpar();
r = await f.guiaDeLojas(req('GET'), env, U('?lat=-23.5&lng=-46.6')); A = r.d.lojas.find(l => l.slug === 'farma');
ok(!A.promos.some(p => p.tipo === 'oferta'), 'oferta com preço maior que o normal não vira selo');
ok(!JSON.stringify(r.d).includes('oferta":{'), 'dados da oferta não vazam na resposta');

// ---- Loja fechada e erro interno ----
f.limpar(); db['lojas/A/publico/estado'] = { pausada: true };
r = await f.guiaDeLojas(req('GET'), env, U('?lat=-23.5&lng=-46.6')); A = r.d.lojas.find(l => l.slug === 'farma');
ok(A.aberta === false && A.situacao === 'Pausada no momento', 'loja fechada vem com aberta=false e o motivo (situacao)');
delete db['lojas/A/publico/estado'];
f.limpar(); const listarOriginal = fsMock.listar; fsMock.listar = async () => { throw new Error('banco fora do ar'); };
const erroAntes = console.error; console.error = () => {};
r = await f.guiaDeLojas(req('GET'), env, U());
console.error = erroAntes; fsMock.listar = listarOriginal;
ok(r.s === 500 && typeof r.d.erro === 'string' && !r.d.erro.includes('banco'), 'erro interno: responde 500 com mensagem simples (sem detalhe técnico)');
r = await f.guiaDeLojas(req('GET'), env, U('?lat=abc&lng=999'));
ok(r.s === 200 && r.d.lojas.every(l => l.distanciaKm === undefined), 'endereço inválido é ignorado (sem distância, sem erro)');

console.log(`\nServidor do Guia: ${passou} passaram, ${falhou} falharam.`);
