// Teste do endereço na conta Google (20/12/2026): /api/conta acao enderecos, salvarEndereco, apagarEndereco, principalEndereco.
// Firestore de mentira, em memória. Nada sai deste computador.
// Rodar: node montar-worker.mjs ../../worker/index.js /tmp/we.mjs && node teste-servidor.mjs /tmp/we.mjs
const DB = new Map(); let ver = 0;
const base = 'projects/p/databases/(default)/documents/';
const toV = v => { if (v === null || v === undefined) return { nullValue: null }; if (v instanceof Date) return { timestampValue: v.toISOString() }; if (typeof v === 'boolean') return { booleanValue: v }; if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }; if (typeof v === 'string') return { stringValue: v }; if (Array.isArray(v)) return { arrayValue: { values: v.map(toV) } }; return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toV(x)])) } }; };
const fromV = x => 'stringValue' in x ? x.stringValue : 'integerValue' in x ? Number(x.integerValue) : 'doubleValue' in x ? x.doubleValue : 'booleanValue' in x ? x.booleanValue : 'nullValue' in x ? null : 'timestampValue' in x ? x.timestampValue : 'arrayValue' in x ? (x.arrayValue.values || []).map(fromV) : 'mapValue' in x ? Object.fromEntries(Object.entries(x.mapValue.fields || {}).map(([k, y]) => [k, fromV(y)])) : null;
const set = (path, obj) => DB.set(path, { fields: obj, ut: String(++ver) });
const get = (path) => DB.has(path) ? DB.get(path).fields : null;
const res = (st, j) => ({ ok: st < 300, status: st, json: async () => j, text: async () => JSON.stringify(j) });
const enc = (k, d) => ({ name: base + k, fields: Object.fromEntries(Object.entries(d.fields).map(([a, b]) => [a, toV(b)])), updateTime: d.ut });
globalThis.fetch = async (url, op = {}) => {
  const u = String(url); const body = op.body ? JSON.parse(op.body) : null;
  if (u.endsWith(':commit')) {
    for (const w of body.writes) {
      if (w.delete) { DB.delete(w.delete.replace(base, '')); continue; }
      const path = w.update.name.replace(base, ''); const cur = DB.get(path);
      let f = cur && w.updateMask ? { ...cur.fields } : {};
      const nf = Object.fromEntries(Object.entries(w.update.fields || {}).map(([k, v]) => [k, fromV(v)]));
      if (w.updateMask) for (const k of w.updateMask.fieldPaths) f[k] = nf[k]; else f = nf;
      DB.set(path, { fields: f, ut: String(++ver) });
    }
    return res(200, { writeResults: body.writes.map(() => ({})) });
  }
  if (u.includes('/documents/')) {
    const path = decodeURIComponent(u.split('/documents/')[1].split('?')[0]);
    const d = DB.get(path);
    return d ? res(200, enc(path, d)) : res(404, {});
  }
  throw new Error('fetch inesperado ' + u);
};
const W = await import(process.argv[2]);
const env = { FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'p', client_email: 'x@y', private_key: 'k' }) };
let ok = 0, falhas = 0;
const conf = (n, c, x) => { if (c) ok++; else { falhas++; console.log('❌', n, x !== undefined ? JSON.stringify(x) : ''); } };
const api = async (tok, corpo) => { const r = await W.contaClienteApi(new Request('https://x/api/conta', { method: 'POST', headers: { ...(tok ? { Authorization: `Bearer ${tok}` } : {}), 'CF-Connecting-IP': 'ip' + Math.random() }, body: JSON.stringify(corpo) }), env); return { st: r.status, d: await r.json() }; };
const casa = { apelido: 'Casa', campos: { cep: '01310-100', rua: 'Av. Paulista', numero: '1000', bairro: 'Bela Vista', compl: 'ap 12', recebedorNome: 'Mãe', recebedorWhats: '11999999999' }, endereco: 'Av. Paulista, 1000 - Bela Vista (ap 12)', destino: { lat: -23.56, lng: -46.65 } };

