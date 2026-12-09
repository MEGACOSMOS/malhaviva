/**
 * Fotografa o bairro de cima e de lado, para ver onde a linha do contorno esconde o gaussian.
 * placa gráfica a sério, como computador e como telemóvel (este com o
 * processador 4 vezes mais lento): diz o tamanho das faces do cubo, quanto
 * tempo levou a fazê-lo, se vem da fotografia assada (scripts/assar-domo.mjs)
 * e se o céu tem fotografia, e fotografa o horizonte. Confere também o domo
 * com os ajustes mexidos (da original) e no modo de poupança (pequeno).
 *
 *     bun scripts/testar-domo.mjs [http://localhost:8000] [--fotos=pasta] [--modo=low|med|high]
 *
 * Por omissão no Baixo; `--modo` escolhe outro nível de qualidade.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const origem = (args.find((a) => a.startsWith('http')) || 'http://localhost:8000').replace(/\/$/, '');
const fotos = (args.find((a) => a.startsWith('--fotos=')) || '').slice(8);
const modo = (args.find((a) => a.startsWith('--modo=')) || '--modo=low').slice(7);
const FACES = { low: 1024, med: 512, high: 1024 };
if (fotos) mkdirSync(fotos, { recursive: true });
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = [
    process.env.CHROME,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
].find((c) => c && existsSync(c));
if (!chrome) { console.error('Chrome não encontrado. Diz onde está com CHROME=caminho.'); process.exit(2); }

const porta = 9300 + Math.floor(Math.random() * 500);
const perfil = mkdtempSync(join(tmpdir(), 'malhaviva-domo-'));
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
// As tarefas longas do arranque (o domo é trabalhado de uma vez, no processador).
const espiao = `try { performance.setResourceTimingBufferSize(100000); } catch (e) {} window.__longas = []; try { new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__longas.push(Math.round(e.duration)))).observe({ type: 'longtask', buffered: true }); } catch (e) {}`;
async function abrir(telemovel) {
    await enviar('Emulation.setDeviceMetricsOverride', telemovel
        ? { width: 412, height: 860, deviceScaleFactor: 2, mobile: true }
        : { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await enviar('Emulation.setUserAgentOverride', {
        userAgent: telemovel
            ? 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36'
            : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
    });
    await enviar('Emulation.setCPUThrottlingRate', { rate: telemovel ? 4 : 1 });
    await enviar('Page.navigate', { url: origem + '/creditos' });
    await dormir(1200);
    await avaliar(`localStorage.setItem('instrucoes', 'vistas'); localStorage.setItem('quality', '${modo}'); 1`);
    await enviar('Page.navigate', { url: origem + '/' });
    await dormir(1500);
    return esperar(aberto, 240);
}
async function foto(nome) {
    await avaliar('window.desenho && window.desenho.acordar(); 1');
    await dormir(6000);
    const r = await enviar('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
    writeFileSync(join(fotos, nome + '.jpg'), Buffer.from(r.result.data, 'base64'));
}
const por = (x, y, z, fx, fy, fz) => avaliar(`(async () => { const pc = await import('playcanvas'); const c = document.querySelector('pc-app').app.root.findByName('camera').script.cameraControls; c._initialY = 1e9; c.recenter(new pc.Vec3(${x},${y},${z}), new pc.Vec3(${fx},${fy},${fz})); return 1; })()`);
await enviar('Page.addScriptToEvaluateOnNewDocument', { source: espiao });
console.log('aberto', await abrir(false));
await dormir(4000);
await por(0, 350, 250, 0, 0, 0);
await foto(modo + '-cima');
await por(-250, 60, 250, 0, 0, 0);
await foto(modo + '-lado');
await sair(0);
