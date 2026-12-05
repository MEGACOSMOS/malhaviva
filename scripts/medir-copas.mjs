/**
 * Mede o que custam as árvores no Baixo: as manchas (perto) e as copas em
 * malha (ao longe), num Chrome à parte com a placa gráfica a sério.
 *
 * Em alguns pontos de vista desenha o bairro muitas vezes seguidas, à
 * espera que a placa acabe cada lote, e diz quantos milissegundos leva cada
 * imagem: com tudo, sem as manchas das árvores, sem as copas em malha e sem
 * nenhuma delas. A diferença é o que cada uma custa.
 *
 *     bun scripts/medir-copas.mjs [http://localhost:8000] [--telemovel] [--dpr=3] [--fotos=pasta]
 *
 * `--dpr` multiplica os píxeis do ecrã: com mais píxeis pesa o que se pinta,
 * como numa placa gráfica fraca.
 *
 * Nunca correr contra o site publicado: conta visitas nas estatísticas.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const origem = (args.find((a) => a.startsWith('http')) || 'http://localhost:8000').replace(/\/$/, '');
if (!/localhost|127\.0\.0\.1/.test(origem)) { console.error('Só contra o site local.'); process.exit(2); }
const telemovel = args.includes('--telemovel');
const dpr = Number((args.find((a) => a.startsWith('--dpr=')) || '').slice(6)) || 0;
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
const perfil = mkdtempSync(join(tmpdir(), 'malhaviva-medir-copas-'));
const processo = spawn(chrome, [
    `--remote-debugging-port=${porta}`, `--user-data-dir=${perfil}`,
    '--headless=new', '--use-angle=d3d11', '--ignore-gpu-blocklist',
    '--disable-gpu-vsync', '--disable-frame-rate-limit',
    '--no-first-run', '--no-default-browser-check', '--window-size=1300,900',
    'about:blank'
], { stdio: 'ignore' });
async function sair(codigo) {
    try { processo.kill(); } catch { /* já saiu */ }
    await new Promise((r) => { if (processo.exitCode !== null) r(); else { processo.once('exit', r); setTimeout(r, 4000); } });
    for (let i = 0; i < 20; i++) {
        try { rmSync(perfil, { recursive: true, force: true }); break; } catch { await dormir(300); }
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
    if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') {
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
const copas = `(() => { const b = window.bairroMalha; return b && b.raiz ? b.raiz.find((e) => e.name.startsWith('copas_')) : []; })()`;
const manchas = `document.querySelector('pc-app').app.root.findByName('bairro-malha-arvores')`;

await enviar('Emulation.setDeviceMetricsOverride', telemovel
    ? { width: 412, height: 860, deviceScaleFactor: dpr || 2, mobile: true }
    : { width: 1280, height: 720, deviceScaleFactor: dpr || 1, mobile: false });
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
if (!await esperar(aberto, 240) || !await esperar(`${copas}.length === 14 && !!${manchas}`, 120)) {
    console.error('O Baixo não abriu com as árvores todas.');
    await sair(1);
}
console.log('modo:', await avaliar('window.actualQuality'), telemovel ? '(telemóvel)' : '(computador)');
console.log('placa:', await avaliar(`(() => { const gl = document.querySelector('pc-app').app.graphicsDevice.gl; const e = gl.getExtension('WEBGL_debug_renderer_info'); return (e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : '?') + ' | relógio da placa: ' + !!gl.getExtension('EXT_disjoint_timer_query_webgl2'); })()`));
console.log('câmara ao abrir:', await avaliar(`(() => { const p = document.querySelector('pc-app').app.root.findByName('camera').getPosition(); return [p.x, p.y, p.z].map((v) => v.toFixed(1)).join(', '); })()`));

const por = (x, y, z, fx, fy, fz) => avaliar(`(async () => { const pc = await import('playcanvas'); const c = document.querySelector('pc-app').app.root.findByName('camera').script.cameraControls; c._initialY = 1e9; c.recenter(new pc.Vec3(${x},${y},${z}), new pc.Vec3(${fx},${fy},${fz})); return 1; })()`);
const ligar = (asManchas, asCopas) => avaliar(`${manchas}.enabled = ${asManchas}; ${copas}.forEach((e) => { e.enabled = ${asCopas}; }); 1`);
// Desenha o bairro várias vezes e mede o tempo da placa em cada imagem, com o
// relógio dela própria (se o navegador o der); sem ele, desenha lotes
// seguidos e espera que a placa acabe cada um (ler um ponto do ecrã
// obriga-a a acabar). Diz o tempo do meio.
const custo = () => avaliar(`(async () => {
    const app = document.querySelector('pc-app').app;
    const gl = app.graphicsDevice.gl;
    const px = new Uint8Array(4);
    const gd = app.graphicsDevice;
    const antes = gd.maxPixelRatio;
    if (${dpr}) { gd.maxPixelRatio = ${dpr}; app.updateCanvasSize(); }
    const relogio = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    const lote = (n) => { for (let i = 0; i < n; i++) app.render(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
    lote(4);
    const t = [];
    if (relogio) {
        for (let k = 0; k < 25; k++) {
            const q = gl.createQuery();
            gl.beginQuery(relogio.TIME_ELAPSED_EXT, q);
            app.render();
            gl.endQuery(relogio.TIME_ELAPSED_EXT);
            for (let i = 0; i < 200 && !gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE); i++) await new Promise((r) => setTimeout(r, 4));
            if (gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE) && !gl.getParameter(relogio.GPU_DISJOINT_EXT)) t.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
            gl.deleteQuery(q);
        }
    } else {
        for (let k = 0; k < 15; k++) { const a = performance.now(); lote(10); t.push((performance.now() - a) / 10); }
    }
    t.sort((a, b) => a - b);
    const tamanho = gd.width + 'x' + gd.height;
    if (${dpr}) { gd.maxPixelRatio = antes; app.updateCanvasSize(); }
    window.__tamanho = tamanho;
    return t[Math.floor(t.length / 2)];
})()`);
async function assentar() {
    for (let i = 0; i < 6; i++) { await avaliar('window.desenho && window.desenho.acordar(); 1'); await dormir(400); }
}
async function foto(nome) {
    if (!fotos) return;
    await avaliar(`document.querySelector('pc-app').app.render(); 1`);
    const r = await enviar('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
    writeFileSync(join(fotos, nome + '.jpg'), Buffer.from(r.result.data, 'base64'));
}

// (O motor guarda a mesma lista de números que o site lhe deu: muda-se lá
// dentro, que uma lista nova ele não a vê.)
const ate = (a, b) => `(() => { const d = document.querySelector('pc-app').app.scene.gsplat.material.getParameter('uArvoresAte').data; d[0] = ${a}; d[1] = ${b}; })();`;
const corte = (z) => `${copas}.forEach((e) => e.findComponents('render').forEach((r) => r.meshInstances.forEach((mi) => { const p = mi.material.getParameter('uCopasAte'); if (p) { const v = new Float32Array(p.data); v[2] = ${z}; mi.material.setParameter('uCopasAte', v); } })));`;
const vistas = [
    ['de longe, o bairro inteiro', [-144.27, 63.28, 129.01, 0, 0, 0]],
    ['por cima, a meia altura', [-30, 18, 30, 0, 0, 0]],
    ['alto, a olhar para baixo', [0, 160, 60, 0, 0, 0]],
    ['rente, a olhar ao longe', [-60, 6, 60, 100, 4, -100]]
];
// Cada variante: manchas e copas ligadas ou não, e até onde vão as manchas
// (o desvanecer) e a partir de onde as copas se pintam (o corte das perto).
// As variantes alternam-se em várias voltas, porque a placa de um portátil
// muda de ritmo de minuto para minuto; fica o tempo do meio das voltas.
const variantes = [
    ['agora', true, true, ate(150, 200) + corte(140)],
    ['copas sem o corte de perto', true, true, ate(150, 200) + corte(-1)],
    ['manchas cortadas aos 150 m', true, true, ate(150, 150.01) + corte(140)],
    ['manchas todas apagadas', true, true, ate(0, 0.001) + corte(140)],
    ['sem manchas', false, true, ate(150, 200) + corte(140)],
    ['sem copas', true, false, ate(150, 200) + corte(140)]
];
// --seguir: as manchas acompanham a câmara? Põe-na alto (as árvores todas
// para lá dos 200 m), leva-a para perto das árvores e vê quantos pontos do
// ecrã mudam ao desligar as manchas — logo a seguir, e depois de o motor as
// refazer de propósito.
if (args.includes('--seguir')) {
    const pasta = fotos || mkdtempSync(join(tmpdir(), 'malhaviva-seguir-'));
    const tirar = async (nome) => {
        await avaliar('window.desenho && window.desenho.acordar(); 1');
        await dormir(300);
        const r = await enviar('Page.captureScreenshot', { format: 'png' });
        writeFileSync(join(pasta, nome + '.png'), Buffer.from(r.result.data, 'base64'));
    };
    await avaliar(`(() => { const app = document.querySelector('pc-app').app; window.__refeitas = { inteiras: 0, cor: 0 };
        for (const d of app.renderer.gsplatDirector.camerasMap.values()) for (const l of d.layersMap.values()) { const w = l.gsplatManager && l.gsplatManager.world; if (!w || w.__medido) continue; w.__medido = true;
            const wb = w._workBuffer; const r = wb.render.bind(wb), rc = wb.renderColor.bind(wb);
            wb.render = (...a) => { window.__refeitas.inteiras++; return r(...a); }; wb.renderColor = (...a) => { window.__refeitas.cor++; return rc(...a); }; }
        return 1; })()`);
    for (const [nome, v] of [['perto', [-30, 18, 30, 0, 0, 0]], ['rente', [-60, 6, 60, 100, 4, -100]]]) {
        await por(0, 450, 60, 0, 0, 0);
        await assentar();
        await avaliar(`window.__refeitas.inteiras = 0; window.__refeitas.cor = 0; 1`);
        // A viagem até lá, aos poucos, como quem anda.
        for (let k = 1; k <= 20; k++) {
            const f = k / 20;
            await por(v[0] * f, 450 + (v[1] - 450) * f, 60 + (v[2] - 60) * f, v[3] * f, v[4] * f, v[5] * f);
            await avaliar('window.desenho && window.desenho.acordar(); 1');
            await dormir(150);
        }
        await assentar();
        const naViagem = await avaliar('JSON.stringify(window.__refeitas)');
        await tirar(nome + '-1-com');
        await ligar(false, true);
        await assentar();
        await tirar(nome + '-2-sem');
        await ligar(true, true);
        await assentar();
        await tirar(nome + '-3-refeitas');
        await avaliar(ate(0, 0.001) + ' 1');
        await assentar();
        await tirar(nome + '-4-apagadas');
        await avaliar(ate(150, 200) + ' 1');
        console.log(`${nome}: refeitas na viagem ${naViagem}, no fim ${await avaliar('JSON.stringify(window.__refeitas)')}`);
    }
    console.log('fotos em', pasta);
    if (erros.length) console.log('erros na consola:\n  ' + erros.slice(0, 8).join('\n  '));
    await sair(0);
}
const VOLTAS = Number((args.find((a) => a.startsWith('--voltas=')) || '').slice(9)) || 3;
for (const [nome, v] of vistas) {
    await por(...v);
    const tempos = new Map(variantes.map(([k]) => [k, []]));
    for (let volta = 0; volta < VOLTAS; volta++) {
        for (const [chave, m, c, extra] of variantes) {
            await ligar(m, c);
            await avaliar(extra + ' 1');
            await assentar();
            tempos.get(chave).push(await custo());
            if (volta === 0 && chave === 'agora') await foto((nome + ' ' + chave).replace(/[^a-z]+/gi, '-'));
        }
    }
    await ligar(true, true);
    await avaliar(ate(150, 200) + corte(140) + ' 1');
    const meio = (l) => l.slice().sort((a, b) => a - b)[Math.floor(l.length / 2)];
    console.log(`\n${nome}`);
    for (const [k, l] of tempos) console.log(`   ${k.padEnd(30)} ${meio(l).toFixed(2)} ms   (${l.map((x) => x.toFixed(2)).join(' ')})`);
}
console.log('píxeis medidos:', await avaliar('window.__tamanho'));
if (erros.length) console.log('erros na consola:\n  ' + erros.slice(0, 8).join('\n  '));
await sair(0);
