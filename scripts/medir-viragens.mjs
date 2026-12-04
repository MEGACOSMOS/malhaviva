/**
 * Mede o que custa virar a câmara de repente, num Chrome verdadeiro, à parte.
 *
 * Abre o site num modo fixo (o Médio, de omissão), põe a câmara perto do chão
 * em alguns sítios do bairro e, em cada um, vira-a de repente — meia volta em
 * `--giro` milissegundos — várias vezes, com uma pausa entre viragens. Regista
 * o tempo de cada imagem e, ao mesmo tempo, o que o motor fez por baixo:
 * quantos bocados do bairro foram largados da memória e quantos tiveram de ser
 * carregados de novo, quantas vezes a lista do que se desenha foi refeita, e
 * quantas vezes a ordem das manchas foi para a placa de uma vez (e não às
 * fatias).
 *
 * No fim diz, para os três segundos a seguir a cada viragem, a pior imagem,
 * quantas passaram dos 50 ms e as imagens por segundo; e compara com a câmara
 * parada.
 *
 *   bun scripts/medir-viragens.mjs                       # localhost:8000, Médio
 *   bun scripts/medir-viragens.mjs --qualidade=high      # outro modo
 *   bun scripts/medir-viragens.mjs --lento=4             # processador 4 vezes mais lento (aparelho fraco)
 *   bun scripts/medir-viragens.mjs --distancia=50        # prende a distância do pormenor (sem afinador)
 *   bun scripts/medir-viragens.mjs --guardar=100000     # quantas imagens um bocado fora de uso fica na memória
 *   bun scripts/medir-viragens.mjs --fotos=pasta         # fotografa cada sítio parado e logo a seguir à 1.ª viragem
 *   bun scripts/medir-viragens.mjs --perfil              # e diz em que funções vai o tempo de uma viragem
 *   bun scripts/medir-viragens.mjs --giro=150 --pausa=4000 --viragens=6
 *
 * Nunca correr contra o site publicado: conta visitas nas estatísticas.
 * Se o Chrome não for encontrado, diz-se onde está com CHROME=caminho.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const valorDe = (nome, omissao) => {
    const a = args.find((x) => x.startsWith('--' + nome + '='));
    return a ? a.split('=')[1] : omissao;
};
const origem = (args.find((a) => a.startsWith('http')) || 'http://localhost:8000').replace(/\/$/, '');
if (!/localhost|127\.0\.0\.1/.test(origem)) { console.error('Só contra o site local.'); process.exit(2); }
const QUALIDADE = valorDe('qualidade', 'med');
const LENTO = Number(valorDe('lento', 1));
const DISTANCIA = Number(valorDe('distancia', 0));
const GUARDAR = Number(valorDe('guardar', 0));
const PERFIL = args.includes('--perfil');
const FOTOS = valorDe('fotos', '');
if (FOTOS) mkdirSync(FOTOS, { recursive: true });
const GIRO = Number(valorDe('giro', 200));
const PAUSA = Number(valorDe('pausa', 4000));
const VIRAGENS = Number(valorDe('viragens', 6));
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

function acharChrome() {
    const candidatos = [
        process.env.CHROME,
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/usr/bin/google-chrome',
    ];
    return candidatos.find((c) => c && existsSync(c));
}

const chrome = acharChrome();
if (!chrome) { console.error('Chrome não encontrado. Diz onde está com CHROME=caminho.'); process.exit(2); }
try { await fetch(origem + '/', { signal: AbortSignal.timeout(4000) }); }
catch { console.error(`O site não responde em ${origem}.`); process.exit(2); }

const porta = 9300 + Math.floor(Math.random() * 500);
const perfil = mkdtempSync(join(tmpdir(), 'malhaviva-viragens-'));
const processo = spawn(chrome, [
    `--remote-debugging-port=${porta}`, `--user-data-dir=${perfil}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1280,800', '--window-position=40,40',
    '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--disable-background-timer-throttling', '--disable-features=CalculateNativeWinOcclusion',
    'about:blank',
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
if (!alvos) { console.error('O Chrome não abriu.'); arrumar(); process.exit(2); }

const ws = new WebSocket(alvos.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => { ws.onopen = r; });
let seq = 0;
const pendentes = new Map();
ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pendentes.has(d.id)) { pendentes.get(d.id)(d); pendentes.delete(d.id); }
};
const enviar = (method, params = {}) => new Promise((r) => { const i = ++seq; pendentes.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const avaliar = async (expressao, esperar = false) => {
    const r = await enviar('Runtime.evaluate', { expression: expressao, awaitPromise: esperar, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails));
    return r.result?.result?.value;
};
await enviar('Page.enable'); await enviar('Runtime.enable');

console.log(`Viragens em ${origem}: modo ${QUALIDADE}, processador ${LENTO}x mais lento, ` +
    `${DISTANCIA ? 'distância presa em ' + DISTANCIA + ' m' : 'distância afinada pela fluidez'}, meia volta em ${GIRO} ms\n`);

await enviar('Page.navigate', { url: origem + '/creditos' });
await dormir(1500);
await avaliar(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('quality', '${QUALIDADE}'); 1`);
await enviar('Page.navigate', { url: origem + '/' });

const inicioDaEspera = Date.now();
let pronto = false;
while (Date.now() - inicioDaEspera < 180000) {
    await dormir(500);
    try {
        pronto = await avaliar(`(() => { const o = document.getElementById('loading-overlay'); return !!o && o.classList.contains('hidden') && !!document.querySelector('pc-app')?.app; })()`);
    } catch { pronto = false; }
    if (pronto) break;
}
if (!pronto) { console.error('O bairro não chegou a abrir.'); arrumar(); process.exit(2); }
console.log(`Bairro aberto ao fim de ${((Date.now() - inicioDaEspera) / 1000).toFixed(0)} s.`);

// Os contadores do motor.
await avaliar(`(() => {
    const app = document.querySelector('pc-app').app;
    const c = window.__v = { t0: performance.now(), dts: [], larga: [], carrega: [], versoes: [], inteiras: 0 };
    const agora = () => Math.round(performance.now() - c.t0);
    const mundos = () => {
        const r = [];
        for (const d of app.renderer.gsplatDirector.camerasMap.values()) {
            for (const l of d.layersMap.values()) if (l.gsplatManager && l.gsplatManager.world) r.push(l.gsplatManager.world);
        }
        return r;
    };
    const octrees = new Set();
    for (const w of mundos()) for (const i of w._octreeInstances.values()) octrees.add(i.octree);
    for (const o of octrees) {
        const p = Object.getPrototypeOf(o);
        if (p.__medido) continue;
        p.__medido = true;
        const larga = p.unloadResource, garante = p.ensureFileResource;
        p.unloadResource = function (i) { if (this.fileResources.has(i)) c.larga.push(agora()); return larga.call(this, i); };
        p.ensureFileResource = function (i) {
            if (!this.fileResources.has(i) && !(this.__pedidos || (this.__pedidos = new Set())).has(i)) { this.__pedidos.add(i); c.carrega.push(agora()); }
            return garante.call(this, i);
        };
        const larga2 = p.unloadResource;
        p.unloadResource = function (i) { if (this.__pedidos) this.__pedidos.delete(i); return larga2.call(this, i); };
    }
    let versao = -1;
    let ultimo = 0;
    (function laco(t) {
        requestAnimationFrame(laco);
        if (ultimo) c.dts.push([Math.round(t - c.t0), Math.round((t - ultimo) * 10) / 10]);
        ultimo = t;
        for (const w of mundos()) {
            if (w.currentVersion !== versao) { versao = w.currentVersion; c.versoes.push(agora()); }
            break;
        }
        if (window.ordemAsFatias) {
            if (window.ordemAsFatias.inteiras !== c.inteiras) (c.inteirasEm = c.inteirasEm || []).push(agora());
            c.inteiras = window.ordemAsFatias.inteiras;
        }
    })(performance.now());
    window.__mundos = mundos;
    return 1;
})()`);

if (DISTANCIA) {
    await avaliar(`(() => {
        const a = window.afinadorDaDistancia;
        if (a) { a.quadro = () => {}; }
        window.distanciaDoDetalhe = ${DISTANCIA};
        const e = document.querySelector('pc-entity[name="gsplat-scene"]').entity.gsplat;
        e.lodBaseDistance = ${DISTANCIA};
        return 1;
    })()`);
}

if (GUARDAR) await avaliar(`document.querySelector('pc-app').app.scene.gsplat.cooldownTicks = ${GUARDAR}; 1`);
if (LENTO > 1) await enviar('Emulation.setCPUThrottlingRate', { rate: LENTO });

// Os sítios: perto do chão, dentro do bairro, com o rumo de partida.
const sitios = [[0, 4, 0, 30], [60, 4, -40, 200], [-80, 4, 60, 90]];
const marcas = [];
const perfis = [];
for (const [x, y, z, rumo] of sitios) {
    await avaliar(`(async () => {
        const pc = await import('playcanvas');
        const app = document.querySelector('pc-app').app;
        const ctl = app.root.findByName('camera').script.cameraControls;
        const r = ${rumo} * Math.PI / 180;
        ctl.recenter(new pc.Vec3(${x}, ${y}, ${z}), new pc.Vec3(${x} + Math.sin(r) * 30, ${y}, ${z} + Math.cos(r) * 30));
        return 1;
    })()`, true);
    // Deixa o sítio assentar: tudo carregado e as larguras de memória feitas.
    await dormir(8000);
    marcas.push({ tipo: 'parada', t: await avaliar('Math.round(performance.now() - window.__v.t0)') });
    const fotografar = async (nome) => {
        if (!FOTOS) return;
        const { result } = await enviar('Page.captureScreenshot', { format: 'png' });
        writeFileSync(join(FOTOS, nome + '.png'), Buffer.from(result.data, 'base64'));
    };
    await fotografar(`sitio-${marcas.length}-parado`);
    await dormir(3000);
    for (let i = 0; i < VIRAGENS; i++) {
        const t = await avaliar(`(() => {
            const app = document.querySelector('pc-app').app;
            const ctl = app.root.findByName('camera').script.cameraControls;
            const v = ctl.vista();
            ctl.viajar(v.posicao, v.inclinacao, v.rumo + 179, ${GIRO / 1000}, true);
            return Math.round(performance.now() - window.__v.t0);
        })()`);
        marcas.push({ tipo: 'viragem', t });
        if (i === 0) { await dormir(GIRO + 300); await fotografar(`sitio-${marcas.length}-a-virar`); }
        if (PERFIL && i === VIRAGENS - 1) {
            await dormir(PAUSA);
            await enviar('Profiler.enable');
            await enviar('Profiler.setSamplingInterval', { interval: 200 });
            await enviar('Profiler.start');
            await avaliar(`(() => {
                const ctl = document.querySelector('pc-app').app.root.findByName('camera').script.cameraControls;
                const v = ctl.vista();
                ctl.viajar(v.posicao, v.inclinacao, v.rumo + 179, ${GIRO / 1000}, true);
                return 1;
            })()`);
            await dormir(3000);
            const { result } = await enviar('Profiler.stop');
            perfis.push(result.profile);
        }
        await dormir(PAUSA);
    }
}
if (LENTO > 1) await enviar('Emulation.setCPUThrottlingRate', { rate: 1 });

const c = JSON.parse(await avaliar('JSON.stringify(window.__v)'));
const diag = await avaliar('window.afinadorDaDistancia ? JSON.stringify(window.afinadorDaDistancia.diagnostico) : null');

const janela = (t0, t1) => c.dts.filter(([t]) => t > t0 && t <= t1).map(([, dt]) => dt);
const conta = (lista, t0, t1) => lista.filter((t) => t > t0 && t <= t1).length;
const resumo = (dts) => {
    const tempo = dts.reduce((a, b) => a + b, 0);
    return {
        fps: dts.length ? dts.length * 1000 / tempo : 0,
        pior: dts.length ? Math.max(...dts) : 0,
        lentas: dts.filter((x) => x > 50).length
    };
};

console.log('\n  momento            fps   pior imagem  >50 ms   largados  recarregados  listas refeitas');
let total = { fps: 0, pior: 0, lentas: 0, n: 0, larga: 0, carrega: 0 };
let parada = { fps: 0, n: 0 };
for (const m of marcas) {
    const t1 = m.t + 3000;
    const r = resumo(janela(m.t, t1));
    const larga = conta(c.larga, m.t, t1), carrega = conta(c.carrega, m.t, t1), versoes = conta(c.versoes, m.t, t1);
    console.log(`  ${(m.tipo + ' ' + (m.t / 1000).toFixed(1) + ' s').padEnd(18)} ${r.fps.toFixed(0).padStart(4)}   ${r.pior.toFixed(0).padStart(6)} ms   ${String(r.lentas).padStart(5)}   ${String(larga).padStart(8)}   ${String(carrega).padStart(10)}   ${String(versoes).padStart(10)}`);
    if (m.tipo === 'viragem') {
        total.fps += r.fps; total.pior = Math.max(total.pior, r.pior); total.lentas += r.lentas; total.n++;
        total.larga += larga; total.carrega += carrega;
    } else {
        parada.fps += r.fps; parada.n++;
    }
}

// As imagens lentas: o que se passou nelas (ou na anterior).
{
    const lentas = c.dts.filter(([, dt]) => dt > 50);
    const perto = (lista, t, dt) => (lista || []).some((x) => x > t - dt - 20 && x <= t + 1);
    const comVersao = lentas.filter(([t, dt]) => perto(c.versoes, t, dt)).length;
    const comInteira = lentas.filter(([t, dt]) => perto(c.inteirasEm, t, dt)).length;
    const comCarga = lentas.filter(([t, dt]) => perto(c.carrega, t, dt)).length;
    console.log(`\n  imagens acima de 50 ms: ${lentas.length}; com a lista refeita: ${comVersao}; com a ordem de uma vez: ${comInteira}; com um bocado a carregar: ${comCarga}`);
}
console.log('\nResumo');
console.log(`  câmara parada: ${(parada.fps / parada.n).toFixed(0)} imagens por segundo`);
console.log(`  3 s a seguir a cada viragem: ${(total.fps / total.n).toFixed(0)} imagens por segundo, pior imagem ${total.pior.toFixed(0)} ms, ` +
    `${(total.lentas / total.n).toFixed(1)} imagens acima de 50 ms por viragem`);
console.log(`  bocados recarregados por viragem: ${(total.carrega / total.n).toFixed(1)}   largados no total: ${c.larga.length}   ordens enviadas de uma vez: ${c.inteiras}`);
if (diag) console.log(`  distância do pormenor no fim: ${JSON.parse(diag).distancia} m`);

if (perfis.length) {
    // Tempo próprio de cada função, somado pelos perfis de uma viragem.
    const somas = new Map();
    let totalUs = 0;
    for (const p of perfis) {
        const porId = new Map(p.nodes.map((n) => [n.id, n]));
        const pai = new Map();
        for (const n of p.nodes) for (const f of n.children || []) pai.set(f, n);
        const dizer = (f) => `${f.functionName || '(anónima)'}  ${f.url.split('/').pop().split('?')[0]}:${f.lineNumber + 1}:${f.columnNumber + 1}`;
        const dt = p.timeDeltas;
        p.samples.forEach((id, k) => {
            const n = porId.get(id);
            const f = n.callFrame;
            let nome = dizer(f);
            // Uma função do navegador diz-se com quem a chamou.
            if (!f.url && f.functionName && !f.functionName.startsWith('(') && pai.get(n.id)) nome += '  <-  ' + dizer(pai.get(n.id).callFrame);
            const us = dt[k + 1] || 0;
            totalUs += us;
            somas.set(nome, (somas.get(nome) || 0) + us);
        });
    }
    console.log('\nOnde vai o tempo nos 3 s a seguir a uma viragem (tempo próprio):');
    [...somas.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25)
        .forEach(([nome, us]) => console.log(`  ${(us / 1000).toFixed(0).padStart(6)} ms  ${(us / totalUs * 100).toFixed(1).padStart(5)} %  ${nome}`));
}

ws.close();
arrumar();
setTimeout(() => process.exit(0), 300);
