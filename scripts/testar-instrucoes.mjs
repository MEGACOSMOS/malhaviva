/**
 * Prova das instruções (ver "As instruções", em public/index.html), num
 * Chrome à parte, com perfil limpo: abrem na primeira visita, são um desenho
 * só ao meio do ecrã, sem texto, e saem com o gesto feito, com o Escape, com
 * o B do comando, ou sozinhas — e fica lembrado.
 *
 * No computador o desenho é o de ir até um sítio (clicar). Com
 * `--telemovel`, num ecrã de telemóvel com dedos, é o de mover o bairro.
 *
 * Uso, com o site a correr (`bun run dev`):
 *   bun scripts/testar-instrucoes.mjs
 *   bun scripts/testar-instrucoes.mjs --telemovel
 *   bun scripts/testar-instrucoes.mjs --fotos=C:\pasta
 *
 * Todas as linhas têm de dizer `ok`.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const telemovel = args.includes('--telemovel');
const origem = 'http://localhost:8000';
const PASTA = (args.find((a) => a.startsWith('--fotos=')) || '').slice(8) || tmpdir();
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe')].find(existsSync);
const L = telemovel ? 390 : 1280, A = telemovel ? 844 : 760;
const porta = 9300 + Math.floor(Math.random() * 500);
const perfil = mkdtempSync(join(tmpdir(), 'malhaviva-ins-'));
const processo = spawn(chrome, [
    `--remote-debugging-port=${porta}`, `--user-data-dir=${perfil}`,
    '--no-first-run', '--no-default-browser-check', `--window-size=${Math.max(L, 500) + 16},${A + 140}`,
    '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--disable-background-timer-throttling', '--disable-features=CalculateNativeWinOcclusion',
    'about:blank',
], { stdio: 'ignore' });
const arrumar = () => { try { processo.kill(); } catch { } setTimeout(() => { try { rmSync(perfil, { recursive: true, force: true }); } catch { } }, 1500); };
process.on('exit', arrumar);

let alvos;
for (let i = 0; i < 60 && !alvos; i++) { try { alvos = await (await fetch(`http://127.0.0.1:${porta}/json`)).json(); } catch { await dormir(500); } }
const ws = new WebSocket(alvos.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => { ws.onopen = r; });
let seq = 0;
const pendentes = new Map();
const erros = [];
ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pendentes.has(d.id)) { pendentes.get(d.id)(d); pendentes.delete(d.id); return; }
    if (d.method === 'Runtime.exceptionThrown') erros.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
    if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') erros.push(d.params.args.map(a => a.value || a.description).join(' '));
};
const enviar = (method, params = {}) => new Promise((r) => { const i = ++seq; pendentes.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const avaliar = async (expressao) => {
    const r = await enviar('Runtime.evaluate', { expression: expressao, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400));
    return r.result?.result?.value;
};
const foto = async (nome) => {
    const r = await enviar('Page.captureScreenshot', { format: 'jpeg', quality: 72 });
    writeFileSync(join(PASTA, nome + '.jpg'), Buffer.from(r.result.data, 'base64'));
};

await enviar('Page.enable');
await enviar('Page.navigate', { url: origem + '/favicon.svg' });
await dormir(800);
await enviar('Runtime.enable');
await enviar('Emulation.setDeviceMetricsOverride', { width: L, height: A, deviceScaleFactor: telemovel ? 2 : 1, mobile: telemovel });
if (telemovel) {
    await enviar('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await enviar('Emulation.setEmitTouchEventsForMouse', { enabled: true, configuration: 'mobile' });
    await enviar('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36' });
}
await enviar('Emulation.setFocusEmulationEnabled', { enabled: true });
await enviar('Page.navigate', { url: origem + '/creditos' });
await dormir(1500);
await avaliar(`localStorage.clear(); sessionStorage.clear(); 1`);
await enviar('Page.navigate', { url: origem + '/' });
const inicio = Date.now();
for (;;) {
    await dormir(700);
    const aberta = await avaliar(`document.getElementById('instrucoes').classList.contains('aberta')`).catch(() => false);
    if (aberta) break;
    if (Date.now() - inicio > 120000) { console.log('As instruções não abriram em 2 minutos'); process.exit(1); }
}
console.log(`instruções abertas ${((Date.now() - inicio) / 1000).toFixed(1)} s depois de abrir a página`);
await dormir(1200);

const resultados = [];
const prova = (nome, ok, detalhe = '') => { resultados.push(ok); console.log(`${ok ? '  ok  ' : ' FALHA'}  ${nome}${detalhe ? '   ' + detalhe : ''}`); };
const estado = async () => JSON.parse(await avaliar(`JSON.stringify((() => {
    const caixa = document.getElementById('instrucoes');
    const ativos = [...caixa.querySelectorAll('.ins-gesto.ativo')];
    const r = ativos[0] && ativos[0].getBoundingClientRect();
    const noMeio = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    return {
        aberta: caixa.classList.contains('aberta'),
        gesto: ativos.map(d => d.dataset.gesto).join(','),
        feito: !!ativos[0] && ativos[0].classList.contains('feito'),
        texto: caixa.innerText.trim(),
        botoes: caixa.querySelectorAll('button, a').length,
        desvio: r ? [r.left + r.width / 2 - innerWidth / 2, r.top + r.height / 2 - innerHeight / 2].map(Math.round) : null,
        cabe: !!r && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
        tapa: !!noMeio && caixa.contains(noMeio),
        anuncio: document.getElementById('instrucoes-anuncio').textContent,
        guardadas: localStorage.getItem('instrucoes') === 'vistas'
    };
})())`));
const rato = (type, x, y, extra = {}) => enviar('Input.dispatchMouseEvent', { type, x, y, ...extra });
const toque = (type, pontos) => enviar('Input.dispatchTouchEvent', { type, touchPoints: pontos.map(([x, y], i) => ({ x, y, id: i + 1, radiusX: 4, radiusY: 4, force: 1 })) });

// Um sítio do bairro ao meio do ecrã sem um marcador por cima: carregar num
// marcador abria a anotação dele, em vez de ser um gesto no bairro.
const sitioLivre = async () => JSON.parse(await avaliar(`JSON.stringify((() => {
    const L = ${L}, A = ${A};
    for (const [dx, dy] of [[0, 0], [60, 0], [-60, 0], [0, 40], [120, 0], [-120, 0], [60, 40], [-60, 40], [0, -40]]) {
        const x = L / 2 + dx, y = A * 0.55 + dy;
        const el = document.elementFromPoint(x, y);
        if (el && el.tagName === 'CANVAS') return [x, y];
    }
    return null;
})())`));
const ondeEstaACamara = async () => JSON.parse(await avaliar(`JSON.stringify((() => {
    const p = document.querySelector('pc-app').app.root.findByName('camera').getPosition();
    return [p.x, p.y, p.z];
})())`));
const nome = telemovel ? 'tel-ins' : 'ins';
const gesto = telemovel ? 'mover' : 'ir';

// ── O desenho
let e = await estado();
prova(`um desenho só: ${gesto}`, e.gesto === gesto, JSON.stringify(e));
prova('sem texto e sem botões', e.texto === '' && e.botoes === 0);
prova('ao meio do ecrã, e cabe nele', Math.abs(e.desvio[0]) <= 1 && Math.abs(e.desvio[1]) <= 1 && e.cabe, 'desvio ' + e.desvio);
prova('não tapa o bairro ao rato e aos dedos', !e.tapa);
prova('diz-se a quem ouve a página', e.anuncio.length > 20, e.anuncio);
// O desenho em quatro alturas da mesma volta.
for (let i = 1; i <= 4; i++) { await foto(`${nome}-${i}`); await dormir(550); }

// ── O gesto feito
const antes = await ondeEstaACamara();
const [x, y] = await sitioLivre();
if (telemovel) {
    await toque('touchStart', [[x, y]]);
    for (let i = 1; i <= 15; i++) { await toque('touchMove', [[x - 6 * i, y - 3 * i]]); await dormir(16); }
    await toque('touchEnd', []);
} else {
    await rato('mouseMoved', x, y);
    await rato('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 });
    await rato('mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 1 });
}
await dormir(700);
e = await estado();
const depois = await ondeEstaACamara();
const andou = Math.hypot(depois[0] - antes[0], depois[2] - antes[2]);
prova('fazer o gesto mexe a câmara e apaga o desenho', e.feito && andou > 0.5, `a câmara já andou ${andou.toFixed(1)} m`);
await dormir(1600);
e = await estado();
prova('e as instruções acabam ali, e fica lembrado', !e.aberta && e.guardadas && e.anuncio === '', JSON.stringify(e));

// ── As outras saídas
const abrirOutraVez = async () => { await avaliar(`localStorage.removeItem('instrucoes'); window.instrucoes.abrir(); 1`); await dormir(600); };
await abrirOutraVez();
prova('abertas outra vez, o desenho está à vista', (await estado()).aberta && !(await estado()).feito);
await enviar('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await enviar('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await dormir(300);
e = await estado();
prova('o Escape dispensa-as', !e.aberta && e.guardadas);
await dormir(500);
await abrirOutraVez();
prova('o B do comando também, e só quando as há', await avaliar(`window.instrucoes.dispensar() === true && window.instrucoes.dispensar() === false`));
await dormir(500);
await abrirOutraVez();
await dormir(10000);
prova('ao fim de dez segundos ainda lá estão', (await estado()).aberta);
await dormir(6000);
e = await estado();
prova('e saem sozinhas ao fim de cinco voltas do desenho', !e.aberta && e.guardadas);
prova('sem erros na consola', erros.length === 0, erros.slice(0, 5).join(' | '));
const falhas = resultados.filter(r => !r).length;
console.log(`\n${resultados.length - falhas}/${resultados.length} ok`);
arrumar();
process.exit(falhas ? 1 : 0);
