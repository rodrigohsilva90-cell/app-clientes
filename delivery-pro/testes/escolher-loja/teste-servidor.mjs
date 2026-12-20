// Teste do "Escolher a loja" (20/12/2026): /api/minhas-lojas, a lista acessosEquipe e a equipe (adicionar e remover).
// Firestore e logins de mentira, em memória. Nada sai deste computador.
// Rodar: node montar-worker.mjs ../../worker/index.js /tmp/wl.mjs && node teste-servidor.mjs /tmp/wl.mjs
const DB = new Map(); const LOGINS = new Map(); let ver = 0; let leituras = 0;
const base = 'projects/p/databases/(default)/documents/';
const toV = v => { if (v === null || v === undefined) return { nullValue: null }; if (typeof v === 'boolean') return { booleanValue: v }; if (typeof v === 'number') return { integerValue: String(v) }; if (typeof v === 'string') return { stringValue: v }; if (Array.isArray(v)) return { arrayValue: { values: v.map(toV) } }; return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toV(x)])) } }; };
const fromV = x => 'stringValue' in x ? x.stringValue : 'integerValue' in x ? Number(x.integerValue) : 'doubleValue' in x ? x.doubleValue : 'booleanValue' in x ? x.booleanValue : 'nullValue' in x ? null : 'timestampValue' in x ? x.timestampValue : 'arrayValue' in x ? (x.arrayValue.values || []).map(fromV) : 'mapValue' in x ? Object.fromEntries(Object.entries(x.mapValue.fields || {}).map(([k, y]) => [k, fromV(y)])) : null;
const set = (path, obj) => DB.set(path, { fields: obj, ut: String(++ver) });
const get = (path) => DB.has(path) ? DB.get(path).fields : null;
const res = (st, j) => ({ ok: st < 300, status: st, json: async () => j, text: async () => JSON.stringify(j) });
const enc = (k, d) => ({ name: base + k, fields: Object.fromEntries(Object.entries(d.fields).map(([a, b]) => [a, toV(b)])), updateTime: d.ut });
globalThis.fetch = async (url, op = {}) => {
  const u = String(url); const body = op.body ? JSON.parse(op.body) : null;
  if (u.includes('identitytoolkit') && u.endsWith('/accounts')) {
    if ([...LOGINS.values()].includes(body.email)) return res(400, { error: { message: 'EMAIL_EXISTS' } });
    const id = 'u' + (LOGINS.size + 100); LOGINS.set(id, body.email); return res(200, { localId: id });
  }
  if (u.includes('identitytoolkit') && u.endsWith('accounts:lookup')) {
    const ids = body.email ? [...LOGINS.entries()].filter(([, e]) => body.email.includes(e)).map(([id]) => id) : (body.localId || []);
    return res(200, { users: ids.map(id => ({ localId: id, email: LOGINS.get(id) })) });
  }
  if (u.endsWith(':commit')) {
    for (const w of body.writes) {
      if (w.delete) { DB.delete(w.delete.replace(base, '')); continue; }
      const path = w.update.name.replace(base, ''); const cur = DB.get(path);
      if (w.currentDocument && w.currentDocument.exists === false && cur) return res(409, { error: { status: 'ALREADY_EXISTS' } });
      let f = cur && w.updateMask ? { ...cur.fields } : {};
      const nf = Object.fromEntries(Object.entries(w.update.fields || {}).map(([k, v]) => [k, fromV(v)]));
      if (w.updateMask) for (const k of w.updateMask.fieldPaths) f[k] = nf[k]; else f = nf;
      for (const t of w.updateTransforms || []) {
        if (t.appendMissingElements) { const a = Array.isArray(f[t.fieldPath]) ? [...f[t.fieldPath]] : []; t.appendMissingElements.values.map(fromV).forEach(v => { if (!a.includes(v)) a.push(v); }); f[t.fieldPath] = a; }
        if (t.removeAllFromArray) { const tira = t.removeAllFromArray.values.map(fromV); f[t.fieldPath] = (Array.isArray(f[t.fieldPath]) ? f[t.fieldPath] : []).filter(v => !tira.includes(v)); }
        if (t.setToServerValue) f[t.fieldPath] = new Date().toISOString();
        if (t.increment) f[t.fieldPath] = (Number(f[t.fieldPath]) || 0) + fromV(t.increment);
      }
      DB.set(path, { fields: f, ut: String(++ver) });
    }
    return res(200, { writeResults: body.writes.map(() => ({})) });
  }
  if (u.endsWith(':batchGet')) {
    leituras += body.documents.length;
    return res(200, body.documents.map(n => { const k = n.replace(base, ''); const d = DB.get(k); return d ? { found: enc(k, d) } : { missing: n }; }));
  }
  if (u.includes('/documents/')) {
    const path = decodeURIComponent(u.split('/documents/')[1].split('?')[0]);
    leituras++;
    const d = DB.get(path);
    if (d) return res(200, enc(path, d));
    if (path.split('/').length % 2 === 1) return res(200, { documents: [...DB.entries()].filter(([k]) => k.startsWith(path + '/') && k.split('/').length === path.split('/').length + 1).map(([k, x]) => enc(k, x)) });
    return res(404, {});
  }
  throw new Error('fetch inesperado ' + u);
};
const W = await import(process.argv[2]);
const env = { FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'p', client_email: 'x@y', private_key: 'k' }) };
let ok = 0, falhas = 0;
const conf = (n, c, x) => { if (c) ok++; else { falhas++; console.log('❌', n, x !== undefined ? JSON.stringify(x) : ''); } };
const minhas = async (uid) => { const r = await W.minhasLojasApi(new Request('https://x/api/minhas-lojas', { method: 'POST', headers: { Authorization: uid ? `Bearer ${uid}` : '', 'CF-Connecting-IP': 'ip-' + Math.random() }, body: '{}' }), env); return { st: r.status, d: await r.json() }; };
const equipe = async (uid, corpo) => { const r = await W.gerenciarEquipe(new Request('https://x/api/equipe', { method: 'POST', headers: { Authorization: `Bearer ${uid}`, 'CF-Connecting-IP': 'ip-' + Math.random() }, body: JSON.stringify(corpo) }), env); return { st: r.status, d: await r.json() }; };
const slugs = (d) => (d.lojas || []).map(l => l.slug).join(',');

