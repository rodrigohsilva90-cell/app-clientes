import { readFileSync } from 'node:fs';
const src = readFileSync('/home/claude/app-clientes/delivery-pro/js/repasse.js', 'utf8');
const m = /function diaDigitado[\s\S]*?\n}\n/.exec(src)[0];
const AppState = { lojaDados: { fusoHorario: 'America/Sao_Paulo' } };
const f = new Function('AppState', m + '; return diaDigitado;')(AppState);
const casos = [['', null], ['09/12', '2026-12-09'], ['9/1', '2026-01-09'], ['31/12', '2025-12-31'], ['09/12/2025', '2025-12-09'], ['32/12', false], ['abc', false], ['19/12', '2026-12-19']];
let ok = 0; for (const [e, s] of casos) { const r = f(e); console.log(r === s ? 'ok' : 'XX', JSON.stringify(e), r); if (r === s) ok++; } console.log(ok + '/' + casos.length);
