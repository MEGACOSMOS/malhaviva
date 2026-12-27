/**
 * As cenas: um bocado do bairro em manchas (gaussian splat), à altura dos
 * olhos, para percorrer a pé.
 *
 * Vê-se só o que está perto. A cena tem três níveis de pormenor, do pé de
 * quem anda para longe:
 *
 *  1. as manchas boas, até `ATE_AO_BOM` metros;
 *  2. as manchas leves — cerca de um quarto das boas, muito mais toscas —,
 *     daí até `ATE_ONDE_SE_VE`, onde já começam a ficar desfocadas;
 *  3. daí para lá, uma malha de polígonos, sempre desfocada: dá as cores e
 *     o volume da rua, mas não deixa perceber nada.
 *
 * Os dois primeiros vêm no mesmo ficheiro partido aos pedaços (SOG em
 * fluxo, `lod-meta.json`), e o motor vai buscar só os pedaços de que
 * precisa. A malha é um GLB com a cor em cada ponto.
 *
 * As medidas são metros a sério: a reconstrução foi feita com a escala dos
 * sensores da câmara.
 */
import * as pc from '/motor/playcanvas-2.21.4.min.mjs';

/** As cenas que há. A pasta tem a versão no nome: os ficheiros de uma pasta nunca mudam (ver _headers). */
export const CENAS = {
    'rua-v': { nome: 'Rua V', pasta: '/cenas/rua-v-2/', partida: 4 }
};

/** Até onde se vê, em metros a contar dos olhos. Para lá disto não há mancha nenhuma. */
const ATE_ONDE_SE_VE = 8;
/** Até onde vão as manchas boas. */
const ATE_AO_BOM = 4.5;
/** Onde o desfoque começa a crescer. */
const COMECA_O_DESFOQUE = 4.5;
/** Onde as manchas começam a apagar-se, para darem lugar à malha. */
const COMECA_A_APAGAR = 6.6;
/** O tamanho do desfoque das manchas em `ATE_ONDE_SE_VE`, em metros. */
const DESFOQUE_DAS_MANCHAS = 0.1;
/** A malha só se desenha daqui para lá: um pouco antes de as manchas acabarem, para não haver buraco entre as duas. */
const COMECA_A_MALHA = 6.4;
/** O tamanho do desfoque da malha, em partes da altura do ecrã. */
const DESFOQUE_DA_MALHA = 0.045;
/** A altura da imagem onde se desenha a malha, em pontos: pequena, por ser para desfocar. */
const ALTURA_DA_MALHA = 180;

/** A altura dos olhos acima do chão, em metros. */
const ALTURA_DOS_OLHOS = 1.6;
/** Quanto se pode sair da linha do meio da rua, em metros: fora dela não houve câmara, e a imagem desfaz-se. */
const LARGURA_DO_CAMINHO = 0.9;
/** Quantos pontos do caminho se tiram em cada ponta (são de 60 em 60 cm): mesmo no fim, fica-se com a cara na parede. */
const PONTAS_DO_CAMINHO = 2;
/** A passo, em metros por segundo. */
const PASSO_POR_SEGUNDO = 1.9;
/** Quanto se vira com as setas, em radianos por segundo. */
const VOLTA_POR_SEGUNDO = 1.5;
/** Quanto se pode olhar para cima e para baixo, em radianos. */
const LIMITE_VERTICAL = 1.2;

// O céu do dia em que se filmou: a cor do meio das fotografias, mais claro
// junto ao horizonte.
const CEU_EM_BAIXO = [0.78, 0.85, 0.94];
const CEU_EM_CIMA = [0.45, 0.62, 0.89];
const CHAO_AO_LONGE = [0.70, 0.64, 0.57];

const FUNDO_VS = `
attribute vec3 vertex_position;
varying vec2 vPonto;
void main(void) {
    vPonto = vertex_position.xy;
    gl_Position = vec4(vertex_position.xy, 0.0, 1.0);
}`;

