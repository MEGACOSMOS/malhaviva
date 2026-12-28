/**
 * As cenas: um bocado do bairro em manchas (gaussian splat), à altura dos
 * olhos, para percorrer a pé.
 *
 * A cena tem três níveis de pormenor, do pé de quem anda para longe:
 *
 *  1. as manchas boas;
 *  2. as manchas leves — menos de um quinto das boas, muito mais toscas —,
 *     até `MULTIPLICADOR_LOD` vezes mais longe;
 *  3. daí para lá, uma malha de polígonos com a fotografia da rua colada.
 *
 * Entre os dois últimos não há um corte: na segunda metade do caminho até à
 * malha as manchas vão-se desfazendo por cima dela. A fotografia da malha foi
 * tirada às próprias manchas, para as cores serem as mesmas.
 *
 * As manchas não tapam tudo: por entre elas vê-se um pouco do que está atrás.
 * Por isso a malha só aparece onde faz falta: ao longe e, ao perto, no chão
 * do meio da rua; nunca atrás de outra parede, nem para lá das pontas da rua,
 * onde ela são cacos e ficam sempre as manchas.
 *
 * Até onde vão as manchas boas não é fixo: começa em `DISTANCIA_LOD` metros e
 * afina-se pela fluidez, com o mesmo afinador do bairro (ver
 * distancia-pela-fluidez.mjs). Um aparelho folgado acaba com a rua toda no
 * pormenor bom; um que engasgue recua até `DISTANCIA_MINIMA`. O resto — as
 * manchas leves e a malha — vai atrás, na mesma proporção.
 *
 * Os dois primeiros vêm no mesmo ficheiro partido aos pedaços (SOG em
 * fluxo, `lod-meta.json`), e o motor vai buscar só os pedaços de que
 * precisa. A malha é um GLB, com a fotografia dela num ficheiro ao lado.
 *
 * As medidas são metros a sério: a reconstrução foi feita com a escala dos
 * sensores da câmara.
 */
import * as pc from '/motor/playcanvas-2.21.4.min.mjs';
import { criarAfinadorDaDistancia } from './distancia-pela-fluidez.mjs?v=1';
import { prepararMalha, prepararMira, Piramide } from './clicar-para-ir.mjs?v=1';

/** As cenas que há. A pasta tem a versão no nome: os ficheiros de uma pasta nunca mudam (ver _headers). */
export const CENAS = {
    'rua-v': { nome: 'Rua V', pasta: '/cenas/rua-v-8/', partida: 4 }
};

// São estes números que mandam no pormenor. Os outros saem deles.
/** Até onde vão as manchas boas ao abrir, em metros a contar dos olhos. Daí em diante afina-se pela fluidez. */
const DISTANCIA_LOD = 6;
/** O mínimo a que elas recuam num aparelho que engasgue: dois terços, como no modo Alto do bairro. */
const DISTANCIA_MINIMA = 4;
/** Mais do que isto não acrescenta nada: de uma ponta à outra da rua são 54 metros. */
const DISTANCIA_MAXIMA = 60;
/** Quantas vezes mais longe do que as boas vão as manchas leves. */
const MULTIPLICADOR_LOD = 3;
/** Com que pressa se passa de uma distância para outra (por segundo): desliza, para não se ver a rua a saltar. */
const PRESSA_DA_DISTANCIA = 3;

/**
 * Onde as manchas leves dão lugar à malha.
 *
 * @param {number} distancia - Até onde vão as manchas boas, em metros.
 * @returns {{comeca: number, acaba: number, entra: number[]}} Onde as manchas começam a desfazer-se, onde acabam, e entre que distâncias aparece a malha por trás delas, ainda elas a tapam quase toda. Este último é um espaço curto: mais comprido, vê-se o grão nas beiras dos postes.
 */
const passagemParaAMalha = (distancia) => {
    const acaba = distancia * MULTIPLICADOR_LOD;
    const comeca = acaba / 2;
    return { comeca, acaba, entra: [comeca * 1.25, comeca * 1.25 + 0.2] };
};
/**
 * Ao perto, da malha só se desenha o chão do meio da rua, onde as manchas são
 * ralas: até estes metros para cada lado da linha do meio, ou até às paredes,
 * onde a rua é mais estreita. Mais para fora as manchas já tapam tudo, e está
 * lá o chão de dentro das casas, que se via através das paredes.
 */
const MEIO_DA_RUA = 4;
/** Desfaz-se antes de lá chegar, aos poucos, na cor do fundo: a partir desta parte da largura. */
const MEIO_DA_RUA_INTEIRO = 0.7;
/** Quanto antes de uma parede acaba, em metros. */
const FOLGA_DAS_PAREDES = 0.3;
/** Quanto continua para lá das pontas do caminho, se não houver lá uma parede, em metros: dali ainda se vê o chão. */
const CHAO_ALEM_DAS_PONTAS = 9;
/** E só o que está à altura do chão, a menos destes metros dele: acima são degraus, caixotes, soleiras. */
const ALTURA_DO_CHAO = 0.3;
/**
 * Para lá das pontas do caminho não houve câmara, e a malha são cacos: entre
 * estes metros depois de cada ponta ela some, e daí para lá ficam sempre as
 * manchas, por mais longe que estejam. Só o chão da rua continua.
 */
const SO_MANCHAS = [1, 3];
/**
 * Da malha só se vê a primeira superfície: o que está mais do que isto atrás
 * dela, em metros, não se desenha (ver `medirPrimeiraSuperficie`).
 */
const ATRAS_DE_OUTRA = 0.3;
/** A beira de uma parede, em metros, onde não se esconde o que está por trás: a malha e as manchas não acabam no mesmo sítio, e ficava uma risca de céu entre elas. */
const BEIRA_DAS_PAREDES = 0.08;
/** Quanto deixa passar uma parede de manchas bem cheia (ver MANCHAS_VS). */
const O_QUE_PASSA = 0.1;

