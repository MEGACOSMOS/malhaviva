/**
 * As cenas: um bocado do bairro em manchas (gaussian splat), à altura dos
 * olhos, para percorrer a pé.
 *
 * A cena tem três níveis de pormenor, do pé de quem anda para longe:
 *
 *  1. as manchas boas, até `DISTANCIA_LOD` metros;
 *  2. as manchas leves — menos de um quinto das boas, muito mais toscas —,
 *     daí até `ATE_A_MALHA`;
 *  3. daí para lá, uma malha de polígonos com a fotografia da rua colada.
 *
 * Entre os dois últimos não há um corte: de `COMECA_A_PASSAGEM` até
 * `ATE_A_MALHA` as manchas vão-se desfazendo por cima da malha. A fotografia
 * da malha foi tirada às próprias manchas, para as cores serem as mesmas.
 *
 * Por cima de tudo há o desfoque de uma lente focada ao perto: começa em
 * `COMECA_O_DESFOQUE` e cresce por igual a cada metro, até `DESFOQUE_TODO`.
 *
 * Os dois primeiros vêm no mesmo ficheiro partido aos pedaços (SOG em
 * fluxo, `lod-meta.json`), e o motor vai buscar só os pedaços de que
 * precisa. A malha é um GLB, com a fotografia dela num ficheiro ao lado.
 *
 * As medidas são metros a sério: a reconstrução foi feita com a escala dos
 * sensores da câmara.
 */
import * as pc from '/motor/playcanvas-2.21.4.min.mjs';

/** As cenas que há. A pasta tem a versão no nome: os ficheiros de uma pasta nunca mudam (ver _headers). */
export const CENAS = {
    'rua-v': { nome: 'Rua V', pasta: '/cenas/rua-v-8/', partida: 4 }
};

// São estes dois números que mandam no pormenor. Os outros saem deles.
/** Até onde vão as manchas boas, em metros a contar dos olhos. */
const DISTANCIA_LOD = 6;
/** Quantas vezes mais longe do que as boas vão as manchas leves. */
const MULTIPLICADOR_LOD = 3;

/** Onde acabam as manchas leves. Para lá disto só há malha. */
const ATE_A_MALHA = DISTANCIA_LOD * MULTIPLICADOR_LOD;
/** Onde as manchas leves começam a dar lugar à malha. */
const COMECA_A_PASSAGEM = ATE_A_MALHA / 2;
/** Entre que distâncias aparece a malha por trás das manchas, ainda elas a tapam quase toda. É um espaço curto: mais comprido, vê-se o grão nas beiras dos postes. */
const ENTRA_A_MALHA = [COMECA_A_PASSAGEM * 1.25, COMECA_A_PASSAGEM * 1.25 + 0.2];
/** Quanto deixa passar uma parede de manchas bem cheia (ver MANCHAS_VS). */
const O_QUE_PASSA = 0.1;

// E estes três mandam no desfoque da lente.
/** Onde começa o desfoque, em metros a contar dos olhos. Até aqui está tudo nítido. */
const COMECA_O_DESFOQUE = 2;
/** Onde o desfoque chega ao máximo. Entre um e outro, cada metro acrescenta o mesmo. */
const DESFOQUE_TODO = 30;
/** O raio do desfoque no máximo, em partes da altura do ecrã. */
const FORCA_DO_DESFOQUE = 0.03;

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
const CHAO_AO_LONGE = [0.58, 0.52, 0.46];

// Cada coisa que se desenha deixa duas marcas: a cor e, à parte, quanto está
// fora de foco, de zero a um. Numa lente a sério o desfoque cresce depressa a
// seguir ao foco e depois quase pára; aqui cresce sempre ao mesmo passo, para
// se dar por ele ao longo da rua toda.
const LENTE = `
float foraDeFoco(float longe, vec2 lente) {
    return clamp((longe - lente.x) / (lente.y - lente.x), 0.0, 1.0);
}`;