// O fundo: o céu e, por cima dele, a malha desfocada. A imagem da malha é
// pequena e traz as reduções dela já feitas; cada ponto junta vinte e
// quatro amostras de uma redução, em espiral, e o resultado é liso.
const FUNDO_FS = `
precision highp float;
varying vec2 vPonto;
uniform sampler2D uMalha;
uniform vec4 uOlhar;
uniform vec3 uCeuEmBaixo;
uniform vec3 uCeuEmCima;
uniform vec3 uChaoAoLonge;
uniform vec2 uDesfoque;
void main(void) {
    vec3 raio = vec3(vPonto * uOlhar.xy, -1.0);
    float alto = (raio.y * uOlhar.w + uOlhar.z) / length(raio);
    vec3 ceu = mix(uCeuEmBaixo, uCeuEmCima, smoothstep(0.0, 0.75, alto));
    ceu = mix(ceu, uChaoAoLonge, smoothstep(0.02, -0.22, alto));
    vec2 uv = vPonto * 0.5 + 0.5;
    vec4 soma = vec4(0.0);
    float pesos = 0.0;
    for (int i = 0; i < 24; i++) {
        float r = sqrt((float(i) + 0.5) / 24.0);
        float a = float(i) * 2.39996323;
        float peso = exp(-2.0 * r * r);
        soma += textureLod(uMalha, uv + vec2(cos(a), sin(a)) * r * uDesfoque * 2.0, 2.5) * peso;
        pesos += peso;
    }
    soma /= pesos;
    gl_FragColor = vec4(ceu * (1.0 - soma.a) + soma.rgb, 1.0);
}`;

const MALHA_VS = `
attribute vec3 vertex_position;
attribute vec4 vertex_color;
uniform mat4 matrix_model;
uniform mat4 matrix_viewProjection;
varying vec3 vCor;
varying vec3 vSitio;
void main(void) {
    vec4 sitio = matrix_model * vec4(vertex_position, 1.0);
    vSitio = sitio.xyz;
    vCor = vertex_color.rgb;
    gl_Position = matrix_viewProjection * sitio;
}`;

const MALHA_FS = `
precision highp float;
varying vec3 vCor;
varying vec3 vSitio;
uniform vec3 uOlho;
uniform vec3 uCeuEmBaixo;
uniform float uDesde;
void main(void) {
    float longe = distance(vSitio, uOlho);
    if (longe < uDesde) discard;
    gl_FragColor = vec4(mix(vCor, uCeuEmBaixo, 0.65 * smoothstep(9.0, 30.0, longe)), 1.0);
}`;