/** A altura dos olhos acima do chão, em metros. */
const ALTURA_DOS_OLHOS = 1.6;
/** Quanto se pode sair da linha do meio da rua, em metros: fora dela não houve câmara, e a imagem desfaz-se. */
const LARGURA_DO_CAMINHO = 0.9;
/** Quantos pontos do caminho se tiram em cada ponta (são de 60 em 60 cm): mesmo no fim, fica-se com a cara na parede. */
const PONTAS_DO_CAMINHO = 2;
/** A passo, em metros por segundo. */
const PASSO_POR_SEGUNDO = 1.9;
/** Quantas vezes mais depressa se anda com o Shift: o dobro, como no bairro. */
const VEZES_MAIS_DEPRESSA = 2;
/** Clicar no chão leva até lá. Tudo o que estiver mais alto do que isto acima dele, em metros, é uma parede ou uma porta: pára-se antes. */
const AINDA_E_CHAO = 0.35;
/** Quanto fica por andar até uma parede ou uma porta: esta parte do caminho, como no bairro. */
const FICA_POR_ANDAR = 0.3;
/** E ela fica dentro desta parte do ecrã, a contar do meio para o lado. */
const FICA_A_VISTA = 0.8;
/** Quanto se vira com as setas, em radianos por segundo. */
const VOLTA_POR_SEGUNDO = 1.5;
/** Quanto se pode olhar para cima e para baixo, em radianos. */
const LIMITE_VERTICAL = 1.2;

// O céu do dia em que se filmou: a cor do meio das fotografias, mais claro
// junto ao horizonte.
const CEU_EM_BAIXO = [0.78, 0.85, 0.94];
const CEU_EM_CIMA = [0.45, 0.62, 0.89];
const CHAO_AO_LONGE = [0.58, 0.52, 0.46];

const FUNDO_VS = `
attribute vec3 vertex_position;
varying vec2 vPonto;
void main(void) {
    vPonto = vertex_position.xy;
    gl_Position = vec4(vertex_position.xy, 0.0, 1.0);
}`;

// A cor do fundo, conforme a altura para onde se olha: o céu e, abaixo do
// horizonte, a cor do chão ao longe.
const COR_DO_FUNDO = `
uniform vec3 uCeuEmBaixo;
uniform vec3 uCeuEmCima;
uniform vec3 uChaoAoLonge;
vec3 corDoFundo(float alto) {
    vec3 ceu = mix(uCeuEmBaixo, uCeuEmCima, smoothstep(0.0, 0.75, alto));
    return mix(ceu, uChaoAoLonge, smoothstep(0.02, -0.12, alto));
}`;

const FUNDO_FS = `
precision highp float;
varying vec2 vPonto;
uniform vec4 uOlhar;
${COR_DO_FUNDO}
void main(void) {
    vec3 raio = vec3(vPonto * uOlhar.xy, -1.0);
    float alto = (raio.y * uOlhar.w + uOlhar.z) / length(raio);
    gl_FragColor = vec4(corDoFundo(alto), 1.0);
}`;

// Se um sítio está para lá de uma das pontas do caminho (ver SO_MANCHAS): 0
// na rua, 1 lá fora. De cada ponta: para onde a rua continuava, em x e z, e
// a que distância fica ela nessa direção.
const ALEM_DAS_PONTAS = `
uniform vec3 uPontaA;
uniform vec3 uPontaB;
float alemDasPontas(vec3 sitio) {
    float a = dot(sitio.xz, uPontaA.xy) - uPontaA.z;
    float b = dot(sitio.xz, uPontaB.xy) - uPontaB.z;
    return smoothstep(${SO_MANCHAS[0].toFixed(1)}, ${SO_MANCHAS[1].toFixed(1)}, max(a, b));
}`;

// A malha fica um metro e vinte atrás de onde está, só para as contas de
// quem tapa quem: as manchas desenham-se sempre por cima dela, em vez de
// ficarem metade à frente e metade atrás.
const MALHA_VS = `
attribute vec3 vertex_position;
attribute vec2 vertex_texCoord0;
attribute vec2 vertex_texCoord1;
uniform mat4 matrix_model;
uniform mat4 matrix_viewProjection;
uniform vec3 uOlho;
varying vec2 vUv;
varying vec2 vNaRua;
varying vec3 vSitio;
void main(void) {
    vec4 sitio = matrix_model * vec4(vertex_position, 1.0);
    vSitio = sitio.xyz;
    vUv = vertex_texCoord0;
    vNaRua = vertex_texCoord1;
    gl_Position = matrix_viewProjection * sitio;
    vec3 raio = sitio.xyz - uOlho;
    vec4 atras = matrix_viewProjection * vec4(sitio.xyz + normalize(raio) * 1.2, 1.0);
    if (gl_Position.w > 0.1) gl_Position.z = atras.z / atras.w * gl_Position.w;
}`;