// Uma folha que tapa o ecrã todo: serve ao fundo e às contas do desfoque.
const FOLHA_VS = `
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
    pcFragColor0 = vec4(mix(ceu, uChaoAoLonge, smoothstep(0.02, -0.12, alto)), 1.0);
    pcFragColor1 = vec4(1.0);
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
uniform vec2 uLente;
${LENTE}
void main(void) {
    float grao = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    vec3 virada = normalize(cross(dFdx(vSitio), dFdy(vSitio)));
    bool chao = abs(virada.y) > 0.7 && vSitio.y - uOlho.y < -0.9;
    if (!chao && smoothstep(uEntra.x, uEntra.y, distance(vSitio, uOlho)) <= grao) discard;
    pcFragColor0 = vec4(texture2D(uFotografia, vUv).rgb, 1.0);
    pcFragColor1 = vec4(foraDeFoco(distance(vSitio, uOlho), uLente), 0.0, 0.0, 1.0);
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
uniform vec2 uCenaLente;
varying mediump float vForaDeFoco;
${LENTE}
void modifySplatCenter(inout vec3 center) {}
void modifySplatRotationScale(vec3 originalCenter, vec3 modifiedCenter, inout vec4 rotation, inout vec3 scale) {}
void modifySplatColor(vec3 center, inout vec4 color) {
    float longe = distance(center, uCenaOlho.xyz);
    vForaDeFoco = foraDeFoco(longe, uCenaLente);
    float fica = 1.0 - smoothstep(uCenaPassagem.x, uCenaPassagem.y, longe);
    if (fica >= 1.0) return;
    float passa = uCenaPassagem.z;
    float quanto = log(1.0 - fica * (1.0 - passa)) / log(passa);
    color.a = 1.0 - pow(1.0 - min(color.a, 1.0 - passa), quanto);
}`;

// O fora de foco das manchas mistura-se umas por cima das outras como a cor,
// mas o que está à frente conta mais. Um cabo fino é meio cabo, meio céu: a
// contas iguais, apanhava o desfoque do céu e desaparecia aos bocados.
const MANCHAS_FS = `
varying mediump float vForaDeFoco;
void modifySplatColor(vec2 gaussianUV, inout vec4 color) {
    float conta = smoothstep(0.02, 0.22, color.a);
    pcFragColor1 = vec4(vForaDeFoco * conta, 0.0, 0.0, conta);
}`;

// O desfoque faz-se em quatro passos. Primeiro, a imagem reduzida a metade,
// com o fora de foco guardado no lugar da transparência. O que está nítido
// fica de fora, que não se vai desfocar. Dos quatro pontos que passam a um,
// vale a distância do que está mais à frente: é o que segura os cabos.
const REDUZ_FS = `
precision highp float;
varying vec2 vPonto;
uniform sampler2D uCor;
uniform sampler2D uForaDeFoco;
uniform vec2 uPonto;
uniform float uRaio;
void main(void) {
    vec2 uv = vPonto * 0.5 + 0.5;
    vec4 soma = vec4(0.0);
    float pesos = 0.0;
    float maisPerto = 2.0;
    for (int i = 0; i < 4; i++) {
        vec2 aqui = uv + (vec2(i & 1, i >> 1) - 0.5) * uPonto;
        float fora = texture2DLod(uForaDeFoco, aqui, 0.0).r;
        float peso = smoothstep(0.0, 1.0, fora * uRaio) + 0.004;
        soma += vec4(texture2DLod(uCor, aqui, 0.0).rgb, fora) * peso;
        pesos += peso;
        if (peso > 0.5) maisPerto = min(maisPerto, fora);
    }
    soma /= pesos;
    gl_FragColor = vec4(soma.rgb, maisPerto > 1.0 ? soma.a : maisPerto);
}`;