function montar() {
  DB.clear(); LOGINS.clear();
  set('lojas/LA', { nome: 'Pizzaria A', slug: 'pizza-a', donoUid: 'donoA', plano: 'pro' }); set('slugs/pizza-a', { lojaId: 'LA', ativo: true });
  set('lojas/LB', { nome: 'Burguer B', slug: 'burguer-b', donoUid: 'donoB', plano: 'pro' }); set('slugs/burguer-b', { lojaId: 'LB', ativo: true });
  set('lojas/LC', { nome: 'Açaí C', slug: 'acai-c', donoUid: 'donoC', plano: 'pro' });
  set('lojas/LA/equipe/donoA', { papel: 'dono' }); set('usuarios/donoA', { lojaId: 'LA', slug: 'pizza-a', roles: ['balcao', 'cliente'] });
  set('lojas/LB/equipe/donoB', { papel: 'dono' }); set('usuarios/donoB', { lojaId: 'LB', slug: 'burguer-b' });
  set('lojas/LC/equipe/donoC', { papel: 'dono' });
  // Ana: dona da A e balcão na B (cadastrada antes de 20/12: sem a lista acessosEquipe)
  set('lojas/LB/equipe/ana', { papel: 'balcao', nome: 'Ana' }); set('lojas/LA/equipe/ana', { papel: 'dono' }); set('usuarios/ana', { lojaId: 'LA', slug: 'pizza-a', nome: 'Ana', inicio: 'painel' });
  // Beto: motoboy na A e na C
  set('lojas/LA/entregadores/beto01', { nome: 'Beto' }); set('lojas/LC/entregadores/beto01', { nome: 'Beto' }); set('usuarios/beto01', { lojaId: 'LA', slug: 'pizza-a', inicio: 'motoboy', roles: ['motoboy'] });
  // Caio: só cliente (conta Google, sem loja)
  // Duda: suporte vencido na C, balcão na B
  set('lojas/LC/equipe/duda01', { papel: 'dono', suporte: true, suporteAteMs: Date.now() - 1000 }); set('lojas/LB/equipe/duda01', { papel: 'balcao' }); set('usuarios/duda01', { lojaId: 'LB', slug: 'burguer-b' });
}

montar();
let r = await minhas('');
conf('sem login: 401', r.st === 401, r);
r = await minhas('ana');
conf('Ana: duas lojas, a do perfil primeiro', r.st === 200 && slugs(r.d) === 'pizza-a,burguer-b', r.d);
conf('Ana: papéis e telas', r.d.lojas[0].papel === 'dono' && r.d.lojas[0].tela === 'painel' && r.d.lojas[1].papel === 'balcao', r.d);
conf('Ana: lista guardada depois da varredura', JSON.stringify((get('acessosEquipe/ana') || {}).lojas) === JSON.stringify(['LA', 'LB']) && get('acessosEquipe/ana').conferidoEm, get('acessosEquipe/ana'));
conf('resposta não leva lojaId', !('lojaId' in r.d.lojas[0]), r.d.lojas[0]);
leituras = 0; r = await minhas('ana');
conf('Ana de novo: sem varrer todas as lojas', slugs(r.d) === 'pizza-a,burguer-b' && leituras <= 8, { leituras });
r = await minhas('beto01');
conf('Beto: motoboy em duas lojas, abre o app do motoboy', slugs(r.d) === 'pizza-a,acai-c' && r.d.lojas.every(l => l.tela === 'motoboy' && l.papel === 'entregador'), r.d);
r = await minhas('caio');
conf('Caio (só cliente): nenhuma loja, nada gravado no perfil', r.st === 200 && r.d.lojas.length === 0 && !DB.has('usuarios/caio'), r.d);
r = await minhas('duda01');
conf('Duda: suporte vencido não conta', slugs(r.d) === 'burguer-b', r.d);

