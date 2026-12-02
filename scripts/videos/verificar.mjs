/**
 * As versões de um vídeo, lidas como o site as lê.
 *
 * Usa o leitor de índices do próprio site (public/indice-mp4.mjs) — o mesmo
 * que a qualidade automática usa para saber onde estão as imagens-chave e
 * que bytes descarregar de antemão — e confere o que tem de estar certo
 * para a troca de qualidade ser instantânea:
 *
 *   - o índice (moov) está no princípio do ficheiro;
 *   - há uma imagem-chave a cada 2 segundos, no máximo;
 *   - o filme acaba no fim do ficheiro (nada cortado);
 *   - todas as versões de um mesmo vídeo duram o mesmo.
 *
 * Ficheiros no computador:
 *   bun scripts/videos/verificar.mjs <pasta ou ficheiros .mp4>
 *
 * Depois de os carregar para a nuvem, cada um tem de ser byte a byte o do
 * computador (tamanho, ETag, os primeiros 64 KB e 64 KB do meio, tipo
 * video/mp4, CORS) e o índice tem de se ler pela internet, como no navegador:
 *   bun scripts/videos/verificar.mjs --nuvem <pasta-na-nuvem/> <pasta ou ficheiros>
 *   (a pasta na nuvem pode ser vazia: --nuvem "" para a raiz)
 */
import { readdirSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, basename, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { criarIndice, lerIndice } = await import(pathToFileURL(join(RAIZ, 'public', 'indice-mp4.mjs')).href);
const BASE = 'https://pub-0a409b596f304409941ca1f88f3b593b.r2.dev/';
const PARTE = 50 * 1024 * 1024; // as partes que scripts/videos/envio/enviar.mjs usa

const args = process.argv.slice(2);
let prefixo = null;
if (args[0] === '--nuvem') {
    prefixo = args[1];
    args.splice(0, 2);
}
const ficheiros = args.flatMap((a) => statSync(a).isDirectory()
    ? readdirSync(a).filter((f) => f.endsWith('.mp4')).sort().map((f) => join(a, f))
    : [a]);
if (!ficheiros.length) {
    console.error('Uso: bun scripts/videos/verificar.mjs [--nuvem pasta/] <pasta ou ficheiros .mp4>');
    process.exit(2);
}

function bytes(fn, inicio, n) {
    const fd = openSync(fn, 'r');
    const b = Buffer.alloc(n);
    const lidos = readSync(fd, b, 0, n, inicio);
    closeSync(fd);
    return b.subarray(0, lidos);
}

function moovLocal(fn) {
    const tamanho = statSync(fn).size;
    let o = 0;
    const topo = [];
    let moov = null;
    while (o + 8 <= tamanho) {
        const h = bytes(fn, o, 16);
        let t = h.readUInt32BE(0);
        const tipo = h.toString('latin1', 4, 8);
        if (t === 1) t = Number(h.readBigUInt64BE(8));
        if (t === 0) t = tamanho - o;
        if (t < 8) break;
        topo.push(tipo);
        if (tipo === 'moov') moov = { o, t };
        o += t;
    }
    if (!moov) throw new Error('sem índice (moov)');
    const b = bytes(fn, moov.o, moov.t);
    return criarIndice(new DataView(b.buffer, b.byteOffset, b.byteLength), moov.o, moov.t);
}

function etags(fn) {
    const tamanho = statSync(fn).size;
    const inteiro = createHash('md5');
    const partes = [];
    for (let o = 0; o < tamanho; o += PARTE) {
        const b = bytes(fn, o, Math.min(PARTE, tamanho - o));
        inteiro.update(b);
        partes.push(createHash('md5').update(b).digest());
    }
    return [inteiro.digest('hex'), createHash('md5').update(Buffer.concat(partes)).digest('hex') + '-' + partes.length];
}

let falhas = 0;
const duracoes = new Map(); // nome do vídeo -> fim da última imagem-chave + resto, por versão
for (const fn of ficheiros) {
    const nome = basename(fn);
    const tamanho = statSync(fn).size;
    const problemas = [];
    let ind = null;
    let url = null;
    try {
        if (prefixo === null) {
            ind = moovLocal(fn);
        } else {
            url = BASE + prefixo + encodeURIComponent(nome);
            const h = await fetch(url, { method: 'HEAD' });
            const etag = (h.headers.get('etag') || '').replace(/"/g, '');
            if (!h.ok) problemas.push('HTTP ' + h.status);
            if (+h.headers.get('content-length') !== tamanho) problemas.push(`tamanho ${h.headers.get('content-length')} != ${tamanho}`);
            if (!etags(fn).includes(etag)) problemas.push('ETag ' + etag + ' não bate');
            if (h.headers.get('content-type') !== 'video/mp4') problemas.push('tipo ' + h.headers.get('content-type'));
            if (h.headers.get('access-control-allow-origin') !== '*') problemas.push('sem CORS');
            for (const inicio of [0, Math.floor(tamanho / 2)]) {
                const r = await fetch(url, { headers: { Range: `bytes=${inicio}-${inicio + 65535}` } });
                const remoto = Buffer.from(await r.arrayBuffer());
                if (r.status !== 206 || !remoto.equals(bytes(fn, inicio, 65536))) problemas.push(`bytes em ${inicio} diferentes`);
            }
            ind = await lerIndice(url);
        }
    } catch (e) {
        problemas.push('índice ilegível: ' + e.message);
    }
    let resumo = '';
    if (ind) {
        const c = ind.chaves;
        let maior = 0;
        for (let i = 1; i < c.length; i++) maior = Math.max(maior, c[i] - c[i - 1]);
        if (ind.moov.inicio > 1024) problemas.push('índice no fim do ficheiro (sem +faststart)');
        if (maior > 2.001) problemas.push(`imagens-chave a ${maior.toFixed(2)} s`);
        if (ind.fimDoFilme !== tamanho) problemas.push('o filme não acaba no fim do ficheiro');
        resumo = `${c.length} imagens-chave, a no máximo ${maior.toFixed(2)} s`;
        const video = nome.replace(/_\d+p\.mp4$/, '');
        if (!duracoes.has(video)) duracoes.set(video, []);
        duracoes.get(video).push([nome, c[c.length - 1]]);
    }
    if (problemas.length) falhas++;
    console.log(`${problemas.length ? 'FALHA' : 'ok   '} ${nome.padEnd(34)} ${(tamanho / 1e6).toFixed(1).padStart(7)} MB  ${resumo}${problemas.length ? '  <- ' + problemas.join('; ') : ''}`);
}
// As versões de um mesmo vídeo começam e acabam juntas: a última imagem-chave
// de cada uma cai no mesmo sítio, a menos de 2 s (as de cena podem variar).
for (const [video, lista] of duracoes) {
    const ts = lista.map(([, t]) => t);
    if (Math.max(...ts) - Math.min(...ts) > 2.01) {
        falhas++;
        console.log(`FALHA ${video}: as versões não acabam no mesmo sítio (${lista.map(([n, t]) => `${n} ${t.toFixed(1)} s`).join(', ')})`);
    }
}
console.log(falhas ? `\n${falhas} com problemas` : `\nTudo certo${prefixo !== null ? ': na nuvem, igual ao computador' : ''}.`);
process.exit(falhas ? 1 : 0);