// Depois, cada ponto passa a ser a média de um disco à volta dele, do
// tamanho do seu desfoque, como a luz numa lente aberta. O que está à mesma
// distância ou para trás entra na média por igual. O que está à frente fica
// por cima, e tapa conforme o seu próprio desfoque: se for nítido, não sai
// de onde está e não suja o que vem atrás; se for desfocado, espalha-se, e a
// beira dele fica macia dos dois lados. As contas são feitas à luz e não à
// cor (o quadrado, no fim a raiz), para os claros abrirem como numa lente.
const DESFOCA_FS = `
precision highp float;
varying vec2 vPonto;
uniform sampler2D uImagem;
uniform vec2 uPonto;
uniform float uRaio;
const int AMOSTRAS = 56;
void main(void) {
    vec2 uv = vPonto * 0.5 + 0.5;
    vec4 meio = texture2DLod(uImagem, uv, 0.0);
    float raio = max(meio.a * uRaio, 0.01);
    vec4 atras = vec4(meio.rgb * meio.rgb, 1.0);
    vec4 frente = vec4(0.0);
    vec2 lado = vec2(1.0, 0.0);
    const mat2 volta = mat2(-0.73736888, 0.67549030, -0.67549030, -0.73736888);
    for (int i = 0; i < AMOSTRAS; i++) {
        float r = sqrt((float(i) + 0.5) / float(AMOSTRAS)) * raio;
        lado = volta * lado;
        vec4 ali = texture2DLod(uImagem, uv + lado * r * uPonto, 0.0);
        vec4 luz = vec4(ali.rgb * ali.rgb, 1.0);
        float seu = ali.a * uRaio;
        float aFrente = clamp((meio.a - ali.a) * 10.0 - 0.2, 0.0, 1.0);
        float chega = smoothstep(r - 0.8, r + 0.4, seu);
        float aberto = raio / max(seu, raio * 0.35);
        atras += luz * (1.0 - aFrente);
        frente += luz * (aFrente * chega * aberto * aberto);
    }
    vec3 cor = atras.rgb / atras.a;
    if (frente.a > 0.0) cor = mix(cor, frente.rgb / frente.a, min(frente.a / float(AMOSTRAS), 1.0));
    gl_FragColor = vec4(sqrt(cor), meio.a);
}`;

// Num desfoque grande as amostras ficam longe umas das outras, e um poste
// aparecia desdobrado em riscas. Um disco mais pequeno preenche o que ficou
// entre elas, só com o que está à mesma distância ou para trás.
const ALISA_FS = `
precision highp float;
varying vec2 vPonto;
uniform sampler2D uImagem;
uniform vec2 uPonto;
uniform float uRaio;
const int AMOSTRAS = 18;
void main(void) {
    vec2 uv = vPonto * 0.5 + 0.5;
    vec4 meio = texture2DLod(uImagem, uv, 0.0);
    float raio = meio.a * uRaio * 0.3;
    vec4 soma = vec4(meio.rgb, 1.0);
    vec2 lado = vec2(1.0, 0.0);
    const mat2 volta = mat2(-0.73736888, 0.67549030, -0.67549030, -0.73736888);
    for (int i = 0; i < AMOSTRAS; i++) {
        lado = volta * lado;
        float r = sqrt((float(i) + 0.5) / float(AMOSTRAS)) * raio;
        vec4 ali = texture2DLod(uImagem, uv + lado * r * uPonto, 0.0);
        soma += vec4(ali.rgb, 1.0) * smoothstep(r - 0.8, r + 0.4, ali.a * uRaio);
    }
    gl_FragColor = vec4(soma.rgb / soma.a, meio.a);
}`;