// A malha entra ponto a ponto, num grão fino, enquanto as manchas ainda a
// tapam: assim a linha onde ela começa não fica marcada nas paredes. Ao
// perto só se desenha o chão do meio da rua (ver MEIO_DA_RUA): as manchas
// dele são ralas, e o que passa por entre elas é o próprio chão. Nas beiras
// desfaz-se liso, na cor do fundo: ali não há manchas que tapem o grão.
//
// E nunca se desenha o que está atrás de outra parede da malha, mesmo que
// essa, por estar perto, não se desenhe: as manchas dela deixam passar um
// pouco, e viam-se nela os triângulos do que está dentro das casas.
const MALHA_FS = `
precision highp float;
varying vec2 vUv;
varying vec2 vNaRua;
varying vec3 vSitio;
uniform vec3 uOlho;
uniform sampler2D uFotografia;
uniform vec2 uEntra;
uniform vec2 uMeioDaRua;
uniform sampler2D uPrimeira;
uniform vec4 uTela;
uniform vec2 uEscondido;
${COR_DO_FUNDO}
${ALEM_DAS_PONTAS}
float primeira(vec2 onde) {
    vec4 lido = texture2D(uPrimeira, onde);
    return (lido.r * 255.0 * 256.0 + lido.g * 255.0) / 65536.0 * 128.0;
}
bool escondido(float longe) {
    vec2 aqui = gl_FragCoord.xy * uTela.xy;
    float frente = primeira(aqui);
    float limite = longe - uEscondido.x;
    if (frente >= limite) return false;
    vec2 beira = uTela.zw * uEscondido.y / max(frente, 0.3);
    return primeira(aqui + vec2(beira.x, 0.0)) < limite && primeira(aqui - vec2(beira.x, 0.0)) < limite
        && primeira(aqui + vec2(0.0, beira.y)) < limite && primeira(aqui - vec2(0.0, beira.y)) < limite;
}
void main(void) {
    float grao = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float meio = abs(vNaRua.y) < uMeioDaRua.y ? 1.0 - smoothstep(uMeioDaRua.x, 1.0, abs(vNaRua.x)) : 0.0;
    float longe = distance(vSitio, uOlho);
    bool aoLonge = smoothstep(uEntra.x, uEntra.y, longe) * (1.0 - alemDasPontas(vSitio)) > grao;
    if ((!aoLonge && meio <= 0.0) || escondido(longe)) discard;
    vec3 cor = texture2D(uFotografia, vUv).rgb;
    if (!aoLonge) cor = mix(corDoFundo((vSitio.y - uOlho.y) / longe), cor, meio);
    gl_FragColor = vec4(cor, 1.0);
}`;

// A que distância está a primeira superfície da malha: não é para se ver, é
// para a malha se medir por ela. Vai em dois bytes, até 128 metros.
const PRIMEIRA_VS = `
attribute vec3 vertex_position;
uniform mat4 matrix_model;
uniform mat4 matrix_viewProjection;
varying vec3 vSitio;
void main(void) {
    vec4 sitio = matrix_model * vec4(vertex_position, 1.0);
    vSitio = sitio.xyz;
    gl_Position = matrix_viewProjection * sitio;
}`;

const PRIMEIRA_FS = `
precision highp float;
varying vec3 vSitio;
uniform vec3 uOlho;
void main(void) {
    float longe = min(distance(vSitio, uOlho) / 128.0, 0.9999) * 256.0;
    gl_FragColor = vec4(floor(longe) / 255.0, floor(fract(longe) * 256.0) / 255.0, 0.0, 1.0);
}`;

// As manchas desfazem-se por cima da malha entre os dois limites.
//
// Uma parede é feita de muitas manchas umas por cima das outras. Se cada uma
// perdesse metade da força, a parede quase não mudava, e no fim sumia de uma
// vez. Por isso a conta faz-se ao que a parede deixa passar: a meio do
// caminho, vê-se metade de manchas e metade de malha.
const MANCHAS_VS = `
uniform vec4 uCenaOlho;
uniform vec4 uCenaPassagem;
${ALEM_DAS_PONTAS}
void modifySplatCenter(inout vec3 center) {}
void modifySplatRotationScale(vec3 originalCenter, vec3 modifiedCenter, inout vec4 rotation, inout vec3 scale) {}
void modifySplatColor(vec3 center, inout vec4 color) {
    float fica = 1.0 - smoothstep(uCenaPassagem.x, uCenaPassagem.y, distance(center, uCenaOlho.xyz));
    fica = max(fica, alemDasPontas(center));
    if (fica >= 1.0) return;
    float passa = uCenaPassagem.z;
    float quanto = log(1.0 - fica * (1.0 - passa)) / log(passa);
    color.a = 1.0 - pow(1.0 - min(color.a, 1.0 - passa), quanto);
}`;

/**
 * Carrega um ficheiro da cena pelo motor.
 *
 * @param {pc.Application} app - A aplicação 3D.
 * @param {string} tipo - O tipo do ficheiro para o motor.
 * @param {string} endereco - Onde está.
 * @returns {Promise<pc.Asset>} O ficheiro, pronto a usar.
 */
function carregar(app, tipo, endereco) {
    return new Promise((pronto, falhou) => {
        const ficheiro = new pc.Asset(endereco, tipo, { url: endereco });
        ficheiro.once('load', () => pronto(ficheiro));
        ficheiro.once('error', (erro) => falhou(new Error(String(erro))));
        app.assets.add(ficheiro);
        app.assets.load(ficheiro);
    });
}

/**
 * Quantas manchas há agora em jogo. É por aqui que o afinador sabe se alargar
 * a distância ainda acrescenta alguma coisa.
 *
 * @param {pc.Application} app - A aplicação 3D.
 * @returns {number} As manchas, ou 0 se o motor não o disser.
 */
function manchasEmJogo(app) {
    try {
        for (const daCamara of app.renderer.gsplatDirector.camerasMap.values()) {
            for (const daCamada of daCamara.layersMap.values()) {
                const mundo = daCamada.gsplatManager && daCamada.gsplatManager.world;
                const agora = mundo && mundo._octreeInstances && mundo._octreeInstances.size && mundo.getState(mundo.currentVersion);
                if (agora) return agora.totalActiveSplats;
            }
        }
    } catch (e) { /* o motor guarda-o de outra maneira */ }
    return 0;
}

/**
 * O caminho por onde se anda: a linha do meio da rua, com a altura do chão
 * em cada ponto.
 */
class Caminho {
    /** @param {number[][]} pontos - Cada ponto: x, altura do chão, z. */
    constructor(pontos) {
        this.pontos = pontos;
        /** A quantos metros do princípio fica cada ponto. */
        this.metros = [0];
        for (let i = 1; i < pontos.length; i++) {
            this.metros.push(this.metros[i - 1] + Math.hypot(pontos[i][0] - pontos[i - 1][0], pontos[i][2] - pontos[i - 1][2]));
        }
    }

