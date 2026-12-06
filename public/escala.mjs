/**
 * A escala do mapa, no canto de baixo à direita.
 *
 * Diz quantos metros cabem na barra, no sítio do bairro que está no meio
 * do ecrã. Numa vista em perspetiva a escala não é a mesma em todo o
 * ecrã — o que está perto parece maior do que o que está longe —, e por
 * isso, como nos mapas em 3D, conta a do meio, que é para onde se olha.
 *
 * Três coisas fazem a medida, e as três vêm do LiDAR de julho de 2024 da
 * Direção-Geral do Território (ver scripts/escala/terreno-lidar.py):
 *
 *  - O sítio. O raio que sai da câmara pelo meio do ecrã vai até bater na
 *    superfície do LiDAR (o chão, os telhados e as copas das árvores, já
 *    postos na cena), e não num chão plano imaginado à altura zero. O
 *    bairro está numa encosta, e um telhado ou uma árvore no meio do ecrã
 *    também conta: é para ele que se está a olhar.
 *  - A distância. Conta a distância a que esse sítio está da
 *    câmara, ao longo da direcção para onde ela olha — e não só a altura
 *    da câmara, que só daria certo a olhar a direito para baixo.
 *  - O metro. Quanto mede, em metros verdadeiros, um metro da cena: o
 *    modelo do drone foi medido contra o LiDAR, e um metro dele é 99,9 cm
 *    de oeste para leste e 99,8 cm de norte para sul. A barra está deitada
 *    de lado no ecrã, e por isso conta o da direcção para onde o lado da
 *    câmara aponta (`metros`, uma matriz 2×2: x, z da cena → leste, norte).
 *
 * Até o terreno chegar (é um ficheiro pequeno, pedido depois de o bairro
 * abrir), vale um chão plano à altura do meio do bairro. Se o meio do ecrã
 * for só céu, a escala sai: não há sítio nenhum de que dizer a medida.
 */
import * as pc from 'playcanvas';

const TERRENO = './escala/terreno.json?v=2';

// Até onde, pelo raio do meio do ecrã, se procura onde ele bate. Mais longe do
// que isto já é horizonte: a escala de lá não diz nada de útil.
const ALCANCE = 4000;

// A altura do chão da cena no meio do bairro, até o terreno chegar.
const CHAO_PROVISORIO = 2;

// A barra procura ter perto disto, em píxeis, antes de se acertar a um
// número redondo (1, 2 ou 5 vezes uma potência de dez).
const BARRA_ALVO = 80;

// A cada quanto se refaz a conta, em segundos.
const INTERVALO = 0.1;

export const MapScale = pc.createScript('mapScale');

MapScale.prototype.initialize = function() {
    this.scaleElement = document.getElementById('map-scale');
    if (!this.scaleElement) return;

    this.textElement = this.scaleElement.querySelector('span');
    this.timer = 0;
    this.terreno = null;
    this.ultimoTexto = '';
    this.ultimaLargura = '';

    // O terreno pede-se só depois de o bairro aparecer, para não tirar
    // nada ao arranque.
    const pedir = () => carregarTerreno().then((t) => { this.terreno = t; }).catch(() => {});
    if ('requestIdleCallback' in window) {
        window.requestIdleCallback(pedir, { timeout: 8000 });
    } else {
        setTimeout(pedir, 3000);
    }
};

MapScale.prototype.update = function(dt) {
    if (!this.scaleElement) return;

    this.timer += dt;
    if (this.timer < INTERVALO) return;
    this.timer = 0;

    const metrosPorPixel = this.metrosPorPixel();
    if (!(metrosPorPixel > 0) || !isFinite(metrosPorPixel)) {
        this.scaleElement.style.display = 'none';
        return;
    }

    const distanciaAlvo = metrosPorPixel * BARRA_ALVO;
    const mag = Math.pow(10, Math.floor(Math.log10(distanciaAlvo)));
    const mantissa = distanciaAlvo / mag;
    let redondo = 1;
    if (mantissa >= 5) redondo = 5;
    else if (mantissa >= 2) redondo = 2;
    const distancia = parseFloat((redondo * mag).toPrecision(4));

    const largura = (distancia / metrosPorPixel).toFixed(0) + 'px';
    const texto = distancia >= 1000 ? (distancia / 1000) + ' km' : distancia + ' m';
    if (largura !== this.ultimaLargura) {
        this.scaleElement.style.width = largura;
        this.ultimaLargura = largura;
    }
    if (this.textElement && texto !== this.ultimoTexto) {
        this.textElement.textContent = texto;
        this.ultimoTexto = texto;
    }
    this.scaleElement.style.display = 'flex';
};

/**
 * Quantos metros verdadeiros cabem num píxel do ecrã, de lado, no sítio
 * do bairro que está no meio do ecrã. Ou nada, se lá só houver céu.
 *
 * Um segmento deitado de lado, a `d` da câmara pela direcção para
 * onde ela olha, ocupa no ecrã `focal / d` píxeis por unidade da cena —
 * seja qual for a inclinação da câmara (o lado da câmara é sempre
 * paralelo ao chão: ela não tomba).
 *
 * @returns {number|null}
 */
