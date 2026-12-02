/**
 * Assa o domo: a fotografia do céu (public/ceu-olho-de-aguia.jpg) já com o
 * tratamento que o site lhe fazia em cada visita — a cor (AJUSTES_PADRAO em
 * public/ceu-fotografia.mjs) e o chão apagado —, guardada pronta em
 * public/ceu-domo.jpg.
 *
 * O tratamento é feito pelo próprio site, num Chrome à parte, com a mesma
 * função (`tratarFotografia`) e na largura grande: sai exactamente o que o
 * site punha no domo. Fica só por fazer a compressão em JPEG, com as cores
 * inteiras (4:4:4) e na qualidade que se pedir.
 *
 *     bun scripts/assar-domo.mjs [http://localhost:8000] [--qualidade=95]
 *
 * Precisa do site a correr (bun run dev) e de Python com Pillow e numpy. O
 * servidor de testes costuma ir abaixo quando um ficheiro de public/ muda:
 * no fim volta-se a ligá-lo.
 * Sempre que AJUSTES_PADRAO ou o ceu-olho-de-aguia.jpg mudarem, corre-se de
 * novo; o site confere por si se os ajustes guardados são os de fábrica, e
 * só nesse caso usa a fotografia assada (ver public/ceu.mjs).
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const origem = (args.find((a) => a.startsWith('http')) || 'http://localhost:8000').replace(/\/$/, '');
const qualidade = Number((args.find((a) => a.startsWith('--qualidade=')) || '--qualidade=95').slice(12));
const SITE = join(dirname(fileURLToPath(import.meta.url)), '..');
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = [
    process.env.CHROME,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome'
].find((c) => c && existsSync(c));
if (!chrome) { console.error('Chrome não encontrado. Diz onde está com CHROME=caminho.'); process.exit(2); }

const porta = 9300 + Math.floor(Math.random() * 500);
const perfil = mkdtempSync(join(tmpdir(), 'malhaviva-assar-'));
const processo = spawn(chrome, [
    `--remote-debugging-port=${porta}`, `--user-data-dir=${perfil}`, '--headless=new',
    '--no-first-run', '--no-default-browser-check', 'about:blank'
], { stdio: 'ignore' });
// O perfil do Chrome à parte (dezenas a centenas de MB com o bairro) é
// apagado antes de sair: o Chrome tem de fechar primeiro, e no Windows os
// ficheiros dele ficam presos uns instantes.
async function sair(codigo) {
    try { processo.kill(); } catch { /* já saiu */ }
    await new Promise((r) => { if (processo.exitCode !== null) r(); else { processo.once('exit', r); setTimeout(r, 4000); } });
    for (let i = 0; i < 20; i++) {
        try { rmSync(perfil, { recursive: true, force: true }); break; } catch { await new Promise((r) => setTimeout(r, 300)); }
    }
    process.exit(codigo);
}
process.on('uncaughtException', (e) => { console.error(e); sair(1); });

let alvos;
for (let i = 0; i < 60 && !alvos; i++) {
    try { alvos = await (await fetch(`http://127.0.0.1:${porta}/json`)).json(); } catch { await dormir(500); }
}
const ws = new WebSocket(alvos.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => { ws.onopen = r; });
let seq = 0;
const pendentes = new Map();
ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pendentes.has(d.id)) { pendentes.get(d.id)(d); pendentes.delete(d.id); }
};
const enviar = (method, params = {}) => new Promise((r) => { const i = ++seq; pendentes.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await enviar('Page.enable');
// Uma página pequena do próprio site, só para os módulos dele estarem à mão.
await enviar('Page.navigate', { url: origem + '/creditos' });
await dormir(2500);

const r = await enviar('Runtime.evaluate', {
    awaitPromise: true, returnByValue: true, expression: `(async () => {
        const { tratarFotografia, AJUSTES_PADRAO, LARGURA_FINAL } = await import('/ceu-fotografia.mjs?v=' + Date.now());
        const img = new Image();
        img.src = '/ceu-olho-de-aguia.jpg?' + Date.now();
        await img.decode();
        const tela = tratarFotografia(img, AJUSTES_PADRAO, LARGURA_FINAL);
        return tela.toDataURL('image/png');
    })()`
});
const dados = r.result?.result?.value;
if (!dados || !dados.startsWith('data:image/png;base64,')) {
    console.error('O site não devolveu a fotografia tratada:', JSON.stringify(r.result).slice(0, 400));
    await sair(1);
}
// Com --png=caminho fica também uma cópia do que o site fazia, sem perdas.
const png = (args.find((a) => a.startsWith('--png=')) || '').slice(6) || join(perfil, 'domo.png');
writeFileSync(png, Buffer.from(dados.slice(22), 'base64'));

const destino = join(SITE, 'public', 'ceu-domo.jpg');
const py = spawnSync('python', ['-c', `
import sys, numpy as np
from PIL import Image
png, destino, q = sys.argv[1], sys.argv[2], int(sys.argv[3])
ref = Image.open(png).convert('RGB')
ref.save(destino, quality=q, subsampling=0, optimize=True)
a = np.asarray(ref, np.float64); b = np.asarray(Image.open(destino).convert('RGB'), np.float64)
mse = ((a - b) ** 2).mean()
print('%dx%d, qualidade %d: diferença para o que o site fazia %.1f dB (PSNR), maior desvio %d tons' % (
    ref.width, ref.height, q, 10 * np.log10(255 ** 2 / mse), np.abs(a - b).max()))
`, png, destino, String(qualidade)], { encoding: 'utf8' });
process.stdout.write(py.stdout || '');
if (py.status !== 0) { console.error(py.stderr); await sair(1); }
console.log('escrito', destino);
await sair(0);