    /**
     * O sítio da linha do meio que fica a tantos metros do princípio.
     *
     * @param {number} metros - Quantos metros, pela rua.
     * @returns {{x: number, z: number}} O sítio.
     */
    aos(metros) {
        let i = 1;
        while (i < this.pontos.length - 1 && this.metros[i] < metros) i++;
        const a = this.pontos[i - 1];
        const b = this.pontos[i];
        const t = Math.min(1, Math.max(0, (metros - this.metros[i - 1]) / (this.metros[i] - this.metros[i - 1] || 1)));
        return { x: a[0] + (b[0] - a[0]) * t, z: a[2] + (b[2] - a[2]) * t };
    }

    /**
     * O sítio do caminho mais perto de um ponto qualquer.
     *
     * @param {number} x - O ponto, em x.
     * @param {number} z - O ponto, em z.
     * @returns {{x: number, z: number, chao: number, longe: number, lado: number, troco: number, metros: number}} O sítio, a altura do chão lá, a que distância fica, de que lado do caminho está o ponto (1 ou -1), em que troço dele, e quantos metros são até lá desde o princípio da rua.
     */
    maisPerto(x, z) {
        let melhor = { x, z, chao: 0, longe: Infinity, lado: 1, troco: 0, metros: 0 };
        for (let i = 1; i < this.pontos.length; i++) {
            const a = this.pontos[i - 1];
            const b = this.pontos[i];
            const dx = b[0] - a[0];
            const dz = b[2] - a[2];
            const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[2]) * dz) / (dx * dx + dz * dz || 1)));
            const px = a[0] + dx * t;
            const pz = a[2] + dz * t;
            const longe = Math.hypot(x - px, z - pz);
            if (longe < melhor.longe) {
                melhor = {
                    x: px,
                    z: pz,
                    chao: a[1] + (b[1] - a[1]) * t,
                    longe,
                    lado: dx * (z - pz) - dz * (x - px) < 0 ? -1 : 1,
                    troco: t < 0.5 ? i - 1 : i,
                    metros: this.metros[i - 1] + (this.metros[i] - this.metros[i - 1]) * t
                };
            }
        }
        return melhor;
    }

    /**
     * Traz um ponto para dentro do caminho, se ele tiver saído.
     *
     * @param {number} x - O ponto, em x.
     * @param {number} z - O ponto, em z.
     * @returns {{x: number, z: number, chao: number}} O ponto, já dentro.
     */
    dentro(x, z) {
        const perto = this.maisPerto(x, z);
        if (perto.longe <= LARGURA_DO_CAMINHO) return { x, z, chao: perto.chao };
        const quanto = LARGURA_DO_CAMINHO / perto.longe;
        return { x: perto.x + (x - perto.x) * quanto, z: perto.z + (z - perto.z) * quanto, chao: perto.chao };
    }
}

/**
 * O chão do meio da rua: a linha por onde se andou, prolongada nas pontas, e
 * em cada ponto dela quanto há de rua livre para cada lado.
 *
 * @param {number[][]} percurso - A linha toda, com as pontas: x, altura do chão, z.
 * @param {function(pc.Vec3, pc.Vec3): number} bate - Onde bate um raio na malha (ver `prepararMalha`).
 * @returns {{linha: Caminho, larguras: number[][]}} A linha, e a largura de cada ponto para o lado de -1 e para o de 1.
 */
function medirOChaoDaRua(percurso, bate) {
    const de = new pc.Vec3();
    const para = new pc.Vec3();
    const prolongar = (ponta, antes) => {
        const novos = [];
        let [x, chao, z] = ponta;
        const tamanho = Math.hypot(x - antes[0], z - antes[2]) || 1;
        const dx = (x - antes[0]) / tamanho;
        const dz = (z - antes[2]) / tamanho;
        const livre = bate(de.set(x, chao + 1, z), para.set(dx, 0, dz)) - FOLGA_DAS_PAREDES;
        for (let m = 0.6; m <= Math.min(CHAO_ALEM_DAS_PONTAS, livre); m += 0.6) {
            x += dx * 0.6;
            z += dz * 0.6;
            // A altura do chão lá; se der um salto, é outra coisa.
            const alto = chao + 1.6 - bate(de.set(x, chao + 1.6, z), para.set(0, -1, 0));
            if (Math.abs(alto - chao) < ALTURA_DO_CHAO) chao = alto;
            novos.push([x, chao, z]);
        }
        return novos;
    };
    const fim = percurso.length - 1;
    const pontos = [
        ...prolongar(percurso[0], percurso[4]).reverse(),
        ...percurso,
        ...prolongar(percurso[fim], percurso[fim - 4])
    ];
    const larguras = pontos.map(([x, chao, z], i) => {
        const a = pontos[Math.max(0, i - 1)];
        const b = pontos[Math.min(pontos.length - 1, i + 1)];
        const tamanho = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
        return [-1, 1].map((lado) => {
            para.set(-(b[2] - a[2]) / tamanho * lado, 0, (b[0] - a[0]) / tamanho * lado);
            const livre = Math.min(...[0.5, 1].map((alto) => bate(de.set(x, chao + alto, z), para)));
            return Math.max(0.4, Math.min(MEIO_DA_RUA, livre - FOLGA_DAS_PAREDES));
        });
    });
    // Entre dois pontos medidos pode haver uma esquina: vale o mais estreito dos vizinhos.
    const estreitas = larguras.map((_, i) => [0, 1].map((lado) => Math.min(
        ...larguras.slice(Math.max(0, i - 1), i + 2).map((l) => l[lado]))));
    return { linha: new Caminho(pontos), larguras: estreitas };
}

/**
 * Junta a cada canto da malha o sítio dele na rua: a que parte da largura da
 * rua está, a contar da linha do meio (1 é a beira; negativo, de um dos
 * lados: assim um triângulo que a atravesse passa mesmo pelo zero), e a que
 * altura do chão. É por aí que se sabe o que é o chão do meio da rua (ver
 * MALHA_FS).
 *
 * @param {pc.Application} app - A aplicação 3D.
 * @param {pc.MeshInstance} peca - A malha, já no sítio. Fica com uma igual, mais isto.
 * @param {{linha: Caminho, larguras: number[][]}} chaoDaRua - O chão do meio da rua (ver `medirOChaoDaRua`).
 */
