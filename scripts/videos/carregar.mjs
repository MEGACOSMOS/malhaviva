/**
 * Carregar versões de vídeo para a nuvem (Cloudflare R2, balde
 * malhaviva-videos), de qualquer tamanho.
 *
 * O `wrangler r2 object put` não passa dos 300 MiB, e o 1440p de uma rota tem
 * 600. Por isso arranca-se no computador um trabalhador pequeno
 * (scripts/videos/envio/), com o balde verdadeiro ligado, e o ficheiro vai em
 * partes de 50 MiB (multipart). No fim confere-se cada um: o tamanho e a
 * ETag que a nuvem diz têm de ser os do ficheiro do computador (numa
 * multipart, a ETag é o MD5 dos MD5 das partes, seguido de -N). Um ficheiro
 * que já lá está igual não se volta a mandar.
 *
 * Só com o OK de quem manda no site: a nuvem é o que os visitantes vêem.
 * E nunca por cima de um ficheiro que o site já serviu (ver o AGENTS.md):
 * os novos vão para uma pasta nova.
 *
 *   CLOUDFLARE_ACCOUNT_ID=<conta> node scripts/videos/carregar.mjs <pasta-na-nuvem/> <pasta ou ficheiros .mp4>
 *
 * Com o node, não com o bun (com o bun o wrangler fica parado em
 * "Establishing remote connection"). O número da conta vê-se com
 * `node node_modules/wrangler/bin/wrangler.js whoami`. Depois:
 *   bun scripts/videos/verificar.mjs --nuvem <pasta-na-nuvem/> <a mesma pasta>
 */
import { spawn } from 'node:child_process';
import { readdirSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(AQUI, '..', '..');
const PORTA = 8790;
const BASE = `http://127.0.0.1:${PORTA}`;
const PARTE = 50 * 1024 * 1024;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

const [prefixo, ...resto] = process.argv.slice(2);
if (prefixo === undefined || !resto.length) {
    console.error('Uso: CLOUDFLARE_ACCOUNT_ID=<conta> node scripts/videos/carregar.mjs <pasta-na-nuvem/> <pasta ou ficheiros .mp4>');
    process.exit(2);
}
if (prefixo && !prefixo.endsWith('/')) {
    console.error('A pasta na nuvem acaba em "/" (por exemplo versoes-2026-11/), ou é "" para a raiz.');
    process.exit(2);
}
if (!process.env.CLOUDFLARE_ACCOUNT_ID) {
    console.error('Falta CLOUDFLARE_ACCOUNT_ID (vê-se com: node node_modules/wrangler/bin/wrangler.js whoami).');
    process.exit(2);
}
const ficheiros = resto.flatMap((a) => statSync(a).isDirectory()
    ? readdirSync(a).filter((f) => f.endsWith('.mp4')).sort().map((f) => join(a, f))
    : [a]);

function md5s(fn) {
    const tamanho = statSync(fn).size;
    const fd = openSync(fn, 'r');
    const partes = [];
    try {
        for (let o = 0; o < tamanho; o += PARTE) {
            const b = Buffer.alloc(Math.min(PARTE, tamanho - o));
            readSync(fd, b, 0, b.length, o);
            partes.push(createHash('md5').update(b).digest());
        }
    } finally { closeSync(fd); }
    return `"${createHash('md5').update(Buffer.concat(partes)).digest('hex')}-${partes.length}"`;
}

const q = (chave, extra = '') => `?key=${encodeURIComponent(chave)}${extra}`;

async function carregar(fn, chave) {
    const tamanho = statSync(fn).size;
    const n = Math.ceil(tamanho / PARTE);
    const { uploadId } = await (await fetch(`${BASE}/criar${q(chave)}`, { method: 'POST' })).json();
    const id = `&id=${encodeURIComponent(uploadId)}`;
    const partes = [];
    const fd = openSync(fn, 'r');
    try {
        for (let i = 0; i < n; i++) {
            const b = Buffer.alloc(Math.min(PARTE, tamanho - i * PARTE));
            readSync(fd, b, 0, b.length, i * PARTE);
            let feita = null;
            for (let tentativa = 1; !feita; tentativa++) {
                try {
                    const r = await fetch(`${BASE}/parte${q(chave, `${id}&n=${i + 1}`)}`, { method: 'PUT', body: b });
                    if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
                    feita = await r.json();
                    if (feita.bytes !== b.length) throw new Error(`${feita.bytes} bytes em vez de ${b.length}`);
                } catch (e) {
                    feita = null;
                    if (tentativa >= 4) throw e;
                    console.log(`    parte ${i + 1}: falhou (${e.message}), outra vez`);
                    await dormir(2000 * tentativa);
                }
            }
            partes.push({ partNumber: feita.partNumber, etag: feita.etag });
        }
        return await (await fetch(`${BASE}/acabar${q(chave, id)}`, { method: 'POST', body: JSON.stringify(partes) })).json();
    } catch (e) {
        await fetch(`${BASE}/abortar${q(chave, id)}`, { method: 'POST' }).catch(() => {});
        throw e;
    } finally { closeSync(fd); }
}

// O trabalhador, no computador, com o balde verdadeiro.
const trabalhador = spawn(process.execPath, [join(RAIZ, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), 'dev',
    '--config', join(AQUI, 'envio', 'wrangler.toml'), '--port', String(PORTA), '--ip', '127.0.0.1'],
    { cwd: join(AQUI, 'envio'), env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
let saidaDoTrabalhador = '';
trabalhador.stdout.on('data', (d) => { saidaDoTrabalhador += d; });
trabalhador.stderr.on('data', (d) => { saidaDoTrabalhador += d; });
const parar = () => { try { trabalhador.kill(); } catch { /* já parou */ } };
process.on('exit', parar);

let pronto = false;
for (let i = 0; i < 90 && !pronto; i++) {
    await dormir(2000);
    try { pronto = (await fetch(`${BASE}/ver${q('_')}`)).ok; } catch { /* ainda a arrancar */ }
    if (/ERROR/.test(saidaDoTrabalhador)) break;
}
if (!pronto) {
    console.error('O trabalhador não arrancou:\n' + saidaDoTrabalhador.slice(-2000));
    process.exit(1);
}

let falhas = 0;
for (const fn of ficheiros) {
    const chave = prefixo + basename(fn);
    const tamanho = statSync(fn).size;
    const esperada = md5s(fn);
    const la = await (await fetch(`${BASE}/ver${q(chave)}`)).json();
    if (la && la.size === tamanho && la.etag === esperada) {
        console.log(`já lá está igual: ${chave}`);
        continue;
    }
    const t0 = Date.now();
    try {
        const fim = await carregar(fn, chave);
        const igual = fim.size === tamanho && fim.etag === esperada;
        if (!igual) falhas++;
        console.log(`${igual ? 'ok   ' : 'FALHA'} ${chave}  ${(tamanho / 1e6).toFixed(1)} MB em ${((Date.now() - t0) / 1000).toFixed(0)} s` +
            (igual ? '' : `  (na nuvem ${fim.size} bytes ${fim.etag}, esperado ${tamanho} ${esperada})`));
    } catch (e) {
        falhas++;
        console.log(`FALHA ${chave}: ${e.message}`);
    }
}
parar();
console.log(falhas ? `\n${falhas} ficheiros falharam` : '\nTodos na nuvem, iguais aos do computador.');
process.exit(falhas ? 1 : 0);
