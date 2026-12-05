/**
 * Prova da vida no bairro (public/vida.mjs): os carros e as pessoas, nos três
 * modos (Alto, Médio, Baixo), num Chrome à parte com a placa gráfica a sério.
 *
 * Em cada modo: a vida chega sem erros; um carro entra, anda pela rede, com o
 * corpo de pé e no chão, aparece desvanecendo-se; as pessoas andam; desligar
 * na caixa "Carros e pessoas" tira tudo e volta a pôr. Com --fotos=pasta,
 * tira fotografias de perto do carro e de uma pessoa.
 *
 *     bun scripts/testar-vida.mjs [http://localhost:8000] [--fotos=pasta] [--modos=high,med,low]
 *
 * Todas as linhas têm de dizer `ok`.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const origem = (args.find((a) => a.startsWith('http')) || 'http://localhost:8000').replace(/\/$/, '');
const fotos = (args.find((a) => a.startsWith('--fotos=')) || '').slice(8);
const modos = ((args.find((a) => a.startsWith('--modos=')) || '').slice(8) || 'high,med,low').split(',');
if (fotos) mkdirSync(fotos, { recursive: true });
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
const perfil = mkdtempSync(join(tmpdir(), 'malhaviva-vida-'));
const processo = spawn(chrome, [
    `--remote-debugging-port=${porta}`, `--user-data-dir=${perfil}`,
    '--headless=new', '--use-angle=d3d11', '--ignore-gpu-blocklist',
    '--no-first-run', '--no-default-browser-check', '--window-size=1300,900',
    'about:blank'
], { stdio: 'ignore' });
function arrumar() {
    try { processo.kill(); } catch { /* já saiu */ }
    setTimeout(() => { try { rmSync(perfil, { recursive: true, force: true }); } catch { /* ainda aberto */ } }, 1500);
}
process.on('exit', arrumar);