MapScale.prototype.metrosPorPixel = function() {
    const camara = this.entity.camera;
    const tela = this.app.graphicsDevice.canvas;
    const largura = tela.clientWidth || window.innerWidth;
    const altura = tela.clientHeight || window.innerHeight;
    if (!camara || !(largura > 0) || !(altura > 0)) return null;

    const meiaAbertura = Math.tan(camara.fov * pc.math.DEG_TO_RAD / 2);
    // A distância focal em píxeis do ecrã (os do CSS, como a barra).
    const focal = camara.horizontalFov ? (largura / 2) / meiaAbertura : (altura / 2) / meiaAbertura;

    const o = this.entity.getPosition();
    const frente = this.entity.forward;
    const d = distanciaAoChao(this.terreno, o, frente);
    if (d === null) return null;

    return d * metrosPorUnidadeDeLado(this.terreno, this.entity.right) / focal;
};

/**
 * Quantos metros do terreno mede um metro da cena na direcção do lado da
 * câmara (a da barra).
 *
 * @param {object|null} t - O terreno (ou nada, se ainda não chegou).
 * @param {pc.Vec3} lado - O lado direito da câmara.
 * @returns {number}
 */
function metrosPorUnidadeDeLado(t, lado) {
    const G = t && t.metros;
    const h = Math.hypot(lado.x, lado.z);
    if (!G || !(h > 1e-6)) return 1;
    const x = lado.x / h;
    const z = lado.z / h;
    return Math.hypot(G[0][0] * x + G[0][1] * z, G[1][0] * x + G[1][1] * z);
}

/**
 * A distância, pelo raio, da câmara à superfície. Ou nada, se o raio não lhe
 * bater até ao `ALCANCE`.
 *
 * @param {object|null} t - O terreno (ou nada, se ainda não chegou).
 * @param {pc.Vec3} o - Onde está a câmara.
 * @param {pc.Vec3} r - A direcção do raio, de comprimento um.
 * @returns {number|null}
 */
function distanciaAoChao(t, o, r) {
    if (!t) {
        if (!(r.y < -1e-6)) return null;
        const s = (CHAO_PROVISORIO - o.y) / r.y;
        return s > 0 && s < ALCANCE ? s : null;
    }

    const acimaEm = s => o.y + r.y * s - alturaDoChao(t, o.x + r.x * s, o.z + r.z * s);

    let antes = 0;
    let acimaAntes = acimaEm(0);
    // Ao rés do chão, entre casas ou debaixo de uma árvore, a câmara pode
    // estar por baixo da superfície (que é alisada a 4 m): sai-se dela
    // primeiro, pelo raio, e só depois se procura onde ele bate.
    while (!(acimaAntes > 0)) {
        antes += t.passo * 0.25;
        if (antes > t.passo * 8) return null;
        acimaAntes = acimaEm(antes);
    }

    // Anda-se pelo raio aos passos — miúdos perto da superfície, maiores
    // quando a câmara está alta e ela longe — até se passar para baixo dela.
    while (antes < ALCANCE) {
        const passo = Math.max(t.passo * 0.5, acimaAntes * 0.5);
        const depois = Math.min(ALCANCE, antes + passo);
        const acimaDepois = acimaEm(depois);
        if (acimaDepois <= 0) {
            // Entre os dois, aperta-se até ao centímetro.
            let a = antes;
            let b = depois;
            for (let i = 0; i < 24 && b - a > 0.01; i++) {
                const m = (a + b) / 2;
                if (acimaEm(m) > 0) a = m; else b = m;
            }
            return (a + b) / 2;
        }
        if (depois >= ALCANCE) break;
        antes = depois;
        acimaAntes = acimaDepois;
    }
    return null;
}

/**
 * A altura da superfície (o y da cena) num ponto x, z: entre os quatro pontos da
 * grelha à volta; fora dela, o da beira.
 */
function alturaDoChao(t, x, z) {
    const i = Math.min(t.colunas - 1.001, Math.max(0, (x - t.x0) / t.passo));
    const j = Math.min(t.linhas - 1.001, Math.max(0, (z - t.z0) / t.passo));
    const i0 = Math.floor(i);
    const j0 = Math.floor(j);
    const fi = i - i0;
    const fj = j - j0;
    const a = t.alturas;
    const c = t.colunas;
    const h = k => a[k] * t.escala + t.base;
    const k = j0 * c + i0;
    return (h(k) * (1 - fi) + h(k + 1) * fi) * (1 - fj) +
        (h(k + c) * (1 - fi) + h(k + c + 1) * fi) * fj;
}

let pedido = null;

/**
 * O terreno do LiDAR, posto na cena: uma grelha de alturas em x, z.
 *
 * @returns {Promise<object>}
 */
function carregarTerreno() {
    if (!pedido) {
        pedido = fetch(TERRENO).then(r => r.json()).then(meta =>
            fetch(new URL(meta.ficheiro, new URL(TERRENO, location.href))).then(r => r.arrayBuffer()).then((buf) => {
                const alturas = new Uint16Array(buf);
                if (alturas.length !== meta.colunas * meta.linhas) throw new Error('terreno incompleto');
                return { ...meta, alturas };
            }));
        pedido.catch(() => { pedido = null; });
    }
    return pedido;
}
