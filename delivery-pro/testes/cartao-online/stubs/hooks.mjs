import { pathToFileURL } from 'node:url';
const base = pathToFileURL(process.cwd() + '/stubs/').href;
export async function resolve(spec, ctx, next) {
  if (spec.startsWith('https://www.gstatic.com/')) return { url: base + 'gstatic.mjs?u=' + encodeURIComponent(spec), shortCircuit: true };
  if (ctx.parentURL && ctx.parentURL.includes('/delivery-pro/js/')) {
    if (spec === './config.js') return { url: base + 'config.mjs', shortCircuit: true };
    if (spec === './router.js') return { url: base + 'router.mjs', shortCircuit: true };
  }
  return next(spec, ctx);
}
export async function load(url, ctx, next) {
  if (url.startsWith(base + 'gstatic.mjs')) {
    const alvo = decodeURIComponent(new URL(url).searchParams.get('u'));
    const fs = await import('node:fs'); const path = await import('node:path');
    const raiz = process.env.RAIZ + '/js';
    const nomes = new Set();
    for (const f of fs.readdirSync(raiz)) { const s = fs.readFileSync(path.join(raiz, f), 'utf8'); for (const m of s.matchAll(/import\s*\{([^}]+)\}\s*from\s*'([^']+)'/g)) if (m[2] === alvo) m[1].split(',').map(x => x.trim().split(/\s+as\s+/)[0]).filter(Boolean).forEach(n => nomes.add(n)); }
    const src = [...nomes].map(n => `export const ${n} = function (...a) { if (globalThis.__fb && globalThis.__fb.${n}) return new.target ? new globalThis.__fb.${n}(...a) : globalThis.__fb.${n}(...a); return { exists: () => false, data: () => ({}), docs: [] }; };`).join('\n');
    return { format: 'module', source: src, shortCircuit: true };
  }
  return next(url, ctx);
}