function situarNaRua(app, peca, { linha, larguras }) {
    const posicoes = [];
    const fotografia = [];
    const indices = [];
    peca.mesh.getPositions(posicoes);
    peca.mesh.getUvs(0, fotografia);
    peca.mesh.getIndices(indices);
    // O ficheiro guarda-as em números inteiros, até 65535.
    const inteiros = peca.mesh.vertexBuffer.format.elements.some((e) => e.name === pc.SEMANTIC_TEXCOORD0 && e.normalize);
    const naRua = new Float32Array(posicoes.length / 3 * 2);
    const lugar = peca.node.getWorldTransform();
    const ponto = new pc.Vec3();
    for (let i = 0, k = 0; i < posicoes.length; i += 3) {
        lugar.transformPoint(ponto.set(posicoes[i], posicoes[i + 1], posicoes[i + 2]), ponto);
        const perto = linha.maisPerto(ponto.x, ponto.z);
        naRua[k++] = perto.longe * perto.lado / larguras[perto.troco][perto.lado < 0 ? 0 : 1];
        naRua[k++] = ponto.y - perto.chao;
    }
    const malha = new pc.Mesh(app.graphicsDevice);
    malha.setPositions(posicoes);
    malha.setUvs(0, inteiros ? fotografia.map((n) => n / 65535) : fotografia);
    malha.setUvs(1, naRua);
    malha.setIndices(indices);
    malha.update();
    peca.mesh = malha;
}

/**
 * Antes de cada imagem, mede a que distância está a primeira superfície da
 * malha em cada ponto do ecrã, com uma câmara à parte e metade da resolução.
 *
 * @param {pc.Application} app - A aplicação 3D.
 * @param {pc.MeshInstance[]} pecas - As peças da malha.
 * @param {pc.Entity} camara - A câmara por onde se vê.
 * @param {pc.ShaderMaterial} material - O material da malha, que se guia por esta medida.
 * @returns {function(number[]): void} A chamar a cada imagem, com o sítio dos olhos, já com a câmara no lugar.
 */
function medirPrimeiraSuperficie(app, pecas, camara, material) {
    const medida = new pc.ShaderMaterial({
        uniqueName: 'CenaPrimeira',
        vertexGLSL: PRIMEIRA_VS,
        fragmentGLSL: PRIMEIRA_FS,
        attributes: { vertex_position: pc.SEMANTIC_POSITION }
    });
    medida.cull = pc.CULLFACE_NONE;
    medida.update();
    const camada = new pc.Layer({ name: 'primeira-superficie' });
    app.scene.layers.push(camada);

    const tela = app.graphicsDevice;
    const metade = () => [Math.max(1, Math.ceil(tela.width / 2)), Math.max(1, Math.ceil(tela.height / 2))];
    const [largura, altura] = metade();
    const imagem = new pc.Texture(tela, {
        name: 'primeira-superficie',
        width: largura,
        height: altura,
        format: pc.PIXELFORMAT_RGBA8,
        mipmaps: false,
        minFilter: pc.FILTER_NEAREST,
        magFilter: pc.FILTER_NEAREST,
        addressU: pc.ADDRESS_CLAMP_TO_EDGE,
        addressV: pc.ADDRESS_CLAMP_TO_EDGE
    });
    const alvo = new pc.RenderTarget({ name: 'primeira-superficie', colorBuffer: imagem, depth: true });
    material.setParameter('uPrimeira', imagem);
    material.setParameter('uEscondido', [ATRAS_DE_OUTRA, BEIRA_DAS_PAREDES]);

    pecas.forEach((m) => {
        const copia = new pc.Entity('primeira-superficie');
        copia.addComponent('render', {
            meshInstances: [new pc.MeshInstance(m.mesh, medida)],
            layers: [camada.id],
            castShadows: false,
            receiveShadows: false
        });
        // À parte, e não dentro da malha: quem clica para ir faz a conta com
        // tudo o que lá estiver dentro (ver `prepararMalha`).
        copia.setPosition(m.node.getPosition());
        copia.setRotation(m.node.getRotation());
        copia.setLocalScale(m.node.getWorldTransform().getScale());
        app.root.addChild(copia);
    });
    const { nearClip, farClip } = camara.camera;
    const olho = new pc.Entity('camara-da-primeira-superficie');
    olho.addComponent('camera', {
        layers: [camada.id],
        priority: -1,
        renderTarget: alvo,
        clearColor: new pc.Color(1, 1, 1, 1),
        nearClip,
        farClip,
        aspectRatioMode: pc.ASPECT_MANUAL
    });
    camara.addChild(olho);

    return (sitio) => {
        const [l, a] = metade();
        if (l !== alvo.width || a !== alvo.height) alvo.resize(l, a);
        const { fov } = camara.camera;
        const forma = tela.width / Math.max(1, tela.height);
        olho.camera.fov = fov;
        olho.camera.aspectRatio = forma;
        medida.setParameter('uOlho', sitio);
        // De pontos do ecrã para a imagem da medida; e o tamanho de um metro,
        // visto a um metro.
        const metro = 0.5 / Math.tan(fov * Math.PI / 360);
        material.setParameter('uTela', [1 / tela.width, 1 / tela.height, metro / forma, metro]);
    };
}

/**
 * Abre uma cena numa tela.
 *
 * @param {HTMLCanvasElement} tela - Onde desenhar.
 * @param {string} qual - A cena, pelo nome em `CENAS`.
 * @returns {Promise<object>} A cena, já com a primeira vista desenhada: `cabeca` (para onde se olha), `andar`, `segurar`, `largar`, `depressa`, `apontar`, `irAte` e `estado`.
 */
