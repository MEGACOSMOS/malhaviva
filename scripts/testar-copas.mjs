/**
 * Prova das árvores no Baixo: perto em manchas, ao longe em malha (as copas
 * da malha original, ver scripts/malha/9_copas_ao_longe.py), num Chrome à
 * parte com a placa gráfica a sério, como computador e como telemóvel.
 *
 *     bun scripts/testar-copas.mjs [http://localhost:8000] [--fotos=pasta]
 *
 * Confere que as 14 copas chegam, que não há erros, e fotografa o bairro de
 * longe e de perto com e sem as copas.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const origem = (args.find((a) => a.startsWith('http')) || 'http://localhost:8000').replace(/\/$/, '');
const fotos = (args.find((a) => a.startsWith('--fotos=')) || '').slice(8);
if (fotos) mkdirSync(fotos, { recursive: true });
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = [
    process.env.CHROME,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
].find((c) => c && existsSync(c));
if (!chrome) { console.error('Chrome não encontrado. Diz onde está com CHROME=caminho.'); process.exit(2); }

const porta = 9300 + Math.floor(Math.random() * 500);
const perfil = mkdtempSync(join(tmpdir(), 'malhaviva-copas-'));
const processo = spawn(chrome, [
    `--remote-debugging-port=${porta}`, `--user-data-dir=${perfil}`,
    '--headless=new', '--use-angle=d3d11', '--ignore-gpu-blocklist',
    '--no-first-run', '--no-default-browser-check', '--window-size=1300,900',
    'about:blank'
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
const erros = [];
ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pendentes.has(d.id)) { pendentes.get(d.id)(d); pendentes.delete(d.id); return; }
    if (d.method === 'Runtime.exceptionThrown') erros.push('EXC ' + JSON.stringify(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails).slice(0, 400));
    if (d.method === 'Runtime.consoleAPICalled' && (d.params.type === 'error' || d.params.type === 'warning')) {
        erros.push(d.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 400));
    }
};
const enviar = (method, params = {}) => new Promise((r) => { const i = ++seq; pendentes.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const avaliar = async (expressao) => {
    const r = await enviar('Runtime.evaluate', { expression: expressao, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) return 'ERRO: ' + JSON.stringify(r.result.exceptionDetails.exception?.description).slice(0, 300);
    return r.result?.result?.value;
};
await enviar('Runtime.enable');
await enviar('Page.enable');

async function esperar(expressao, segundos) {
    for (let i = 0; i < segundos * 2; i++) {
        if (await avaliar(expressao) === true) return true;
        await dormir(500);
    }
    return false;
}
const aberto = `(() => { const o = document.getElementById('loading-overlay'); return !!o && o.classList.contains('hidden') && !!document.querySelector('pc-app')?.app; })()`;
const copas = `(() => { const b = window.bairroMalha; return b ? b.raiz.find((e) => e.name.startsWith('copas_')) : []; })()`;
async function abrir(telemovel) {
    await enviar('Emulation.setDeviceMetricsOverride', telemovel
        ? { width: 412, height: 860, deviceScaleFactor: 2, mobile: true }
        : { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await enviar('Emulation.setUserAgentOverride', {
        userAgent: telemovel
            ? 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36'
            : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
    });
    await enviar('Page.navigate', { url: origem + '/creditos' });
    await dormir(1200);
    await avaliar(`localStorage.setItem('instrucoes', 'vistas'); localStorage.setItem('quality', 'low'); 1`);
    await enviar('Page.navigate', { url: origem + '/' });
    await dormir(1500);
    if (!await esperar(aberto, 240)) return false;
    return esperar(`${copas}.length === 14`, 120);
}
const por = (x, y, z, fx, fy, fz) => avaliar(`(async () => { const pc = await import('playcanvas'); const c = document.querySelector('pc-app').app.root.findByName('camera').script.cameraControls; c._initialY = 1e9; c.recenter(new pc.Vec3(${x},${y},${z}), new pc.Vec3(${fx},${fy},${fz})); return 1; })()`);
const mostrarCopas = (sim) => avaliar(`${copas}.forEach((e) => { e.enabled = ${sim}; }); 1`);
async function foto(nome) {
    await avaliar('window.desenho && window.desenho.acordar(); 1');
    await dormir(2500);
    if (!fotos) return;
    const r = await enviar('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
    writeFileSync(join(fotos, nome + '.jpg'), Buffer.from(r.result.data, 'base64'));
}

let tudoOk = true;
const dizer = (ok, texto) => { if (!ok) tudoOk = false; console.log((ok ? 'ok   ' : 'MAL  ') + texto); };

for (const telemovel of [false, true]) {
    const aparelho = telemovel ? 'telemovel' : 'computador';
    const veio = await abrir(telemovel);
    dizer(veio, `${aparelho}: Baixo aberto e as 14 copas em malha chegaram`);
    if (!veio) continue;
    dizer(await avaliar('window.actualQuality') === 'low', `${aparelho}: está no Baixo`);
    // De longe: o bairro inteiro.
    await por(-144.27, 63.28, 129.01, 0, 0, 0);
    await foto(`${aparelho}-longe-com-copas`);
    await mostrarCopas(false);
    await foto(`${aparelho}-longe-sem-copas`);
    await mostrarCopas(true);
    // De perto: as árvores em manchas, as copas em malha não se pintam.
    await por(-30, 18, 30, 0, 0, 0);
    await foto(`${aparelho}-perto-com-copas`);
    await mostrarCopas(false);
    await foto(`${aparelho}-perto-sem-copas`);
    await mostrarCopas(true);
}
dizer(erros.length === 0, 'sem erros nem avisos na consola' + (erros.length ? ':\n     ' + erros.slice(0, 8).join('\n     ') : ''));
console.log(tudoOk ? '\nTudo certo.' : '\nHá coisas por acertar.');
await sair(tudoOk ? 0 : 1);