// Por fim, junta-se: o nítido onde está em foco, o desfocado onde não está.
// Dos quatro pontos vizinhos da imagem pequena, contam mais os que estão à
// mesma distância, para a beira das coisas ficar limpa.
const JUNTA_FS = `
precision highp float;
varying vec2 vPonto;
uniform sampler2D uCor;
uniform sampler2D uForaDeFoco;
uniform sampler2D uDesfocada;
uniform vec2 uTamanho;
uniform float uRaio;
void main(void) {
    vec2 uv = vPonto * 0.5 + 0.5;
    vec3 nitida = texture2DLod(uCor, uv, 0.0).rgb;
    float fora = texture2DLod(uForaDeFoco, uv, 0.0).r;
    vec2 sitio = uv * uTamanho - 0.5;
    vec2 canto = floor(sitio);
    vec2 resto = sitio - canto;
    vec3 soma = vec3(0.0);
    float pesos = 0.0;
    for (int i = 0; i < 4; i++) {
        vec2 qual = vec2(i & 1, i >> 1);
        vec4 ali = texture2DLod(uDesfocada, (canto + qual + 0.5) / uTamanho, 0.0);
        vec2 perto = mix(1.0 - resto, resto, qual);
        float peso = (perto.x * perto.y + 0.001) / (0.03 + abs(ali.a - fora));
        soma += ali.rgb * peso;
        pesos += peso;
    }
    gl_FragColor = vec4(mix(nitida, soma / pesos, smoothstep(0.3, 2.0, fora * uRaio)), 1.0);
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
    materialDaMalha.setParameter('uEntra', ENTRA_A_MALHA);
    materialDaMalha.setParameter('uLente', [COMECA_O_DESFOQUE, DESFOQUE_TODO]);
    materialDaMalha.update();
    const entidadeDaMalha = malha.resource.instantiateRenderEntity();
    entidadeDaMalha.findComponents('render').forEach((r) => {
        r.meshInstances.forEach((m) => { m.material = materialDaMalha; });
    });
    app.root.addChild(entidadeDaMalha);

    // ---- O fundo ----
    const folha = new pc.Mesh(app.graphicsDevice);
    folha.setPositions([-1, -1, 0, 3, -1, 0, -1, 3, 0]);
    folha.update();

    /**
     * Põe na cena uma folha do tamanho do ecrã, pintada por umas contas.
     *
     * @param {string} nome - O nome da folha.
     * @param {string} contas - As contas da cor de cada ponto.
     * @param {number[]} [camadas] - Em que camadas se desenha.
     * @returns {pc.ShaderMaterial} O material, para lhe dar o que as contas pedem.
     */
    const porFolha = (nome, contas, camadas) => {
        const material = new pc.ShaderMaterial({
            uniqueName: 'Cena-' + nome,
            vertexGLSL: FOLHA_VS,
            fragmentGLSL: contas,
            attributes: { vertex_position: pc.SEMANTIC_POSITION }
        });
        material.cull = pc.CULLFACE_NONE;
        material.depthTest = false;
        material.depthWrite = false;
        material.update();
        const peca = new pc.MeshInstance(folha, material);
        peca.cull = false;
        // Antes de tudo o resto.
        peca.drawBucket = 255;
        const entidade = new pc.Entity(nome);
        entidade.addComponent('render', { meshInstances: [peca] });
        if (camadas) entidade.render.layers = camadas;
        app.root.addChild(entidade);
        return material;
    };
    const materialDoFundo = porFolha('fundo', FUNDO_FS);
    materialDoFundo.setParameter('uCeuEmBaixo', CEU_EM_BAIXO);
    materialDoFundo.setParameter('uCeuEmCima', CEU_EM_CIMA);
    materialDoFundo.setParameter('uChaoAoLonge', CHAO_AO_LONGE);

    // ---- As manchas, ao perto ----
    const materialDasManchas = app.scene.gsplat.material;
    materialDasManchas.getShaderChunks(pc.SHADERLANGUAGE_GLSL).set('gsplatModifyVS', MANCHAS_VS);
    materialDasManchas.getShaderChunks(pc.SHADERLANGUAGE_GLSL).set('gsplatModifyPS', MANCHAS_FS);
    materialDasManchas.setParameter('uCenaPassagem', [COMECA_A_PASSAGEM, ATE_A_MALHA, O_QUE_PASSA, 0]);
    materialDasManchas.setParameter('uCenaLente', [COMECA_O_DESFOQUE, DESFOQUE_TODO]);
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
    camara.addComponent('camera', { nearClip: 0.08, farClip: 120, clearColor: new pc.Color(0.02, 0.02, 0.04, 1) });
    app.root.addChild(camara);

    // ---- A lente ----
    //
    // A câmara não desenha no ecrã: desenha em duas imagens, a cor e o fora
    // de foco. Os quatro passos do desfoque são quatro folhas, cada uma com a
    // sua câmara, e só a última chega ao ecrã.
    const imagem = (nome) => new pc.Texture(app.graphicsDevice, {
        name: nome,
        width: 4,
        height: 4,
        format: pc.PIXELFORMAT_RGBA8,
        mipmaps: false,
        minFilter: pc.FILTER_LINEAR,
        magFilter: pc.FILTER_LINEAR,
        addressU: pc.ADDRESS_CLAMP_TO_EDGE,
        addressV: pc.ADDRESS_CLAMP_TO_EDGE
    });
    const imagemDaCor = imagem('CenaCor');
    const imagemForaDeFoco = imagem('CenaForaDeFoco');
    const imagemReduzida = imagem('CenaReduzida');
    const imagemDesfocada = imagem('CenaDesfocada');
    const imagemLisa = imagem('CenaLisa');
    const alvoDaCena = new pc.RenderTarget({ colorBuffers: [imagemDaCor, imagemForaDeFoco], depth: true });
    const alvoReduzido = new pc.RenderTarget({ colorBuffer: imagemReduzida, depth: false });
    const alvoDesfocado = new pc.RenderTarget({ colorBuffer: imagemDesfocada, depth: false });
    const alvoLiso = new pc.RenderTarget({ colorBuffer: imagemLisa, depth: false });
    camara.camera.renderTarget = alvoDaCena;

    /**
     * Um passo do desfoque: uma folha numa camada só dela, e quem a desenha.
     *
     * @param {string} nome - O nome do passo.
     * @param {string} contas - As contas da cor de cada ponto.
     * @param {number} ordem - A ordem entre os passos; a câmara da cena é a zero.
     * @param {pc.RenderTarget} [alvo] - Onde se desenha; sem nada, no ecrã.
     * @returns {pc.ShaderMaterial} O material da folha.
     */
    const porPasso = (nome, contas, ordem, alvo) => {
        const camada = new pc.Layer({ name: nome });
        app.scene.layers.push(camada);
        const material = porFolha(nome, contas, [camada.id]);
        const quem = new pc.Entity('camara-' + nome);
        quem.addComponent('camera', { layers: [camada.id], priority: ordem });
        if (alvo) quem.camera.renderTarget = alvo;
        app.root.addChild(quem);
        return material;
    };
    const reduz = porPasso('reduz', REDUZ_FS, 1, alvoReduzido);
    reduz.setParameter('uCor', imagemDaCor);
    reduz.setParameter('uForaDeFoco', imagemForaDeFoco);
    const desfoca = porPasso('desfoca', DESFOCA_FS, 2, alvoDesfocado);
    desfoca.setParameter('uImagem', imagemReduzida);
    const alisa = porPasso('alisa', ALISA_FS, 3, alvoLiso);
    alisa.setParameter('uImagem', imagemDesfocada);
    const junta = porPasso('junta', JUNTA_FS, 4);
    junta.setParameter('uCor', imagemDaCor);
    junta.setParameter('uForaDeFoco', imagemForaDeFoco);
    junta.setParameter('uDesfocada', imagemLisa);

    /** As imagens da lente têm sempre o tamanho do ecrã, ou metade. */
    const acertarLente = () => {
        const { width, height } = app.graphicsDevice;
        if (alvoDaCena.width === width && alvoDaCena.height === height) return;
        const metadeW = Math.max(1, Math.ceil(width / 2));
        const metadeH = Math.max(1, Math.ceil(height / 2));
        alvoDaCena.resize(width, height);
        alvoReduzido.resize(metadeW, metadeH);
        alvoDesfocado.resize(metadeW, metadeH);
        alvoLiso.resize(metadeW, metadeH);
        reduz.setParameter('uPonto', [1 / width, 1 / height]);
        reduz.setParameter('uRaio', FORCA_DO_DESFOQUE * height);
        [desfoca, alisa].forEach((passo) => {
            passo.setParameter('uPonto', [1 / metadeW, 1 / metadeH]);
            passo.setParameter('uRaio', FORCA_DO_DESFOQUE * metadeH);
        });
        junta.setParameter('uTamanho', [metadeW, metadeH]);
        junta.setParameter('uRaio', FORCA_DO_DESFOQUE * height);
    };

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
        acertarLente();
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
        camara.setPosition(sitio.x, sitio.y, sitio.z);
        camara.setEulerAngles(cabeca.altura * 180 / Math.PI, cabeca.volta * 180 / Math.PI, 0);
        camara.camera.fov = abertura;
        // O motor corrige as distâncias pela abertura da vista (a de
        // quarenta e cinco graus é a de referência); desfaz-se a conta, para as
        // manchas boas irem sempre até aos mesmos metros.
        const ateAoBom = DISTANCIA_LOD * Math.min(cimaT, cimaT * largura) / Math.tan(Math.PI / 8);
        if (Math.abs(entidadeDasManchas.gsplat.lodBaseDistance - ateAoBom) > 0.01) {
            entidadeDasManchas.gsplat.lodBaseDistance = ateAoBom;
        }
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