export async function abrirCena(tela, qual) {
    const dados = CENAS[qual];
    if (!dados) throw new Error('Não há nenhuma cena com o nome "' + qual + '".');

    const app = new pc.Application(tela, {
        graphicsDeviceOptions: { antialias: false, alpha: false, powerPreference: 'high-performance' }
    });
    app.graphicsDevice.maxPixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    app.setCanvasFillMode(pc.FILLMODE_FILL_WINDOW);
    app.setCanvasResolution(pc.RESOLUTION_AUTO);
    window.addEventListener('resize', () => { app.resizeCanvas(); acordar(); });

    const [manchas, malha, fotografia, percurso] = await Promise.all([
        carregar(app, 'gsplat', dados.pasta + 'lod-meta.json'),
        carregar(app, 'container', dados.pasta + 'longe.glb'),
        carregar(app, 'texture', dados.pasta + 'longe.webp'),
        fetch(dados.pasta + 'percurso.json')
            .then((r) => { if (!r.ok) throw new Error('percurso ' + r.status); return r.json(); })
            .then((j) => j.percurso)
    ]);
    const caminho = new Caminho(percurso.slice(PONTAS_DO_CAMINHO, -PONTAS_DO_CAMINHO));

    // ---- A malha, ao longe ----
    fotografia.resource.anisotropy = 4;
    const materialDaMalha = new pc.ShaderMaterial({
        uniqueName: 'CenaMalha',
        vertexGLSL: MALHA_VS,
        fragmentGLSL: MALHA_FS,
        attributes: { vertex_position: pc.SEMANTIC_POSITION, vertex_texCoord0: pc.SEMANTIC_TEXCOORD0, vertex_texCoord1: pc.SEMANTIC_TEXCOORD1 }
    });
    materialDaMalha.cull = pc.CULLFACE_NONE;
    materialDaMalha.setParameter('uFotografia', fotografia.resource);
    const pontas = [[0, 4], [-1, -5]].map(([ponta, antes]) => {
        const p = caminho.pontos.at(ponta);
        const a = caminho.pontos.at(antes);
        const tamanho = Math.hypot(p[0] - a[0], p[2] - a[2]) || 1;
        const x = (p[0] - a[0]) / tamanho;
        const z = (p[2] - a[2]) / tamanho;
        return new Float32Array([x, z, p[0] * x + p[2] * z]);
    });
    const porPontas = (material) => {
        material.setParameter('uPontaA', pontas[0]);
        material.setParameter('uPontaB', pontas[1]);
    };
    const porCorDoFundo = (material) => {
        material.setParameter('uCeuEmBaixo', CEU_EM_BAIXO);
        material.setParameter('uCeuEmCima', CEU_EM_CIMA);
        material.setParameter('uChaoAoLonge', CHAO_AO_LONGE);
    };
    porPontas(materialDaMalha);
    porCorDoFundo(materialDaMalha);
    materialDaMalha.setParameter('uMeioDaRua', [MEIO_DA_RUA_INTEIRO, ALTURA_DO_CHAO]);
    materialDaMalha.update();
    const entidadeDaMalha = malha.resource.instantiateRenderEntity();
    const bateNaMalha = prepararMalha(entidadeDaMalha);
    const chaoDaRua = medirOChaoDaRua(percurso, bateNaMalha);
    entidadeDaMalha.findComponents('render').forEach((r) => {
        r.meshInstances.forEach((m) => {
            situarNaRua(app, m, chaoDaRua);
            m.material = materialDaMalha;
        });
    });
    app.root.addChild(entidadeDaMalha);
    const pecasDaMalha = entidadeDaMalha.findComponents('render').flatMap((r) => r.meshInstances);

    // ---- O fundo ----
    const materialDoFundo = new pc.ShaderMaterial({
        uniqueName: 'CenaFundo',
        vertexGLSL: FUNDO_VS,
        fragmentGLSL: FUNDO_FS,
        attributes: { vertex_position: pc.SEMANTIC_POSITION }
    });
    materialDoFundo.cull = pc.CULLFACE_NONE;
    materialDoFundo.depthTest = false;
    materialDoFundo.depthWrite = false;
    porCorDoFundo(materialDoFundo);
    materialDoFundo.update();
    const folha = new pc.Mesh(app.graphicsDevice);
    folha.setPositions([-1, -1, 0, 3, -1, 0, -1, 3, 0]);
    folha.update();
    const pecaDoFundo = new pc.MeshInstance(folha, materialDoFundo);
    pecaDoFundo.cull = false;
    // Antes de tudo o resto.
    pecaDoFundo.drawBucket = 255;
    const fundo = new pc.Entity('fundo');
    fundo.addComponent('render', { meshInstances: [pecaDoFundo] });
    app.root.addChild(fundo);

    // ---- As manchas, ao perto ----
    const materialDasManchas = app.scene.gsplat.material;
    materialDasManchas.getShaderChunks(pc.SHADERLANGUAGE_GLSL).set('gsplatModifyVS', MANCHAS_VS);
    // O motor copia isto uma vez e fica com as mesmas listas na mão: a cada
    // imagem muda-se o que está dentro delas, e nunca se lhe dão outras.
    const passagemDasManchas = new Float32Array(4);
    const olhoDasManchas = new Float32Array(4);
    materialDasManchas.setParameter('uCenaPassagem', passagemDasManchas);
    materialDasManchas.setParameter('uCenaOlho', olhoDasManchas);
    porPontas(materialDasManchas);
    materialDasManchas.update();
    const entidadeDasManchas = new pc.Entity('manchas');
    entidadeDasManchas.addComponent('gsplat', { asset: manchas, unified: true });
    // O motor só volta a escolher os níveis ao fim de um metro andado; aqui
    // um metro é muito.
    app.scene.gsplat.lodUpdateDistance = 0.25;
    app.root.addChild(entidadeDasManchas);

    const camara = new pc.Entity('camara');
    camara.addComponent('camera', { nearClip: 0.08, farClip: 120, clearColor: new pc.Color(0.02, 0.02, 0.04, 1) });
    app.root.addChild(camara);
    const medirPrimeira = medirPrimeiraSuperficie(app, pecasDaMalha, camara, materialDaMalha);

    // ---- Quem anda ----
    const partida = caminho.pontos[dados.partida];
    const adiante = caminho.pontos[dados.partida + 6];
    const cabeca = { volta: Math.atan2(partida[0] - adiante[0], partida[2] - adiante[2]), altura: -0.05 };
    const sitio = { x: partida[0], z: partida[2], y: partida[1] + ALTURA_DOS_OLHOS };
    const destino = { x: sitio.x, z: sitio.z };
    const seguras = new Map();
    let acordadoAte = Infinity;
    const acordar = () => { acordadoAte = Math.max(acordadoAte, performance.now() + 700); app.autoRender = true; };

    // ---- Clicar para ir ----
    const mira = prepararMira(camara.camera, bateNaMalha);
    const piramide = new Piramide(app, camara.camera);
    let rato = null;
    let apontado = null;
    let viagem = null;
    let aCorrer = false;

    // ---- Até onde vai o pormenor ----
    //
    // O afinador diz a distância a pôr; a que está posta vai atrás dela.
    let distancia = 0;
    let aChegar = 0;
    let afinador = null;
    const porDistancia = (nova) => {
        distancia = nova;
        const { comeca, acaba, entra } = passagemParaAMalha(nova);
        passagemDasManchas.set([comeca, acaba, O_QUE_PASSA]);
        materialDaMalha.setParameter('uEntra', entra);
    };
    porDistancia(DISTANCIA_LOD);
    const ligarAfinador = () => {
        afinador = criarAfinadorDaDistancia({
            minimo: DISTANCIA_MINIMA,
            partida: DISTANCIA_LOD,
            // Parado não se desenha, e o tempo das imagens não quer dizer nada.
            parado: () => document.hidden || !app.autoRender,
            ocupado: () => aChegar > 0 || distancia !== afinador.distancia,
            custo: () => manchasEmJogo(app),
            aplicar: (nova) => {
                // Deixá-la crescer para lá da rua não dava mais pormenor, e
                // depois demorava a voltar quando o aparelho engasgasse.
                if (nova > DISTANCIA_MAXIMA) afinador.por(DISTANCIA_MINIMA, DISTANCIA_MAXIMA);
                acordar();
            }
        });
        // Acabou de abrir: as primeiras imagens ainda são de arrumar a casa.
        afinador.por(DISTANCIA_MINIMA, DISTANCIA_LOD);
    };

    /**
     * Dá um passo a partir de onde se vai, para o lado para onde se olha.
     *
     * @param {number} frente - Metros para a frente (negativos, para trás).
     * @param {number} [lado] - Metros para a direita.
     */
    const andar = (frente, lado = 0) => {
        // Quem anda por si já não quer ser levado.
        viagem = null;
        const s = Math.sin(cabeca.volta);
        const c = Math.cos(cabeca.volta);
        const novo = caminho.dentro(destino.x - s * frente + c * lado, destino.z - c * frente - s * lado);
        destino.x = novo.x;
        destino.z = novo.z;
        acordar();
    };

    /** Uma tecla ou um botão que fica em baixo: [frente, lado, volta]. */
    const segurar = (nome, quanto) => { seguras.set(nome, quanto); acordar(); };
    const largar = (nome) => { if (nome === undefined) seguras.clear(); else seguras.delete(nome); };

    /** Com o Shift em baixo anda-se mais depressa, seja com as teclas, com os botões ou a caminho de um sítio. */
    const depressa = (sim) => { aCorrer = sim; };

    /**
     * Onde está o rato, para a pirâmide mostrar aonde levaria um clique.
     *
     * @param {number|null} x - Na tela, da esquerda. Nada, se o rato saiu ou está a arrastar.
     * @param {number} [y] - Na tela, de cima.
     */
    const apontar = (x, y) => {
        rato = x === null ? null : { x, y, novo: true };
        acordar();
    };

    /**
     * Vai a pé até ao que está num ponto do ecrã, sem se virar, como no
     * bairro. No chão, vai mesmo até lá; se for uma parede ou uma porta,
     * pára antes, com ela ainda à vista. Anda-se sempre à mesma velocidade,
     * perto ou longe, e sem sair do caminho.
     *
     * @param {number} x - Na tela, da esquerda.
     * @param {number} y - Na tela, de cima.
     */
    const irAte = (x, y) => {
        const visto = mira(x, y, true);
        if (!visto) return;
        const { sitio: la } = visto;
        const naRua = caminho.maisPerto(la.x, la.z);
        const frenteX = -Math.sin(cabeca.volta);
        const frenteZ = -Math.cos(cabeca.volta);
        const aFrente = Math.max(0, (la.x - destino.x) * frenteX + (la.z - destino.z) * frenteZ);
        let fica = 0;
        if (la.y - naRua.chao > AINDA_E_CHAO) {
            const paraOLado = Math.max(0, naRua.longe - LARGURA_DO_CAMINHO);
            const cimaT = Math.tan(camara.camera.fov * Math.PI / 360);
            const meiaLargura = cimaT * tela.clientWidth / Math.max(1, tela.clientHeight);
            fica = Math.min(aFrente, Math.max(aFrente * FICA_POR_ANDAR, paraOLado / (meiaLargura * FICA_A_VISTA)));
        }
        const ate = caminho.dentro(la.x - frenteX * fica, la.z - frenteZ * fica);
        const linhaDaqui = caminho.maisPerto(destino.x, destino.z);
        const linhaDeLa = caminho.maisPerto(ate.x, ate.z);
        // Vai-se pela linha do meio da rua, para acompanhar as curvas; o que
        // se está desviado dela passa, pelo caminho, ao desvio de lá.
        viagem = {
            visto,
            metros: linhaDaqui.metros,
            x: destino.x - linhaDaqui.x,
            z: destino.z - linhaDaqui.z,
            ate: { metros: linhaDeLa.metros, x: ate.x - linhaDeLa.x, z: ate.z - linhaDeLa.z }
        };
        acordar();
    };

    /** Mais um bocado da viagem. @param {number} passo - Quantos metros. */
    const seguirViagem = (passo) => {
        const { ate } = viagem;
        const falta = Math.hypot(ate.metros - viagem.metros, ate.x - viagem.x, ate.z - viagem.z);
        const parte = falta > passo ? passo / falta : 1;
        viagem.metros += (ate.metros - viagem.metros) * parte;
        viagem.x += (ate.x - viagem.x) * parte;
        viagem.z += (ate.z - viagem.z) * parte;
        const linha = caminho.aos(viagem.metros);
        destino.x = linha.x + viagem.x;
        destino.z = linha.z + viagem.z;
        if (parte === 1) viagem = null;
        acordar();
    };

    let voltaAnterior = NaN;
    let alturaAnterior = NaN;
    app.on('update', (dt) => {
        dt = Math.min(dt, 0.1);
        let frente = 0;
        let lado = 0;
        seguras.forEach(([f, l, v]) => {
            frente += f;
            lado += l;
            cabeca.volta -= v * VOLTA_POR_SEGUNDO * dt;
        });
        const tamanho = Math.hypot(frente, lado);
        const passo = PASSO_POR_SEGUNDO * (aCorrer ? VEZES_MAIS_DEPRESSA : 1) * dt;
        if (tamanho > 0) andar(frente / Math.max(1, tamanho) * passo, lado / Math.max(1, tamanho) * passo);
        else if (viagem) seguirViagem(passo);
        cabeca.altura = Math.min(LIMITE_VERTICAL, Math.max(-LIMITE_VERTICAL, cabeca.altura));

        const quanto = 1 - Math.exp(-dt * 9);
        const falta = Math.hypot(destino.x - sitio.x, destino.z - sitio.z);
        sitio.x += (destino.x - sitio.x) * quanto;
        sitio.z += (destino.z - sitio.z) * quanto;
        sitio.y += (caminho.maisPerto(sitio.x, sitio.z).chao + ALTURA_DOS_OLHOS - sitio.y) * quanto;
        if (falta > 0.002 || seguras.size || cabeca.volta !== voltaAnterior || cabeca.altura !== alturaAnterior) acordar();
        voltaAnterior = cabeca.volta;
        alturaAnterior = cabeca.altura;

        const largura = tela.clientWidth / Math.max(1, tela.clientHeight);
        const abertura = largura < 1 ? 78 : 64;
        const cimaT = Math.tan(abertura * Math.PI / 360);
        camara.setPosition(sitio.x, sitio.y, sitio.z);
        camara.setEulerAngles(cabeca.altura * 180 / Math.PI, cabeca.volta * 180 / Math.PI, 0);
        camara.camera.fov = abertura;
        if (afinador) {
            afinador.quadro(performance.now());
            const resto = afinador.distancia - distancia;
            if (resto) {
                porDistancia(Math.abs(resto) < 0.05 ? afinador.distancia
                    : distancia + resto * (1 - Math.exp(-dt * PRESSA_DA_DISTANCIA)));
                acordar();
            }
        }
        // O motor corrige as distâncias pela abertura da vista (a de
        // quarenta e cinco graus é a de referência); desfaz-se a conta, para as
        // manchas boas irem sempre até aos mesmos metros.
        // A deslizar, muda-se aos degraus pequenos: cada mudança obriga o
        // motor a voltar a escolher os pedaços todos.
        const ateAoBom = distancia * Math.min(cimaT, cimaT * largura) / Math.tan(Math.PI / 8);
        const degrau = afinador && afinador.distancia !== distancia ? ateAoBom * 0.04 : 0.01;
        if (Math.abs(entidadeDasManchas.gsplat.lodBaseDistance - ateAoBom) > degrau) {
            entidadeDasManchas.gsplat.lodBaseDistance = ateAoBom;
        }
        // A pirâmide: a caminho, fica no sítio para onde se vai; senão, segue
        // o rato. Só se faz a conta quando ele ou a vista mexeram.
        if (viagem || !rato) {
            apontado = null;
        } else if (rato.novo || app.autoRender) {
            rato.novo = false;
            apontado = mira(rato.x, rato.y, true);
        }
        if (piramide.mostrar(dt, viagem ? viagem.visto : apontado, tela.clientHeight)) acordar();
        olhoDasManchas.set([sitio.x, sitio.y, sitio.z]);
        materialDaMalha.setParameter('uOlho', [sitio.x, sitio.y, sitio.z]);
        medirPrimeira([sitio.x, sitio.y, sitio.z]);
        materialDoFundo.setParameter('uOlhar', [cimaT * largura, cimaT, Math.sin(cabeca.altura), Math.cos(cabeca.altura)]);
        // Parado, não se desenha: a imagem já lá está, e o aparelho descansa.
        if (performance.now() > acordadoAte) app.autoRender = false;
    });

    // ---- A primeira vista ----
    //
    // A cena dá-se por aberta quando o motor tem à mão todos os pedaços de
    // que a vista precisa. Enquanto faltarem, não pára de desenhar.
    let aberta;
    const primeira = new Promise((pronto) => { aberta = pronto; });
    app.systems.gsplat.on('frame:ready', (_camara, _camada, pronta, faltam) => {
        aChegar = pronta ? faltam : Math.max(1, faltam);
        if (aChegar === 0) {
            if (acordadoAte === Infinity) { acordadoAte = 0; acordar(); }
            aberta();
        } else {
            acordar();
        }
    });
    app.start();
    await primeira;
    ligarAfinador();

    return { app, cabeca, andar, segurar, largar, depressa, apontar, irAte, acordar, caminho, estado: () => ({ ...sitio, ...cabeca, distancia }), camara, afinador };
}