// Cada mancha cresce com o desfoque que lhe cabe e perde força na mesma
// conta, como a luz de um ponto fora de foco; perto do limite apaga-se.
const MANCHAS_VS = `
uniform vec4 uCenaOlho;
uniform vec4 uCenaFoco;
float cenaForca = 1.0;
void modifySplatCenter(inout vec3 center) {}
void modifySplatRotationScale(vec3 originalCenter, vec3 modifiedCenter, inout vec4 rotation, inout vec3 scale) {
    float t = smoothstep(uCenaFoco.x, uCenaFoco.z, distance(modifiedCenter, uCenaOlho.xyz));
    if (t <= 0.0) return;
    float raio = uCenaFoco.w * t * t;
    vec3 maior = sqrt(scale * scale + raio * raio);
    float antes = scale.x * scale.y * scale.z / max(min(scale.x, min(scale.y, scale.z)), 1e-6);
    float depois = maior.x * maior.y * maior.z / min(maior.x, min(maior.y, maior.z));
    cenaForca = pow(clamp(antes / max(depois, 1e-9), 0.0, 1.0), 0.7);
    scale = maior;
}
void modifySplatColor(vec3 center, inout vec4 color) {
    float longe = distance(center, uCenaOlho.xyz);
    color.a *= cenaForca * (1.0 - smoothstep(uCenaFoco.y, uCenaFoco.z, longe));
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
 * O caminho por onde se anda: a linha do meio da rua, com a altura do chão
 * em cada ponto.
 */
class Caminho {
    /** @param {number[][]} pontos - Cada ponto: x, altura do chão, z. */
    constructor(pontos) {
        this.pontos = pontos;
    }

    /**
     * O sítio do caminho mais perto de um ponto qualquer.
     *
     * @param {number} x - O ponto, em x.
     * @param {number} z - O ponto, em z.
     * @returns {{x: number, z: number, chao: number, longe: number}} O sítio, a altura do chão lá, e a que distância fica.
     */
    maisPerto(x, z) {
        let melhor = { x, z, chao: 0, longe: Infinity };
        for (let i = 1; i < this.pontos.length; i++) {
            const a = this.pontos[i - 1];
            const b = this.pontos[i];
            const dx = b[0] - a[0];
            const dz = b[2] - a[2];
            const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[2]) * dz) / (dx * dx + dz * dz || 1)));
            const px = a[0] + dx * t;
            const pz = a[2] + dz * t;
            const longe = Math.hypot(x - px, z - pz);
            if (longe < melhor.longe) melhor = { x: px, z: pz, chao: a[1] + (b[1] - a[1]) * t, longe };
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
 * @returns {Promise<object>} A cena, já com a primeira vista desenhada: `cabeca` (para onde se olha), `andar`, `segurar`, `largar` e `estado`.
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

    const [manchas, malha, caminho] = await Promise.all([
        carregar(app, 'gsplat', dados.pasta + 'lod-meta.json'),
        carregar(app, 'container', dados.pasta + 'longe.glb'),
        fetch(dados.pasta + 'percurso.json')
            .then((r) => { if (!r.ok) throw new Error('percurso ' + r.status); return r.json(); })
            .then((j) => new Caminho(j.percurso.slice(PONTAS_DO_CAMINHO, -PONTAS_DO_CAMINHO)))
    ]);

    // ---- A malha, ao longe ----
    //
    // Desenha-se à parte, numa imagem pequena, e é essa imagem que o fundo
    // desfoca.
    const camadaLonge = new pc.Layer({ name: 'Longe' });
    app.scene.layers.push(camadaLonge);
    const materialDaMalha = new pc.ShaderMaterial({
        uniqueName: 'CenaMalha',
        vertexGLSL: MALHA_VS,
        fragmentGLSL: MALHA_FS,
        attributes: { vertex_position: pc.SEMANTIC_POSITION, vertex_color: pc.SEMANTIC_COLOR }
    });
    materialDaMalha.cull = pc.CULLFACE_NONE;
    materialDaMalha.setParameter('uCeuEmBaixo', CEU_EM_BAIXO);
    materialDaMalha.setParameter('uDesde', COMECA_A_MALHA);
    materialDaMalha.update();
    const entidadeDaMalha = malha.resource.instantiateRenderEntity();
    entidadeDaMalha.findComponents('render').forEach((r) => {
        r.layers = [camadaLonge.id];
        r.meshInstances.forEach((m) => { m.material = materialDaMalha; });
    });
    app.root.addChild(entidadeDaMalha);

    const imagemDaMalha = new pc.Texture(app.graphicsDevice, {
        name: 'CenaLonge',
        width: ALTURA_DA_MALHA * 2,
        height: ALTURA_DA_MALHA,
        format: pc.PIXELFORMAT_RGBA8,
        mipmaps: true,
        minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR,
        magFilter: pc.FILTER_LINEAR,
        addressU: pc.ADDRESS_CLAMP_TO_EDGE,
        addressV: pc.ADDRESS_CLAMP_TO_EDGE
    });
    const alvoDaMalha = new pc.RenderTarget({ colorBuffer: imagemDaMalha, depth: true });
    const camaraDaMalha = new pc.Entity('camara-da-malha');
    camaraDaMalha.addComponent('camera', {
        layers: [camadaLonge.id],
        priority: -1,
        clearColor: new pc.Color(0, 0, 0, 0),
        nearClip: 1,
        farClip: 80,
        renderTarget: alvoDaMalha
    });

    // ---- O fundo: o céu e a malha desfocada ----
    const materialDoFundo = new pc.ShaderMaterial({
        uniqueName: 'CenaFundo',
        vertexGLSL: FUNDO_VS,
        fragmentGLSL: FUNDO_FS,
        attributes: { vertex_position: pc.SEMANTIC_POSITION }
    });
    materialDoFundo.cull = pc.CULLFACE_NONE;
    materialDoFundo.depthTest = false;
    materialDoFundo.depthWrite = false;
    materialDoFundo.setParameter('uMalha', imagemDaMalha);
    materialDoFundo.setParameter('uCeuEmBaixo', CEU_EM_BAIXO);
    materialDoFundo.setParameter('uCeuEmCima', CEU_EM_CIMA);
    materialDoFundo.setParameter('uChaoAoLonge', CHAO_AO_LONGE);
    materialDoFundo.update();
    const folha = new pc.Mesh(app.graphicsDevice);
    folha.setPositions([-1, -1, 0, 3, -1, 0, -1, 3, 0]);
    folha.update();
    const pecaDoFundo = new pc.MeshInstance(folha, materialDoFundo);
    pecaDoFundo.cull = false;
    const fundo = new pc.Entity('fundo');
    fundo.addComponent('render', { meshInstances: [pecaDoFundo] });
    app.root.addChild(fundo);

    // ---- As manchas, ao perto ----
    const materialDasManchas = app.scene.gsplat.material;
    materialDasManchas.getShaderChunks(pc.SHADERLANGUAGE_GLSL).set('gsplatModifyVS', MANCHAS_VS);
    materialDasManchas.setParameter('uCenaFoco', [COMECA_O_DESFOQUE, COMECA_A_APAGAR, ATE_ONDE_SE_VE, DESFOQUE_DAS_MANCHAS]);
    // O motor copia isto uma vez e fica com a mesma lista na mão: a cada
    // imagem muda-se o que está dentro dela, e nunca se lhe dá outra.
    const olhoDasManchas = new Float32Array(4);
    materialDasManchas.setParameter('uCenaOlho', olhoDasManchas);
    materialDasManchas.update();
    const entidadeDasManchas = new pc.Entity('manchas');
    entidadeDasManchas.addComponent('gsplat', { asset: manchas, unified: true });
    // O motor só volta a escolher os níveis ao fim de um metro andado; aqui
    // um metro é muito.
    app.scene.gsplat.lodUpdateDistance = 0.25;
    app.root.addChild(entidadeDasManchas);

    const camara = new pc.Entity('camara');
    camara.addComponent('camera', { nearClip: 0.08, farClip: 60, clearColor: new pc.Color(0.02, 0.02, 0.04, 1) });
    app.root.addChild(camara);
    app.root.addChild(camaraDaMalha);

    // ---- Quem anda ----
    const partida = caminho.pontos[dados.partida];
    const adiante = caminho.pontos[dados.partida + 6];
    const cabeca = { volta: Math.atan2(partida[0] - adiante[0], partida[2] - adiante[2]), altura: -0.05 };
    const sitio = { x: partida[0], z: partida[2], y: partida[1] + ALTURA_DOS_OLHOS };
    const destino = { x: sitio.x, z: sitio.z };
    const seguras = new Map();
    let acordadoAte = Infinity;
    const acordar = () => { acordadoAte = Math.max(acordadoAte, performance.now() + 700); app.autoRender = true; };

    /**
     * Dá um passo a partir de onde se vai, para o lado para onde se olha.
     *
     * @param {number} frente - Metros para a frente (negativos, para trás).
     * @param {number} [lado] - Metros para a direita.
     */
    const andar = (frente, lado = 0) => {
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
        if (tamanho > 0) andar(frente / Math.max(1, tamanho) * PASSO_POR_SEGUNDO * dt, lado / Math.max(1, tamanho) * PASSO_POR_SEGUNDO * dt);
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
        // A imagem da malha tem o feitio do ecrã, para o desfoque ser igual
        // para todos os lados: num telemóvel ao alto, uma imagem deitada
        // deixava riscas.
        const larguraDaMalha = Math.max(32, Math.round(ALTURA_DA_MALHA * largura / 4) * 4);
        if (alvoDaMalha.width !== larguraDaMalha) alvoDaMalha.resize(larguraDaMalha, ALTURA_DA_MALHA);
        [camara, camaraDaMalha].forEach((c) => {
            c.setPosition(sitio.x, sitio.y, sitio.z);
            c.setEulerAngles(cabeca.altura * 180 / Math.PI, cabeca.volta * 180 / Math.PI, 0);
            c.camera.fov = abertura;
        });
        // O motor corrige as distâncias pela abertura da vista (a de
        // quarenta e cinco graus é a de referência); desfaz-se a conta, para as
        // manchas boas irem sempre até aos mesmos metros.
        const ateAoBom = ATE_AO_BOM * Math.min(cimaT, cimaT * largura) / Math.tan(Math.PI / 8);
        if (Math.abs(entidadeDasManchas.gsplat.lodBaseDistance - ateAoBom) > 0.01) {
            entidadeDasManchas.gsplat.lodBaseDistance = ateAoBom;
        }
        camaraDaMalha.camera.aspectRatioMode = pc.ASPECT_MANUAL;
        camaraDaMalha.camera.aspectRatio = largura;
        olhoDasManchas.set([sitio.x, sitio.y, sitio.z]);
        materialDaMalha.setParameter('uOlho', [sitio.x, sitio.y, sitio.z]);
        materialDoFundo.setParameter('uOlhar', [cimaT * largura, cimaT, Math.sin(cabeca.altura), Math.cos(cabeca.altura)]);
        materialDoFundo.setParameter('uDesfoque', [DESFOQUE_DA_MALHA / largura, DESFOQUE_DA_MALHA]);
        // Parado, não se desenha: a imagem já lá está, e o aparelho descansa.
        if (performance.now() > acordadoAte) app.autoRender = false;
    });

    // ---- A primeira vista ----
    //
    // A cena dá-se por aberta quando o motor tem à mão todos os pedaços de
    // que a vista precisa. Enquanto faltarem, não pára de desenhar.
    let aberta;
    const primeira = new Promise((pronto) => { aberta = pronto; });
    app.systems.gsplat.on('frame:ready', (_camara, _camada, pronta, aChegar) => {
        if (pronta && aChegar === 0) {
            if (acordadoAte === Infinity) { acordadoAte = 0; acordar(); }
            aberta();
        } else {
            acordar();
        }
    });
    app.start();
    await primeira;

    return { app, cabeca, andar, segurar, largar, acordar, caminho, estado: () => ({ ...sitio, ...cabeca }), camara };
}