// Saiu de uma loja por fora (a ficha sumiu): a lista se corrige e o perfil passa a apontar para a que vale
DB.delete('lojas/LA/equipe/ana');
r = await minhas('ana');
conf('Ana sem a A: só a B', slugs(r.d) === 'burguer-b', r.d);
conf('Ana: lista sem a A', JSON.stringify(get('acessosEquipe/ana').lojas) === JSON.stringify(['LB']), get('acessosEquipe/ana'));
conf('Ana: perfil aponta para a B', get('usuarios/ana').lojaId === 'LB' && get('usuarios/ana').slug === 'burguer-b' && get('usuarios/ana').nome === 'Ana', get('usuarios/ana'));

// Equipe: adicionar guarda a loja na lista (sem trocar o perfil de quem já tem loja)
montar();
LOGINS.set('ana', 'ana@x.com');
r = await equipe('donoC', { acao: 'adicionar', lojaId: 'LC', papel: 'garcom', nome: 'Ana', email: 'ana@x.com', senha: '123456' });
conf('adicionar Ana na C', r.st === 201 && r.d.uid === 'ana', r);
conf('adicionar: perfil da Ana continua na A', get('usuarios/ana').lojaId === 'LA', get('usuarios/ana'));
conf('adicionar: C entrou na lista da Ana', (get('acessosEquipe/ana').lojas || []).includes('LC'), get('acessosEquipe/ana'));
r = await minhas('ana');
conf('Ana agora em três lojas (lista antiga sem conferência: varre uma vez)', slugs(r.d) === 'pizza-a,acai-c,burguer-b' && r.d.lojas.find(l => l.slug === 'acai-c').tela === 'garcom', r.d);
r = await equipe('donoB', { acao: 'adicionar', lojaId: 'LB', papel: 'balcao', nome: 'Novo', email: 'novo@x.com', senha: '123456' });
const novo = r.d.uid;
conf('adicionar alguém novo: perfil e lista', r.st === 201 && get(`usuarios/${novo}`).lojaId === 'LB' && JSON.stringify(get(`acessosEquipe/${novo}`).lojas) === '["LB"]', { r, p: get(`usuarios/${novo}`) });
leituras = 0; r = await minhas(novo);
conf('novo: uma loja, sem varrer', slugs(r.d) === 'burguer-b', r.d);

// Remover: quem trabalha em outra loja não fica sem loja
montar();
await minhas('beto01'); // monta a lista do Beto
r = await equipe('donoA', { acao: 'remover', lojaId: 'LA', uid: 'beto01', tipo: 'entregadores' });
conf('remover Beto da A', r.st === 200, r);
conf('remover: perfil do Beto passa para a C (não é apagado)', get('usuarios/beto01') && get('usuarios/beto01').lojaId === 'LC' && get('usuarios/beto01').inicio === 'motoboy', get('usuarios/beto01'));
conf('remover: A saiu da lista do Beto', JSON.stringify(get('acessosEquipe/beto01').lojas) === '["LC"]', get('acessosEquipe/beto01'));
r = await equipe('donoB', { acao: 'remover', lojaId: 'LB', uid: 'duda01', tipo: 'equipe' });
conf('remover Duda (só tinha a B de verdade): perfil apagado como antes', r.st === 200 && !DB.has('usuarios/duda01'), get('usuarios/duda01'));
// Balcão e motoboy na mesma loja: tirar só do balcão não mexe no perfil
montar(); set('lojas/LB/entregadores/duda01', { nome: 'Duda' });
r = await equipe('donoB', { acao: 'remover', lojaId: 'LB', uid: 'duda01', tipo: 'equipe' });
conf('ainda motoboy na B: perfil fica', r.st === 200 && get('usuarios/duda01') && get('usuarios/duda01').lojaId === 'LB', get('usuarios/duda01'));

console.log(`${ok} de ${ok + falhas} ok`);
process.exit(falhas ? 1 : 0);