let r = await api('', { acao: 'enderecos' });
conf('sem conta: 401', r.st === 401, r);
r = await api('s:func1', { acao: 'enderecos' });
conf('login de e-mail e senha (equipe) não usa', r.st === 401, r);
r = await api('g:ana', { acao: 'enderecos' });
conf('conta nova: lista vazia, sem precisar de loja', r.st === 200 && Array.isArray(r.d.enderecos) && r.d.enderecos.length === 0, r);
r = await api('g:ana', { acao: 'salvarEndereco', endereco: casa });
conf('salvar Casa', r.st === 200 && r.d.enderecos.length === 1, r);
const g = get('contasGoogle/ana');
conf('primeiro endereço vira principal', g.enderecos[0].principal === true, g);
conf('não guarda quem recebe', !JSON.stringify(g).includes('Mãe') && !JSON.stringify(g).includes('11999999999'), g);
conf('CEP só números, pino guardado', g.enderecos[0].campos.cep === '01310100' && g.enderecos[0].destino.lat === -23.56, g.enderecos[0]);
r = await api('g:ana', { acao: 'salvarEndereco', endereco: { apelido: 'Trabalho', campos: { rua: 'Rua Augusta', numero: '50', bairro: 'Consolação' }, destino: { lat: 999, lng: 1 } } });
conf('Trabalho entra sem virar principal', r.st === 200 && r.d.enderecos.find(e => e.apelido === 'Casa').principal && !r.d.enderecos.find(e => e.apelido === 'Trabalho').principal, r.d);
conf('pino inválido fica de fora', r.d.enderecos.find(e => e.apelido === 'Trabalho').destino === null, r.d);
r = await api('g:ana', { acao: 'principalEndereco', apelido: 'Trabalho' });
conf('Tornar principal: só um principal', r.d.enderecos.filter(e => e.principal).map(e => e.apelido).join() === 'Trabalho', r.d);
r = await api('g:ana', { acao: 'salvarEndereco', endereco: { ...casa, campos: { ...casa.campos, numero: '1001' } } });
conf('salvar de novo a Casa troca, sem duplicar', r.d.enderecos.length === 2 && r.d.enderecos.find(e => e.apelido === 'Casa').campos.numero === '1001' && r.d.enderecos.find(e => e.apelido === 'Trabalho').principal, r.d);
r = await api('g:ana', { acao: 'salvarEndereco', principal: true, endereco: { apelido: 'Outro', campos: { rua: 'Rua do Sítio' } } });
conf('salvar como principal', r.d.enderecos.length === 3 && r.d.enderecos.find(e => e.apelido === 'Outro').principal && r.d.enderecos.filter(e => e.principal).length === 1, r.d);
r = await api('g:ana', { acao: 'salvarEndereco', endereco: { apelido: 'Praia', campos: { rua: 'Rua X' } } });
conf('apelido que não existe: recusado', r.st === 400, r);
r = await api('g:ana', { acao: 'salvarEndereco', endereco: { apelido: 'Casa', campos: { rua: '' } } });
conf('sem rua: recusado', r.st === 400, r);
r = await api('g:ana', { acao: 'apagarEndereco', apelido: 'Outro' });
conf('apagar o principal: outro vira principal', r.d.enderecos.length === 2 && r.d.enderecos.filter(e => e.principal).length === 1 && !r.d.enderecos.some(e => e.apelido === 'Outro'), r.d);
r = await api('g:beto', { acao: 'enderecos' });
conf('outra conta não vê os da Ana', r.d.enderecos.length === 0, r.d);
r = await api('g:beto', { acao: 'principalEndereco', apelido: 'Casa' });
conf('tornar principal o que não tem: 404', r.st === 404, r);
// Dados estranhos gravados antes não quebram a leitura
set('contasGoogle/caio', { enderecos: [{ apelido: 'Casa', campos: { rua: 'Rua A' }, principal: true }, { apelido: 'Casa', campos: { rua: 'Rua B' }, principal: true }, { apelido: 'Hack', campos: { rua: 'x' } }, 'lixo'] });
r = await api('g:caio', { acao: 'enderecos' });
conf('lista estranha: um por apelido, um principal', r.d.enderecos.length === 1 && r.d.enderecos[0].campos.rua === 'Rua A' && r.d.enderecos[0].principal, r.d);
r = await api('g:ana', { acao: 'resumo', slug: 'nao-existe' });
conf('resumo continua pedindo a loja', r.st >= 400, r);
console.log(`${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