let alvos;
for (let i = 0; i < 60 && !alvos; i++) {
    try { alvos = await (await fetch(`http://127.0.0.1:${porta}/json`)).json(); } catch { await dormir(500); }
}
const ws = new WebSocket(alvos.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => { ws.onopen = r; });
let seq = 0;
const pendentes = new Map();
let erros = [];
ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pendentes.has(d.id)) { pendentes.get(d.id)(d); pendentes.delete(d.id); return; }
    if (d.method === 'Runtime.exceptionThrown') erros.push('EXC ' + JSON.stringify(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails).slice(0, 600));
    if (d.method === 'Runtime.consoleAPICalled' && (d.params.type === 'error' || d.params.type === 'warning')) {
        erros.push(d.params.type + ' ' + d.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 600));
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
await enviar('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });

let falhas = 0;
function verificar(descricao, condicao, detalhe) {
    if (!condicao) falhas++;
    console.log((condicao ? 'ok     ' : 'FALHA  ') + descricao + (condicao ? '' : '  (' + JSON.stringify(detalhe) + ')'));
}
async function esperar(expressao, segundos) {
    for (let i = 0; i < segundos * 2; i++) {
        if (await avaliar(expressao) === true) return true;
        await dormir(500);
    }
    return false;
}
const aberto = `(() => { const o = document.getElementById('loading-overlay'); return !!o && o.classList.contains('hidden') && !!document.querySelector('pc-app')?.app; })()`;
async function abrir(preparar) {
    await enviar('Page.navigate', { url: origem + '/creditos' });
    await dormir(1200);
    await avaliar(`localStorage.clear(); localStorage.setItem('instrucoes', 'vistas'); ${preparar || ''}; 1`);
    await enviar('Page.navigate', { url: origem + '/' });
    await dormir(1500);
    return esperar(aberto, 240);
}
async function foto(nome) {
    if (!fotos) return;
    const r = await enviar('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
    writeFileSync(join(fotos, nome + '.jpg'), Buffer.from(r.result.data, 'base64'));
}
const T = 'window.vida.paraTestes';
const camaraAgora = `document.querySelector('pc-app').app.root.findByName('camera').getPosition().toString()`;
// A câmara atrás de uma coisa que anda (de lado `lado` m, acima `cima` m,
// atrás `atras` m do rumo dela), a cada imagem; null pára. Como quem navega,
// a câmara não desce dos 15 m (ver camera-controls.mjs); com `perto`, para ver
// os pormenores, os controlos param e a câmara põe-se onde se quer.
const seguir = (alvo, lado, cima, atras, perto) => avaliar(alvo === null
    ? `(() => { const a = document.querySelector('pc-app').app; a.off('update', window.__seguir); window.__seguir = null;
        a.root.findByName('camera').script.cameraControls.enabled = true; return 1; })()`
    : `(async () => { const pc = await import('playcanvas'); const a = document.querySelector('pc-app').app;
        const cam = a.root.findByName('camera'); const c = cam.script.cameraControls;
        c.enabled = ${!perto};
        if (window.__seguir) a.off('update', window.__seguir);
        window.__seguir = () => { const e = ${alvo}; if (!e) return; const p = e.getPosition();
            const f = e.right.clone(); if (e.name === 'pessoa') f.copy(e.forward); f.y = 0; f.normalize();
            const de = new pc.Vec3(p.x - f.z * ${lado} - f.x * ${atras}, ${perto ? '' : 'Math.max(15.5, '}p.y + ${cima}${perto ? '' : ')'}, p.z + f.x * ${lado} - f.z * ${atras});
            const para = new pc.Vec3(p.x, p.y + 0.8, p.z);
            if (${!!perto}) { cam.setPosition(de); cam.lookAt(para); } else c.recenter(de, para); };
        a.on('update', window.__seguir); return 1; })()`);
// O primeiro carro à vista: onde está, quanto andou, e para onde vai.
const carro = async () => JSON.parse(await avaliar(`(() => {
    const c = ${T}.carros.find((k) => k.pronto && k.raiz.enabled);
    if (!c) return 'null';
    const p = c.raiz.getPosition();
    return JSON.stringify({ nome: c.info.nome, x: p.x, y: p.y, z: p.z, d: c.d, total: c.linha.total, opacidade: c.opacidade });
})()`));

for (const modo of modos) {
    console.log(`--- ${modo} ---`);
    erros = [];
    verificar(`abre no ${modo}`, await abrir(`localStorage.setItem('quality', '${modo}')`));
    verificar('a vida está ligada e chegou', await esperar(`!!(window.vida && ${T}.pronta())`, 60), await avaliar('typeof window.vida'));
    verificar('há pessoas a andar', await esperar(`${T}.pessoas.filter((p) => p.linha).length >= 3`, 20),
        await avaliar(`${T}.pessoas.length`));
    // Um carro já, e segui-lo.
    verificar('um carro entra', await esperar(`${T}.carroJa() > 0 && ${T}.carros.some((k) => k.pronto && k.raiz.enabled)`, 30), await avaliar(`${T}.carros.length`));
    let c = await carro();
    const d0 = c && c.d;
    await dormir(3000);
    c = await carro();
    verificar('... e anda', c && c.d > d0 + 3, { d0, c });
    if (c) {
        // Ver de lado e de cima, a seguir o carro.
        const oCarro = `${T}.carros.find((k) => k.pronto && k.raiz.enabled)?.raiz`;
        await seguir(oCarro, 9, 3, 5, true);
        await dormir(600);
        await foto(`${modo}-carro-rente`);
        await seguir(oCarro, 14, 0, 12);
        await dormir(600);
        console.log('       câmara', await avaliar(camaraAgora), 'carro', JSON.stringify(await carro()));
        await foto(`${modo}-carro-perto`);
        await dormir(2500);
        await foto(`${modo}-carro-depois`);
        await seguir(null);
        const k = await carro();
        verificar('... desvaneceu-se para dentro', k === null || k.opacidade > 0.9, k);
    }
    // Muitos ao mesmo tempo, sem se atravessarem uns nos outros.
    verificar('andam vários carros ao mesmo tempo', await esperar(`${T}.carros.filter((k) => k.pos).length >= 4`, 60),
        await avaliar(`${T}.carros.length`));
    // Dois carros tocam-se se os rectângulos deles (4,2 × 1,8 m, rodados
    // pelo rumo) se sobrepõem; `folga` é quanto falta (negativa: sobrepõem-se).
    let menor = Infinity;
    let maisDeUmaVez = 0;
    let fila = 0;
    for (let i = 0; i < 60; i++) {
        const [m, par, parados] = await avaliar(`(() => { const ks = ${T}.carros.filter((k) => k.pos && k.opacidade > 0.5); let m = 1e9, par = null;
            const eixos = (k) => [[k.rumo.x, k.rumo.z, 2.1], [-k.rumo.z, k.rumo.x, 0.9]];
            for (let a = 0; a < ks.length; a++) for (let b = a + 1; b < ks.length; b++) {
                const A = ks[a], B = ks[b];
                const dx = B.pos.x - A.pos.x, dz = B.pos.z - A.pos.z;
                if (Math.hypot(dx, dz) > 6) continue;
                let folga = -1e9;
                for (const [ex, ez] of eixos(A).concat(eixos(B))) {
                    const r = (k) => eixos(k).reduce((s, [ux, uz, h]) => s + h * Math.abs(ux * ex + uz * ez), 0);
                    folga = Math.max(folga, Math.abs(dx * ex + dz * ez) - r(A) - r(B));
                }
                if (folga < m) { m = folga; par = [A, B].map((k) => ({ x: Math.round(k.pos.x), z: Math.round(k.pos.z), vel: +k.vel.toFixed(1), semOlhar: +k.semOlhar.toFixed(1), id: k.id })).concat([+(A.rumo.x * B.rumo.x + A.rumo.z * B.rumo.z).toFixed(2)]); }
            }
            return [m, par, ${T}.carros.filter((k) => k.aEsperarVez > 0).length]; })()`);
        if (m < 0) { maisDeUmaVez++; console.log('       tocam-se:', m.toFixed(2), 'm', JSON.stringify(par)); }
        menor = Math.min(menor, m);
        fila = Math.max(fila, parados);
        await dormir(500);
    }
    console.log('       carros agora', await avaliar(`${T}.carros.length`), '· menor folga entre dois', menor.toFixed(2), 'm · à espera da vez (máx.)', fila);
    verificar('... sem se tocarem uns nos outros', maisDeUmaVez === 0, { menor, maisDeUmaVez });
    if (fotos) {
        await avaliar(`(async () => { const pc = await import('playcanvas'); const c = document.querySelector('pc-app').app.root.findByName('camera').script.cameraControls;
            c._initialY = 1e9; c.recenter(new pc.Vec3(-20, 60, 160), new pc.Vec3(0, -10, 60)); return 1; })()`);
        await dormir(2500);
        await foto(`${modo}-muitos-carros`);
    }
    // Uma pessoa perto, de lado.
    await avaliar(`window.__alvo = ${T}.pessoas.find((q) => q.linha && q.figura.raiz.enabled && q.opacidade > 0.9 && q.linha.total - q.d > 15); !!window.__alvo`);
    verificar('uma pessoa à vista', await avaliar('!!window.__alvo'));
    if (await avaliar('!!window.__alvo')) {
        await seguir('window.__alvo.figura.raiz', 3, 1.2, -2.5, true);
        await dormir(600);
        await foto(`${modo}-pessoa-rente`);
        await seguir('window.__alvo.figura.raiz', 10, 0, -8);
        await dormir(600);
        console.log('       câmara', await avaliar(camaraAgora), 'pessoa', await avaliar('window.__alvo.figura.raiz.getPosition().toString()'));
        await foto(`${modo}-pessoa`);
        await seguir('window.__alvo.figura.raiz', 30, 22, 20);
        await dormir(600);
        await foto(`${modo}-pessoa-longe`);
        await seguir(null);
    }
    // A caixa das definições.
    await avaliar(`document.getElementById('vida-ligada').click(); 1`);
    await dormir(400);
    verificar('desligar tira tudo', await avaliar(`!document.querySelector('pc-app').app.root.findByName('vida').enabled && window.vida.aVista() === 0`));
    await avaliar(`document.getElementById('vida-ligada').click(); 1`);
    await dormir(400);
    verificar('ligar volta a pôr', await avaliar(`document.querySelector('pc-app').app.root.findByName('vida').enabled`));
    verificar('sem erros nem avisos', erros.length === 0, erros.slice(0, 6));
}
console.log(falhas ? `${falhas} FALHA(S)` : 'tudo ok');
process.exit(falhas ? 1 : 0);
