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

// O fundo: o céu e, abaixo do horizonte, a cor do chão ao longe.
const FUNDO_FS = `
precision highp float;
varying vec2 vPonto;
uniform vec4 uOlhar;
uniform vec3 uCeuEmBaixo;
uniform vec3 uCeuEmCima;
uniform vec3 uChaoAoLonge;
void main(void) {
    vec3 raio = vec3(vPonto * uOlhar.xy, -1.0);
    float alto = (raio.y * uOlhar.w + uOlhar.z) / length(raio);
    vec3 ceu = mix(uCeuEmBaixo, uCeuEmCima, smoothstep(0.0, 0.75, alto));
    gl_FragColor = vec4(mix(ceu, uChaoAoLonge, smoothstep(0.02, -0.12, alto)), 1.0);
}`;

// A malha fica um metro e vinte atrás de onde está, só para as contas de
// quem tapa quem: as manchas desenham-se sempre por cima dela, em vez de
// ficarem metade à frente e metade atrás.
const MALHA_VS = `
attribute vec3 vertex_position;
attribute vec2 vertex_texCoord0;
uniform mat4 matrix_model;
uniform mat4 matrix_viewProjection;
uniform vec3 uOlho;
varying vec2 vUv;
varying vec3 vSitio;
void main(void) {
    vec4 sitio = matrix_model * vec4(vertex_position, 1.0);
    vSitio = sitio.xyz;
    vUv = vertex_texCoord0;
    gl_Position = matrix_viewProjection * sitio;
    vec3 raio = sitio.xyz - uOlho;
    vec4 atras = matrix_viewProjection * vec4(sitio.xyz + normalize(raio) * 1.2, 1.0);
    if (gl_Position.w > 0.1) gl_Position.z = atras.z / atras.w * gl_Position.w;
}`;

// A malha entra ponto a ponto, num grão fino, enquanto as manchas ainda a
// tapam: assim a linha onde ela começa não fica marcada nas paredes. Ao
// perto só se desenha o chão (o que está deitado, abaixo da cintura): as
// manchas dele são ralas nalguns sítios, e o que passa por entre elas é o
// próprio chão.
const MALHA_FS = `
precision highp float;
varying vec2 vUv;
varying vec3 vSitio;
uniform vec3 uOlho;
uniform sampler2D uFotografia;
uniform vec2 uEntra;
void main(void) {
    float grao = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    vec3 virada = normalize(cross(dFdx(vSitio), dFdy(vSitio)));
    bool chao = abs(virada.y) > 0.7 && vSitio.y - uOlho.y < -0.9;
    if (!chao && smoothstep(uEntra.x, uEntra.y, distance(vSitio, uOlho)) <= grao) discard;
    gl_FragColor = vec4(texture2D(uFotografia, vUv).rgb, 1.0);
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
void modifySplatCenter(inout vec3 center) {}
void modifySplatRotationScale(vec3 originalCenter, vec3 modifiedCenter, inout vec4 rotation, inout vec3 scale) {}
void modifySplatColor(vec3 center, inout vec4 color) {
    float fica = 1.0 - smoothstep(uCenaPassagem.x, uCenaPassagem.y, distance(center, uCenaOlho.xyz));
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
     * @returns {{x: number, z: number, chao: number, longe: number, metros: number}} O sítio, a altura do chão lá, a que distância fica, e quantos metros são até lá desde o princípio da rua.
     */
    maisPerto(x, z) {
        let melhor = { x, z, chao: 0, longe: Infinity, metros: 0 };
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

    const [manchas, malha, fotografia, caminho] = await Promise.all([
        carregar(app, 'gsplat', dados.pasta + 'lod-meta.json'),
        carregar(app, 'container', dados.pasta + 'longe.glb'),
        carregar(app, 'texture', dados.pasta + 'longe.webp'),
        fetch(dados.pasta + 'percurso.json')
            .then((r) => { if (!r.ok) throw new Error('percurso ' + r.status); return r.json(); })
            .then((j) => new Caminho(j.percurso.slice(PONTAS_DO_CAMINHO, -PONTAS_DO_CAMINHO)))
    ]);

    // ---- A malha, ao longe ----
    fotografia.resource.anisotropy = 4;
    const materialDaMalha = new pc.ShaderMaterial({
        uniqueName: 'CenaMalha',
        vertexGLSL: MALHA_VS,
        fragmentGLSL: MALHA_FS,
        attributes: { vertex_position: pc.SEMANTIC_POSITION, vertex_texCoord0: pc.SEMANTIC_TEXCOORD0 }
    });
    materialDaMalha.cull = pc.CULLFACE_NONE;
    materialDaMalha.setParameter('uFotografia', fotografia.resource);
    materialDaMalha.update();
    const entidadeDaMalha = malha.resource.instantiateRenderEntity();
    entidadeDaMalha.findComponents('render').forEach((r) => {
        r.meshInstances.forEach((m) => { m.material = materialDaMalha; });
    });
    app.root.addChild(entidadeDaMalha);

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
    materialDoFundo.setParameter('uCeuEmBaixo', CEU_EM_BAIXO);
    materialDoFundo.setParameter('uCeuEmCima', CEU_EM_CIMA);
    materialDoFundo.setParameter('uChaoAoLonge', CHAO_AO_LONGE);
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
    const mira = prepararMira(camara.camera, prepararMalha(entidadeDaMalha));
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
