/**
 * A câmara clássica do bairro — a dos computadores.
 *
 * É a câmara de antes da navegação "como no Google Maps" (camera-controls.mjs,
 * que fica para os telemóveis e os tablets): um clique num sítio do bairro e
 * a câmara vai até lá, a deslizar, sem se virar; a pirâmide mostra para onde
 * se vai; arrastar roda a vista; a roda do rato aproxima. É o ficheiro tal
 * como estava a 2026-11-09 (d8e5fba), antes de o clique passar a virar a
 * câmara para o sítio, com o que o resto do site entretanto passou a pedir à
 * câmara: a bússola que vira para norte (`virarParaNorte`), carregar sem
 * largar para marcar um local (`marcarAoPremir`), a leitura de um ponto do
 * ecrã (`lerPonto`) e os avisos dos gestos para as instruções
 * (`gestoNoBairro`). Quem escolhe entre as duas é o script de antes do
 * motor, no index.html.
 */
import {
    math,
    BLEND_NORMAL,
    Color,
    CULLFACE_NONE,
    DualGestureSource,
    Entity,
    FlyController,
    FocusController,
    GamepadSource,
    InputFrame,
    KeyboardMouseSource,
    Mat4,
    Mesh,
    MeshInstance,
    MultiTouchSource,
    OrbitController,
    Picker,
    Pose,
    PROJECTION_ORTHOGRAPHIC,
    PROJECTION_PERSPECTIVE,
    Quat,
    Script,
    StandardMaterial,
    Vec2,
    Vec3,
    Vec4
} from 'playcanvas';
import { prepararViagemSuave, pontoDaViagemSuave } from './viagem-suave.mjs?v=1';

/** @import { CameraComponent, InputController } from 'playcanvas' */

/**
 * O comando de jogo, para browsers que não sabem o que isso é.
 *
 * O GamepadSource do motor pergunta `navigator.getGamepads()` sem ver
 * primeiro se a pergunta existe. Num browser sem comandos (algumas vistas
 * de dentro de aplicações, browsers com a privacidade apertada, o WebKit
 * de testes) isso dá erro em cada imagem, e o erro pára o resto da
 * câmara: o bairro aparece, mas os marcadores dos testemunhos e das rotas
 * nunca chegam a ser postos. Aqui, sem comandos, o comando simplesmente
 * não mexe.
 */
class ComandoDeJogo extends GamepadSource {
    read() {
        if (typeof navigator.getGamepads === 'function') return super.read();
        return Object.getPrototypeOf(GamepadSource.prototype).read.call(this);
    }
}

/**
 * @typedef {object} CameraControlsState
 * @property {Vec3} axis - The axis.
 * @property {number} shift - The shift.
 * @property {number} ctrl - The ctrl.
 * @property {number[]} mouse - The mouse.
 * @property {number} touches - The touches.
 */

const tmpV1 = new Vec3();
const tmpV2 = new Vec3();
const tmpV3 = new Vec3();
const tmpQ1 = new Quat();
const tmpQ2 = new Quat();
const tmpM1 = new Mat4();
const tmpV4 = new Vec4();
const tmpP0 = new Vec3();
const tmpP1 = new Vec3();
const tmpP2 = new Vec3();
const tmpLado = new Vec3();
const tmpFundo = new Vec3();
const tmpNorm = new Vec3();
const tmpRayO = new Vec3();
const tmpRayD = new Vec3();
const tmpPlano = new Vec3();
const _floatView = new Float32Array(1);
const _intView = new Int32Array(_floatView.buffer);

/**
 * Se a tecla Alt está a ser carregada.
 *
 * O motor conhece o Shift e o Ctrl, mas não o Alt — e é o Alt que aqui
 * faz as setas deixarem de andar e passarem a olhar. Fica portanto por
 * nossa conta, numa escuta só, posta à primeira vez que alguém precise
 * dela.
 *
 * De caminho trava o que o navegador faria com Alt e uma seta, que é ir
 * para a página anterior ou seguinte. Sem isso, quem tentasse olhar para
 * a esquerda saía do bairro.
 *
 * @returns {boolean} Se o Alt está em baixo.
 */
let altEmBaixo = false;
let altEscutado = false;
function altCarregado() {
    if (!altEscutado && typeof window !== 'undefined') {
        altEscutado = true;
        const SETAS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
        window.addEventListener('keydown', (e) => {
            altEmBaixo = e.altKey || e.key === 'Alt';
            // O Alt sozinho, no Windows, chama o menu do navegador — e a
            // janela perde o foco, o que apagaria já a seguir a nota de que
            // ele está em baixo. Travando-o aqui, ele fica para nós.
            if (e.key === 'Alt' || (e.altKey && SETAS.indexOf(e.key) >= 0)) {
                e.preventDefault();
            }
        });
        window.addEventListener('keyup', (e) => {
            altEmBaixo = e.altKey;
        });
        // Quem sai da janela com o Alt em baixo não o larga cá dentro: sem
        // isto, as setas ficavam a olhar para sempre.
        window.addEventListener('blur', () => { altEmBaixo = false; });
    }
    return altEmBaixo;
}

const pose = new Pose();

const frame = new InputFrame({
    move: [0, 0, 0],
    rotate: [0, 0, 0]
});

/**
 * Calculate the damp rate.
 *
 * @param {number} damping - The damping.
 * @param {number} dt - The delta time.
 * @returns {number} - The lerp rate.
 * @ignore
 */
export const damp = (damping, dt) => 1 - Math.pow(damping, dt * 1000);

/**
 * @param {number[]} stick - The stick
 * @param {number} low - The low dead zone
 * @param {number} high - The high dead zone
 */
const applyDeadZone = (stick, low, high) => {
    const mag = Math.sqrt(stick[0] * stick[0] + stick[1] * stick[1]);
    if (mag < low) {
        stick.fill(0);
        return;
    }
    const scale = (mag - low) / (high - low);
    stick[0] *= scale / mag;
    stick[1] *= scale / mag;
};

/**
 * Converts screen space mouse deltas to world space pan vector.
 *
 * @param {CameraComponent} camera - The camera component.
 * @param {number} dx - The mouse delta x value.
 * @param {number} dy - The mouse delta y value.
 * @param {number} dz - The world space zoom delta value.
 * @param {Vec3} [out] - The output vector to store the pan result.
 * @returns {Vec3} - The pan vector in world space.
 * @private
 */
const screenToWorld = (camera, dx, dy, dz, out = new Vec3()) => {
    const { system, fov, aspectRatio, horizontalFov, projection, orthoHeight } = camera;
    const { width, height } = system.app.graphicsDevice.clientRect;

    // normalize deltas to device coord space
    out.set(
        -(dx / width) * 2,
        (dy / height) * 2,
        0
    );

    // calculate half size of the view frustum at the current distance
    const halfSize = tmpV2.set(0, 0, 0);
    if (projection === PROJECTION_PERSPECTIVE) {
        const halfSlice = dz * Math.tan(0.5 * fov * math.DEG_TO_RAD);
        if (horizontalFov) {
            halfSize.set(
                halfSlice,
                halfSlice / aspectRatio,
                0
            );
        } else {
            halfSize.set(
                halfSlice * aspectRatio,
                halfSlice,
                0
            );
        }
    } else {
        halfSize.set(
            orthoHeight * aspectRatio,
            orthoHeight,
            0
        );
    }

    // scale by device coord space
    out.mul(halfSize);

    return out;
};

/**
 * @enum {string}
 */
// eslint-disable-next-line no-unused-vars
// Quão depressa a vista apanha o dedo no telemóvel: mais baixo, mais
// acentuados o arranque e a travagem. Não muda o caminho todo.
const SUAVIDADE_DO_DEDO = 12.0;

// Quantas vezes o arrasto de um dedo vira a vista, em relação ao que o
// dedo anda: com 1 o bairro fica colado ao dedo; com 2 vira o dobro.
const VELOCIDADE_DO_DEDO = 1.6;

// ─── Apontar e ir ───
// Um clique (ou um toque) num sítio do bairro leva a câmara até lá: sem
// descer, sem se virar e sem se inclinar, desliza pelo chão na direcção
// dele — à mesma altura e a olhar como olhava — e fica muito mais perto.
// Nunca recua. Com o rato, uma pirâmide branca de bico para baixo, pousada
// sobre um quadrado deitado no chão, mostra antes do clique o sítio aonde
// ele leva. A viagem demora mais ou menos o mesmo, perto ou longe — e por
// isso, quanto mais longe o sítio, mais depressa se anda. Começa devagar e
// acaba devagar.

// Quanto o rato ou o dedo podem mexer, entre carregar e largar, para ainda
// contar como clique e não como arrasto (pontos de ecrã).
const CLIQUE_MEXIDA_RATO = 6;
const CLIQUE_MEXIDA_DEDO = 12;
// Quanto tempo pode durar um clique, em milissegundos. Mais do que isto é
// alguém a segurar o bairro, não a apontar.
const CLIQUE_DURACAO_MAXIMA = 450;

// A duração da viagem, em segundos: a mais curta, e quanto se lhe soma até
// à distância em que deixa de crescer (em metros). Assim uma viagem de dez
// metros anda a uns dez metros por segundo e uma de duzentos a mais de cem.
const VIAGEM_DURACAO_MINIMA = 0.9;
const VIAGEM_DURACAO_EXTRA = 0.6;
const VIAGEM_DISTANCIA_LONGA = 150;

// Quanto se aproxima do sítio em cada clique: do que faltava andar pelo
// chão até ele, fica a faltar só esta fracção.
const VIAGEM_APROXIMACAO = 0.3;

// A câmara não se inclina, e por isso, ao aproximar-se, o sítio desce no
// ecrã. Não chega tão perto que ele fique mais do que isto abaixo do meio
// da vista, em graus: assim nunca sai pelo fundo do ecrã.
const VIAGEM_ABAIXO_DO_MEIO = 20;

// A pirâmide que mostra o sítio: a altura com que se vê no ecrã, em pontos
// (é do mesmo tamanho perto ou longe), e de quanto em quanto tempo, no
// máximo, se renova a leitura da placa gráfica enquanto a câmara anda (ou
// enquanto o bairro ainda chega), em milissegundos. Com a câmara parada,
// lê-se directamente da profundidade guardada em memória a cada imagem.
const PIRAMIDE_PONTOS = 26;
const PIRAMIDE_LEITURA_MS = 32;
const PIRAMIDE_CARGA_MS = 350;
const PIRAMIDE_ESCALA_LEITURA = 0.25;
// A que altura, em graus, a pirâmide parece estar a ser vista, por muito
// que a câmara olhe para baixo (ver `_atualizarPiramide`).
const PIRAMIDE_ELEVACAO = 25;
// As cores das faces, do verde dos testemunhos: a de cima mais clara, as
// dos lados alternadas, para se perceber que é uma pirâmide e não um
// triângulo.
const PIRAMIDE_CORES = {
    topo: [255, 255, 255],
    clara: [225, 225, 225],
    escura: [160, 160, 160]
};
// O quadrado deitado no chão por baixo da pirâmide: o lado, em relação à
// altura da pirâmide, e a grossura do contorno, em relação ao lado.
const QUADRADO_LADO = 1.3;
const QUADRADO_TRACO = 0.08;
// Para o quadrado se deitar como o chão — numa encosta, num telhado —
// pergunta-se também pelos sítios a esta distância do rato, em pontos de
// ecrã, para a direita e para baixo. Um chão mais inclinado do que
// QUADRADO_INCLINACAO_MAXIMA graus é uma parede ou um engano, e aí o
// quadrado fica deitado a direito.
const QUADRADO_VIZINHOS = 24;
const QUADRADO_INCLINACAO_MAXIMA = 40;

// A que altura fica o chão do bairro, para quando a placa gráfica não diz
// onde se carregou (em metros, no sistema do mapa).
const ALTURA_DO_CHAO = -3;

// Até onde um sítio pode estar para lá da beira do terreno e ainda contar
// como bairro (em metros). Mais longe é o céu ou a paisagem ao fundo, e aí
// o clique não leva a lado nenhum.
const FOLGA_FORA_DO_TERRENO = 25;

/**
 * Começa devagar, anda, e acaba devagar (a curva cúbica de entrada e
 * saída).
 *
 * @param {number} t - De zero a um.
 * @returns {number} De zero a um.
 */
const entradaESaida = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

const MobileInputLayout = {
    JOYSTICK_JOYSTICK: 'joystick-joystick',
    JOYSTICK_TOUCH: 'joystick-touch',
    TOUCH_JOYSTICK: 'touch-joystick',
    TOUCH_TOUCH: 'touch-touch'
};

/**
 * Provides orbit, fly and pan camera controls, driven by mouse, touch and gamepad input. Movement
 * and rotation are smoothed with configurable damping, and pitch, yaw and zoom distance can be
 * constrained to ranges. Orbit and fly modes can be toggled individually with
 * {@link CameraControls#enableOrbit} and {@link CameraControls#enableFly}. Use
 * {@link CameraControls#focus}, {@link CameraControls#look} and {@link CameraControls#reset} to
 * frame a point of interest programmatically.
 *
 * Attach the script to an entity with a {@link CameraComponent}.
 *
 * @example
 * cameraEntity.addComponent('script');
 * cameraEntity.script.create(CameraControls, {
 *     properties: {
 *         focusPoint: new Vec3(0, 1, 0),
 *         enableFly: false
 *     }
 * });
 * @category Controllers
 */
class CameraControls extends Script {
    static scriptName = 'cameraControls';

    /**
     * @type {CameraComponent}
     * @private
     */
    // @ts-ignore
    _camera;

    /**
     * @type {boolean}
     * @private
     */
    _enableOrbit = true;

    /**
     * @type {boolean}
     * @private
     */
    _enableFly = true;

    /**
     * @type {number}
     * @private
     */
    _startZoomDist = 0;

    /**
     * @type {Vec2}
     * @private
     */
    _pitchRange = new Vec2(-360, 360);

    /**
     * @type {Vec2}
     * @private
     */
    _yawRange = new Vec2(-360, 360);

    /**
     * @type {Vec2}
     * @private
     */
    _zoomRange = new Vec2(0.01, 0);

    /**
     * @type {KeyboardMouseSource}
     * @private
     */
    _desktopInput = new KeyboardMouseSource();

    /**
     * @type {MultiTouchSource}
     * @private
     */
    _orbitMobileInput = new MultiTouchSource();

    /**
     * @type {DualGestureSource}
     * @private
     */
    _flyMobileInput = new DualGestureSource();

    /**
     * @type {GamepadSource}
     * @private
     */
    _gamepadInput = new ComandoDeJogo();

    /**
     * @type {FlyController}
     * @private
     */
    _flyController = new FlyController();

    /**
     * @type {OrbitController}
     * @private
     */
    _orbitController = new OrbitController();

    /**
     * @type {FocusController}
     * @private
     */
    _focusController = new FocusController();

    /**
     * @type {InputController}
     * @private
     */
    // @ts-ignore
    _controller;

    /**
     * @type {Pose}
     * @private
     */
    _pose = new Pose();

    /**
     * @type {'orbit' | 'fly' | 'focus'}
     * @private
     */
    // @ts-ignore
    _mode;

    /**
     * @type {CameraControlsState}
     * @private
     */
    /**
     * O que as setas estão a pedir, somado à parte do WASD.
     *
     * Fica à parte porque as setas têm dois trabalhos — andar, ou olhar
     * com o Alt em baixo — e só assim se lhes pode dar um ou outro sem
     * partir a soma.
     *
     * @type {Vec3}
     * @private
     */
    _setas = new Vec3();

    /**
     * A viagem em curso, de um clique no bairro até ao sítio apontado, ou
     * nada. Ver `_irAte`.
     *
     * @type {{de: Vec3, para: Vec3, inclinacao0: number, inclinacao1: number,
     *         rumo0: number, rumo1: number, t: number, duracao: number}|null}
     * @private
     */
    _viagem = null;

    /**
     * Se havia um botão do rato em baixo na última imagem (ver
     * `voltaDasInstrucoes`).
     *
     * @type {boolean}
     * @private
     */
    _botaoEmBaixo = false;

    /**
     * Quem mostra o "olhar à volta" nas instruções (ver "As instruções", no
     * index.html) põe aqui uma função, e a câmara pergunta-lhe a cada
     * imagem quantos graus rodar — para a esquerda, o rumo a crescer. A
     * volta entra na própria atualização da câmara, sem amortecer e sem
     * sair do sítio, antes de os marcadores das anotações se porem no
     * ecrã: assim o bairro, os marcadores e o cursor desenhado andam
     * juntos. Recebe se pode rodar: não pode se alguém estiver de facto a
     * carregar ou se a câmara for a meio de uma viagem — e aí não conta a
     * volta como dada. Não conta como gesto feito.
     *
     * @type {((podeRodar: boolean) => number)|null}
     */
    voltaDasInstrucoes = null;

    /**
     * Quem mostra o "aproximar" nas instruções (ver "As instruções", no
     * index.html) põe aqui uma função, e a câmara pergunta-lhe a cada
     * imagem quantos metros andar para a frente — para onde a vista olha;
     * negativo é para trás. Entra na própria atualização da câmara, antes
     * de os marcadores se porem no ecrã, para tudo andar junto. Recebe se
     * pode mexer: não pode se alguém estiver de facto a mexer nela ou se
     * for a meio de uma viagem — e aí não conta o passo como dado. Não
     * conta como gesto feito.
     *
     * @type {((podeMexer: boolean) => number)|null}
     */
    avancoDasInstrucoes = null;

    /**
     * O leitor de profundidade que diz em que sítio do bairro se carregou.
     * Nasce no primeiro clique.
     *
     * @type {Picker|null}
     * @private
     */
    _leitorDoSitio = null;

    /**
     * A pirâmide branca que mostra o sítio aonde o clique leva, e o que se
     * sabe do rato para a pôr lá. Nasce na primeira vez que faz falta.
     *
     * @type {{entidade: Entity, material: StandardMaterial}|null}
     * @private
     */
    _piramide = null;

    _profundidade = {
        dados: null,
        dadosProximo: null,
        largura: 0,
        altura: 0,
        telaLargura: 0,
        telaAltura: 0,
        valida: false,
        semProfundidade: false,
        aLer: false,
        recemChegou: false,
        ultimaCaptura: 0,
        promessa: null,
        camara: new Vec3(),
        angulos: new Vec3(),
        fov: 0,
        edifVisiveis: -1,
        invViewProj: new Mat4(),
        near: 0.1,
        far: 50000,
        isOrtho: false,
        isWebGL2: true
    };

    /**
     * @private
     */
    _apontar = {
        // Onde está o rato, na tela, e se está em cima dela.
        x: 0,
        y: 0,
        dentro: false,
        // Com um botão em baixo o rato está a arrastar, não a apontar.
        aArrastar: false,
        // Mexeu-se desde a última actualização.
        mexeu: false,
        // O sítio debaixo do rato, ou nada (céu, fora do bairro), e para
        // onde aponta o chão lá — e para onde aponta o quadrado, que vai
        // atrás dele devagar.
        sitio: null,
        chao: new Vec3(0, 1, 0),
        chaoDoQuadrado: new Vec3(0, 1, 0),
        // Último ponto e normal de superfície lidos da profundidade, para
        // projectar o raio do rato a cada imagem enquanto a câmara anda.
        sitioRef: new Vec3(),
        chaoRef: new Vec3(0, 1, 0),
        temRef: false,
        // Onde a pirâmide está desenhada, distância ao longo do raio e
        // quanto se vê (de zero a um).
        onde: new Vec3(),
        dist: 0,
        opacidade: 0,
        tempo: 0,
        // Onde a câmara estava na imagem anterior.
        camara: new Vec3(),
        angulos: new Vec3()
    };

    _state = {
        axis: new Vec3(),
        shift: 0,
        ctrl: 0,
        mouse: [0, 0, 0],
        touches: 0
    };

    /**
     * Enable fly camera controls.
     *
     * @attribute
     * @title Enable Fly
     * @type {boolean}
     * @default true
     */
    set enableFly(enable) {
        this._enableFly = enable;

        if (!this._enableFly && this._mode === 'fly') {
            this._setMode('orbit');
        }
    }

    get enableFly() {
        return this._enableFly;
    }

    /**
     * Enable orbit camera controls.
     *
     * @attribute
     * @title Enable Orbit
     * @type {boolean}
     * @default true
     */
    set enableOrbit(enable) {
        this._enableOrbit = enable;

        if (!this._enableOrbit && this._mode === 'orbit') {
            this._setMode('fly');
        }
    }

    get enableOrbit() {
        return this._enableOrbit;
    }

    /**
     * Enable panning.
     *
     * @attribute
     * @title Enable Panning
     * @type {boolean}
     */
    enablePan = true;

    /**
     * The focus damping. A higher value means more damping. A value of 0 means no damping.
     * The damping is applied to the orbit mode.
     *
     * @attribute
     * @title Focus Damping
     * @type {number}
     * @default 0.98
     */
    set focusDamping(damping) {
        this._focusController.focusDamping = damping;
    }

    get focusDamping() {
        return this._focusController.focusDamping;
    }

    /**
     * The focus point.
     *
     * @attribute
     * @title Focus Point
     * @type {Vec3}
     * @default [0, 0, 0]
     */
    set focusPoint(point) {
        const position = this._camera.entity.getPosition();
        this._startZoomDist = position.distance(point);
        this._controller.attach(this._pose.look(position, point), false);
    }

    get focusPoint() {
        return this._pose.getFocus(tmpV1);
    }

    /**
     * The move damping. In the range 0 to 1, where a value of 0 means no damping and 1 means full
     * damping. The damping is applied to the fly mode and the orbit mode when panning.
     *
     * @attribute
     * @title Move Damping
     * @type {number}
     * @default 0.98
     */
    set moveDamping(damping) {
        this._flyController.moveDamping = damping;
    }

    get moveDamping() {
        return this._flyController.moveDamping;
    }

    /**
     * The fly move speed relative to the scene size.
     *
     * @attribute
     * @title Move Speed
     * @type {number}
     */
    moveSpeed = 10;

    /**
     * The fast fly move speed relative to the scene size.
     *
     * @attribute
     * @title Move Fast Speed
     * @type {number}
     */
    moveFastSpeed = 20;

    /**
     * The slow fly move speed relative to the scene size.
     *
     * @attribute
     * @title Move Slow Speed
     * @type {number}
     */
    moveSlowSpeed = 5;

    /**
     * The rotate damping. In the range 0 to 1, where a value of 0 means no damping and 1 means full
     * damping. The damping is applied to both the fly and orbit modes.
     *
     * @attribute
     * @title Rotate Damping
     * @type {number}
     * @default 0.98
     */
    set rotateDamping(damping) {
        this._flyController.rotateDamping = damping;
        this._orbitController.rotateDamping = damping;
    }

    get rotateDamping() {
        return this._orbitController.rotateDamping;
    }

    /**
     * The rotation speed.
     *
     * @attribute
     * @title Rotate Speed
     * @type {number}
     */
    rotateSpeed = 0.2;

    /**
     * The rotation joystick sensitivity.
     *
     * @attribute
     * @title Rotate Joystick Sensitivity
     * @type {number}
     */
    rotateJoystickSens = 2;

    /**
     * The zoom damping. In the range 0 to 1, where a value of 0 means no damping and 1 means full
     * damping. The damping is applied to the orbit mode.
     *
     * @attribute
     * @title Zoom Damping
     * @type {number}
     * @default 0.98
     */
    set zoomDamping(damping) {
        this._orbitController.zoomDamping = damping;
    }

    get zoomDamping() {
        return this._orbitController.zoomDamping;
    }

    /**
     * The touch zoom pinch sensitivity.
     *
     * @attribute
     * @title Zoom
     * @type {number}
     */
    zoomPinchSens = 5;

    /**
     * The zoom range.
     *
     * @attribute
     * @title Zoom Range
     * @type {Vec2}
     * @default [0.01, 0]
     */
    set zoomRange(range) {
        this._zoomRange.x = range.x;
        this._zoomRange.y = range.y <= range.x ? Infinity : range.y;
        this._orbitController.zoomRange = this._zoomRange;
    }

    get zoomRange() {
        return this._zoomRange;
    }

    /**
     * The maximum distance from the origin.
     *
     * @attribute
     * @title Max Distance
     * @type {number}
     */
    maxDistance = 800;

    /**
     * Where the camera is allowed to be, horizontally. Follows the shape of the
     * mapped terrain rather than a rectangle around it. While unset, the older
     * spherical `maxDistance` limit is used instead.
     *
     * @type {{contains: (x: number, z: number) => boolean,
     *         distanceTo: (x: number, z: number) => number}|null}
     */
    _playArea = null;

    /**
     * The play area proper only engages once the camera has reached it. Until
     * then the camera is held at whatever distance it opened at, so a start
     * position outside the terrain keeps working without letting the camera
     * drift off into empty space.
     *
     * @type {boolean}
     */
    _boundsArmed = false;

    /**
     * How far from the terrain the camera may sit before it first arrives.
     * Measured from the opening viewpoint. Null until the first frame.
     *
     * @type {number|null}
     * @private
     */
    _entryLimit = null;

    /** @type {number} @private */
    _lastInsideX = 0;

    /** @type {number} @private */
    _lastInsideZ = 0;

    /** @type {boolean} @private */
    _lastInsideValid = false;

    /**
     * A cúpula do céu, que é quem manda nos limites quando existe.
     *
     * @type {{limites: () => object|null}|null}
     * @private
     */
    _cupula = null;

    /**
     * A folga entre a câmara e a parede da cúpula, em metros. Encostar
     * mesmo à parede punha a fotografia do céu à distância de um palmo, e
     * vê-se-lhe o grão.
     *
     * @type {number}
     */
    margemDaCupula = 10;

    /**
     * Se a câmara é travada quando chega ao fim do mundo.
     *
     * Desligada: não há parede, tecto nem chão — anda-se para onde se
     * quiser, incluindo por baixo do terreno e para lá do céu. As medidas
     * da cúpula continuam a ser lidas e as contas continuam todas de pé;
     * basta voltar a pôr isto verdadeiro para o mundo ter fim outra vez.
     *
     * @attribute
     * @title Travagem
     * @type {boolean}
     */
    travagem = false;

    /**
     * Se carregar sem largar (meio segundo, parado) marca o sítio: o local
     * marcado, com as direções até lá e a partilha (ver "O local marcado",
     * no index.html, que o liga e desliga). Carregar e largar o botão
     * direito sem arrastar marca também.
     *
     * @type {boolean}
     */
    marcarAoPremir = false;

    /**
     * Quando cada gesto foi dito às instruções pela última vez.
     *
     * @type {Object<string, number>}
     * @private
     */
    _gestosAvisados = {};

    /**
     * Diz à câmara onde estão as paredes da cúpula.
     *
     * @param {{limites: () => object|null}} ceu - O céu do bairro.
     */
    setCupula(ceu) {
        this._cupula = ceu || null;
    }

    /**
     * As medidas da cúpula neste instante, ou nada se ela estiver
     * desligada — nesse caso valem os limites antigos, os do terreno.
     *
     * @returns {object|null} As medidas.
     * @private
     */
    _medidasDaCupula() {
        // A página diz-lhe qual é o céu mal ele nasce; se por alguma razão
        // isso ainda não aconteceu, procura-o onde ele está sempre.
        const ceu = this._cupula ||
            (typeof window !== 'undefined' ? window.ceu : null);
        if (!ceu || typeof ceu.limites !== 'function') {
            return null;
        }
        try {
            return ceu.limites();
        } catch (e) {
            return null;
        }
    }

    /**
     * Até onde a câmara pode descer.
     *
     * @returns {number} A altura mínima.
     * @private
     */
    _alturaMinima() {
        if (!this.travagem) {
            return -Infinity;
        }
        const cupula = this._medidasDaCupula();
        // A folga vale para as paredes e para a abóbada, onde encostar
        // deixaria a fotografia à distância de um palmo. No chão não: aí o
        // que se quer é poder descer até às ruas como sempre se desceu.
        return cupula ? Math.max(1, cupula.chao) : 1;
    }

    /**
     * Até onde a câmara pode subir.
     *
     * @returns {number} A altura máxima.
     * @private
     */
    _alturaMaxima() {
        if (!this.travagem) {
            return Infinity;
        }
        const cupula = this._medidasDaCupula();
        return cupula ? cupula.topo - this.margemDaCupula : 63.28;
    }

    /**
     * A que distância do eixo da cúpula está a parede, à altura dada.
     *
     * Abaixo da barriga a parede sobe a direito; acima dela é uma abóbada,
     * e vai-se fechando até ao alto.
     *
     * @param {object} cupula - As medidas da cúpula.
     * @param {number} altura - A altura a que se está.
     * @returns {number} O raio da parede a essa altura.
     * @private
     */
    _paredeA(cupula, altura) {
        const acima = altura - cupula.barriga;
        if (acima <= 0) {
            return cupula.raio;
        }
        const sobra = cupula.raio * cupula.raio - acima * acima;
        return sobra > 0 ? Math.sqrt(sobra) : 0;
    }

    /**
     * Restricts the camera to the shape of the mapped terrain.
     *
     * @param {{contains: (x: number, z: number) => boolean,
     *          distanceTo: (x: number, z: number) => number}} area - Play area.
     */
    setPlayArea(area) {
        this._playArea = area;
        this._boundsArmed = false;
        this._entryLimit = null;
        this._lastInsideValid = false;
    }

    /**
     * @param {number} x - World X.
     * @param {number} z - World Z.
     * @returns {boolean} Whether the camera may stand here.
     * @private
     */
    _positionAllowed(x, z) {
        if (this._boundsArmed) {
            return this._playArea.contains(x, z);
        }
        return this._playArea.distanceTo(x, z) <= this._entryLimit;
    }

    /**
     * The zoom speed relative to the scene size.
     *
     * @attribute
     * @title Zoom Speed
     * @type {number}
     */
    zoomSpeed = 0.0006;

    /**
     * The pitch range. In the range -360 to 360 degrees. The pitch range is applied to the fly mode
     * and the orbit mode.
     *
     * @attribute
     * @title Pitch Range
     * @type {Vec2}
     * @default [-360, 360]
     */
    set pitchRange(range) {
        this._pitchRange.x = math.clamp(range.x, -360, 360);
        this._pitchRange.y = math.clamp(range.y, -360, 360);
        this._flyController.pitchRange = this._pitchRange;
        this._orbitController.pitchRange = this._pitchRange;
    }

    get pitchRange() {
        return this._pitchRange;
    }

    /**
     * The yaw range. In the range -360 to 360 degrees. The pitch range is applied to the fly mode
     * and the orbit mode.
     *
     * @attribute
     * @title Yaw Range
     * @type {Vec2}
     * @default [-360, 360]
     */
    set yawRange(range) {
        this._yawRange.x = math.clamp(range.x, -360, 360);
        this._yawRange.y = math.clamp(range.y, -360, 360);
        this._flyController.yawRange = this._yawRange;
        this._orbitController.yawRange = this._yawRange;
    }

    get yawRange() {
        return this._yawRange;
    }

    /**
     * The joystick event name for the UI position for the base and stick elements.
     * The event name is appended with the side: 'left' or 'right'.
     *
     * @attribute
     * @title Joystick Base Event Name
     * @type {string}
     */
    joystickEventName = 'joystick';

    /**
     * The layout of the mobile input. The layout can be one of the following:
     *
     * - `joystick-joystick`: Two virtual joysticks.
     * - `joystick-touch`: One virtual joystick and one touch.
     * - `touch-joystick`: One touch and one virtual joystick.
     * - `touch-touch`: Two touches.
     *
     * Default is `joystick-touch`.
     *
     * @attribute
     * @title Use Virtual Gamepad
     * @type {MobileInputLayout}
     * @default joystick-touch
     */
    set mobileInputLayout(layout) {
        if (!/(?:joystick|touch)-(?:joystick|touch)/.test(layout)) {
            console.warn(`CameraControls: invalid mobile input layout: ${layout}`);
            return;
        }
        this._flyMobileInput.layout = layout;
    }

    get mobileInputLayout() {
        return this._flyMobileInput.layout;
    }

    /**
     * The gamepad dead zone.
     *
     * @attribute
     * @title Gamepad Dead Zone
     * @type {Vec2}
     */
    gamepadDeadZone = new Vec2(0.3, 0.6);

    constructor({ app, entity, ...args }) {
        super({ app, entity, ...args });
        if (!this.entity.camera) {
            console.error('CameraControls: camera component not found');
            return;
        }
        this._camera = this.entity.camera;

        // set orbit controller defaults
        this._orbitController.zoomRange = new Vec2(0.01, Infinity);

        // attach input
        this._desktopInput.attach(this.app.graphicsDevice.canvas);
        this._orbitMobileInput.attach(this.app.graphicsDevice.canvas);
        this._flyMobileInput.attach(this.app.graphicsDevice.canvas);
        this._gamepadInput.attach(this.app.graphicsDevice.canvas);

        // Apontar e ir: um clique no bairro leva a câmara até lá.
        this._escutarCliques(this.app.graphicsDevice.canvas);

        // O gesto de aproximar com a roda do rato (para as instruções).
        if (typeof window !== 'undefined') {
            window.addEventListener('wheel', (e) => {
                if (e.deltaY < 0) this._avisarGesto('aproximar');
            }, { passive: true, capture: true });

            // O + e o − do teclado aproximam e afastam: fazem o mesmo que
            // um passo da roda do rato, ao meio da tela. Não contam a
            // escrever numa caixa (a pesquisa das casas, por exemplo), nem
            // com o Ctrl (é o zoom da página).
            window.addEventListener('keydown', (e) => {
                if (e.ctrlKey || e.metaKey || e.altKey || !this.enabled) return;
                const alvo = e.target;
                if (alvo && (alvo.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(alvo.tagName))) return;
                let passo = 0;
                if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') passo = -100;
                else if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') passo = 100;
                if (!passo) return;
                const tela = this.app.graphicsDevice.canvas;
                const caixa = tela.getBoundingClientRect();
                tela.dispatchEvent(new WheelEvent('wheel', {
                    deltaY: passo, deltaMode: 0, bubbles: true, cancelable: true,
                    clientX: caixa.left + caixa.width / 2, clientY: caixa.top + caixa.height / 2
                }));
            });
        }

        // expose ui events
        this._flyMobileInput.on('joystick:position:left', ([bx, by, sx, sy]) => {
            if (this._mode !== 'fly') {
                return;
            }
            this.app.fire(`${this.joystickEventName}:left`, bx, by, sx, sy);
        });
        this._flyMobileInput.on('joystick:position:right', ([bx, by, sx, sy]) => {
            if (this._mode !== 'fly') {
                return;
            }
            this.app.fire(`${this.joystickEventName}:right`, bx, by, sx, sy);
        });

        // pose
        const startPos = this._camera.entity.getPosition();
        const startTarget = new Vec3().copy(this._camera.entity.forward).mulScalar(200).add(startPos);
        this._pose.look(startPos, startTarget);

        // mode
        this._setMode('orbit');

        // state
        this.on('state', () => {
            // discard inputs
            this._desktopInput.read();
            this._orbitMobileInput.read();
            this._flyMobileInput.read();
            this._gamepadInput.read();
        });

        // destroy
        this.on('destroy', this._destroy, this);
    }

    /**
     * @private
     */
    _destroy() {
        this._desktopInput.destroy();
        this._orbitMobileInput.destroy();
        this._flyMobileInput.destroy();
        this._gamepadInput.destroy();

        this._flyController.destroy();
        this._orbitController.destroy();

        if (this._largarCliques) {
            this._largarCliques();
        }
        if (this._leitorDoSitio) {
            this._leitorDoSitio.destroy();
            this._leitorDoSitio = null;
        }
    }

    /**
     * Ouve o rato e os dedos em cima do bairro.
     *
     * O rato a passar por cima diz onde pôr a pirâmide. Um clique leva a
     * câmara: conta como clique o que se larga depressa e quase no mesmo
     * sítio em que se carregou, com o botão esquerdo, sem Ctrl, Shift nem
     * Alt, e com um dedo só do princípio ao fim — dois dedos são pinça ou
     * deslize, nunca um clique. Os marcadores e os menus estão por cima do
     * bairro e ficam-lhe com o rato; aqui só chega o que é do bairro, e o
     * rato que passa para cima deles sai do bairro (e a pirâmide some).
     *
     * @param {HTMLCanvasElement} tela - A tela onde o bairro é desenhado.
     * @private
     */
    _escutarCliques(tela) {
        /** @type {Map<number, {x: number, y: number, t: number}>} */
        const pousados = new Map();
        let variosDedos = false;
        const apontar = this._apontar;

        // Carregar sem largar (ver `marcarAoPremir`): os relógios do aviso e
        // do premir, e se o premir já aconteceu (aí o largar não é clique).
        const PREMIR_DURACAO = 500;
        const PREMIR_AVISO = 150;
        let relogioDoAviso = null;
        let relogioDoPremir = null;
        let premiu = false;
        const pararOPremir = () => {
            clearTimeout(relogioDoAviso);
            clearTimeout(relogioDoPremir);
            relogioDoAviso = relogioDoPremir = null;
        };
        const premir = (cx, cy) => {
            if (!this.marcarAoPremir || !this._podeApontar()) return;
            const caixa = tela.getBoundingClientRect();
            const x = cx - caixa.left;
            const y = cy - caixa.top;
            this._sitioEm(x, y).then((sitio) => {
                if (sitio) this._avisarPremir('premirNoBairro', x, y, sitio);
            });
        };
        let olhou = false;

        // Só o rato aponta: um dedo não passa por cima de nada sem tocar.
        const aoMexer = (e) => {
            if (e.pointerType !== 'mouse') {
                return;
            }
            const caixa = tela.getBoundingClientRect();
            apontar.x = e.clientX - caixa.left;
            apontar.y = e.clientY - caixa.top;
            apontar.dentro = true;
            apontar.aArrastar = e.buttons !== 0;
            apontar.mexeu = true;
            const inicio = pousados.get(e.pointerId);
            if (inicio && Math.hypot(e.clientX - inicio.x, e.clientY - inicio.y) > CLIQUE_MEXIDA_RATO) {
                pararOPremir();
                // Arrastar com o botão esquerdo roda a vista: é o "olhar à
                // volta" das instruções.
                if (!olhou && (e.buttons & 1) && !e.ctrlKey) {
                    olhou = true;
                    this._avisarGesto('olhar');
                }
            }
        };

        const aoPousar = (e) => {
            if (pousados.size === 0) {
                variosDedos = false;
            }
            pousados.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now() });
            if (pousados.size > 1) {
                variosDedos = true;
            }
            if (e.pointerType === 'mouse') {
                apontar.aArrastar = true;
            }
            olhou = false;
            premiu = false;
            pararOPremir();
            if (e.pointerType === 'mouse' && e.button === 0 && this.marcarAoPremir && !variosDedos &&
                !(e.ctrlKey || e.shiftKey || e.altKey || e.metaKey)) {
                const cx = e.clientX;
                const cy = e.clientY;
                relogioDoAviso = setTimeout(() => {
                    if (!this._podeApontar()) return;
                    const caixa = tela.getBoundingClientRect();
                    this._avisarPremir('aPremirNoBairro', cx - caixa.left, cy - caixa.top, null);
                }, PREMIR_AVISO);
                relogioDoPremir = setTimeout(() => {
                    premiu = true;
                    premir(cx, cy);
                }, PREMIR_DURACAO);
            }
        };

        const aoLargar = (e) => {
            if (e.pointerType === 'mouse') {
                aoMexer(e);
                apontar.aArrastar = false;
            }
            const inicio = pousados.get(e.pointerId);
            pousados.delete(e.pointerId);
            pararOPremir();
            if (!inicio || variosDedos) {
                return;
            }
            if (premiu) {
                premiu = false;
                return;
            }
            // O botão direito carregado e largado sem arrastar marca o sítio.
            if (e.pointerType === 'mouse' && e.button === 2) {
                if (Math.hypot(e.clientX - inicio.x, e.clientY - inicio.y) <= CLIQUE_MEXIDA_RATO) {
                    premir(e.clientX, e.clientY);
                }
                return;
            }
            if (e.pointerType === 'mouse' && e.button !== 0) {
                return;
            }
            if (e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) {
                return;
            }
            const mexida = Math.hypot(e.clientX - inicio.x, e.clientY - inicio.y);
            const limite = e.pointerType === 'mouse' ? CLIQUE_MEXIDA_RATO : CLIQUE_MEXIDA_DEDO;
            if (mexida > limite || performance.now() - inicio.t > CLIQUE_DURACAO_MAXIMA) {
                return;
            }
            this._cliqueNoBairro(e.clientX, e.clientY);
        };

        // O navegador tirou o dedo ao site (para rolar, para um gesto dele):
        // o que ia a meio já não é um clique.
        const aoDesistir = (e) => {
            pararOPremir();
            pousados.delete(e.pointerId);
            variosDedos = true;
            if (e.pointerType === 'mouse') {
                apontar.aArrastar = false;
            }
        };

        const aoSair = (e) => {
            if (e.pointerType === 'mouse') {
                apontar.dentro = false;
                if (typeof window !== 'undefined') {
                    window.desenho?.acordar?.();
                }
            }
        };

        tela.addEventListener('pointerdown', aoPousar);
        tela.addEventListener('pointerup', aoLargar);
        tela.addEventListener('pointercancel', aoDesistir);
        tela.addEventListener('pointermove', aoMexer);
        tela.addEventListener('pointerleave', aoSair);

        this._largarCliques = () => {
            tela.removeEventListener('pointerdown', aoPousar);
            tela.removeEventListener('pointerup', aoLargar);
            tela.removeEventListener('pointercancel', aoDesistir);
            tela.removeEventListener('pointermove', aoMexer);
            tela.removeEventListener('pointerleave', aoSair);
        };
    }

    /**
     * Se, neste momento, apontar para o bairro leva a algum lado.
     *
     * Não se vai a lado nenhum com os óculos postos, nem com a
     * ferramenta de medir ligada no menu de desenvolvedor — aí o clique
     * é dela.
     *
     * @returns {boolean} Se leva.
     * @private
     */
    _podeApontar() {
        if (!this.enabled || this.app.xr?.active) {
            return false;
        }
        if (typeof document !== 'undefined') {
            if (document.body.classList.contains('em-cartao')) {
                return false;
            }
            const medir = document.getElementById('dev-measure-mode');
            if (medir && medir.checked) {
                return false;
            }
        }
        return true;
    }

    /**
     * Carregou-se num ponto do bairro: descobre-se que sítio é, e vai-se lá.
     *
     * @param {number} x - Onde se carregou, em pontos da janela.
     * @param {number} y - Onde se carregou, em pontos da janela.
     * @private
     */
    _cliqueNoBairro(x, y) {
        if (!this._podeApontar()) {
            return;
        }
        const caixa = this.app.graphicsDevice.canvas.getBoundingClientRect();
        this._sitioEm(x - caixa.left, y - caixa.top).then((sitio) => {
            if (sitio) {
                this._irAte(sitio);
            }
        });
    }

    /**
     * O sítio do bairro que está num ponto do ecrã, ou nada se ali só
     * houver céu.
     *
     * Usa a profundidade já lida da placa gráfica se a câmara não se tiver
     * mexido; caso contrário captura uma nova leitura (sem atropelar uma
     * leitura já em curso). Se a placa não souber, vale o chão do bairro,
     * um plano à altura de ALTURA_DO_CHAO.
     *
     * @param {number} px - Na tela, da esquerda.
     * @param {number} py - Na tela, de cima.
     * @returns {Promise<Vec3|null>} O sítio.
     * @private
     */
    async _sitioEm(px, py) {
        const noChao = () => this._sitioValido(this._sitioNoChao(px, py));
        if (await this._garantirProfundidadeAtual()) {
            const ponto = this._desprojetarPonto(px, py, new Vec3());
            return ponto ? this._sitioValido(ponto) : noChao();
        }
        if (this._profundidade.promessa) {
            await this._profundidade.promessa.catch(() => {});
        }
        const ler = this._prepararLeitura();
        if (!ler) {
            return noChao();
        }
        try {
            const ponto = await ler(px, py);
            return ponto ? this._sitioValido(ponto) : noChao();
        } catch (e) {
            return noChao();
        }
    }

    /**
     * Dimensões da tela em pontos CSS, alinhadas com `screenToWorld`.
     *
     * @returns {{width: number, height: number}} Largura e altura.
     * @private
     */
    _medidasDaTela() {
        const gd = this.app?.graphicsDevice;
        const rect = gd && gd.clientRect;
        const tela = gd && gd.canvas;
        return {
            width: Math.max(1, (rect && rect.width) || (tela && tela.clientWidth) || 1),
            height: Math.max(1, (rect && rect.height) || (tela && tela.clientHeight) || 1)
        };
    }

    /**
     * Quantas peças dos prédios à volta estão visíveis neste momento.
     *
     * @returns {number} Número de instâncias visíveis.
     * @private
     */
    _edificiosVisiveis() {
        const camada = this.app?.scene?.layers?.getLayerByName('Edificios');
        if (!camada) return 0;
        let n = 0;
        const lista = camada.meshInstances;
        for (let i = 0; i < lista.length; i++) {
            if (lista[i].visible) n++;
        }
        return n;
    }

    /**
     * Se o bairro ainda está a receber malha ou manchas da rede, para
     * refrescar a profundidade em cache quando chegam novos pedaços.
     *
     * @returns {boolean} Se ainda está a carregar.
     * @private
     */
    _cenaACarregar() {
        try {
            if (typeof window !== 'undefined' && window.bairroMalha && typeof window.bairroMalha.medir === 'function') {
                const m = window.bairroMalha.medir();
                if (m !== null && m < 1) return true;
            }
            const diretor = this.app?.renderer?.gsplatDirector;
            if (diretor) {
                for (const dados of diretor.camerasMap.values()) {
                    for (const camada of dados.layersMap.values()) {
                        const mundo = camada.gsplatManager && camada.gsplatManager.world;
                        if (mundo && mundo.pendingLoadCount > 0) return true;
                    }
                }
            }
        } catch (e) { /* segue sem esperar */ }
        return false;
    }

    /**
     * Diz se a profundidade guardada em memória ainda corresponde à vista
     * actual da câmara e ao estado da tela.
     *
     * @returns {boolean} Se está válida.
     * @private
     */
    _profundidadeValidaParaCamaraAtual() {
        const prof = this._profundidade;
        if (!prof.valida || !prof.dados || !this._camera) return false;
        const { width: telaLargura, height: telaAltura } = this._medidasDaTela();
        const largura = Math.max(1, Math.floor(telaLargura * PIRAMIDE_ESCALA_LEITURA));
        const altura = Math.max(1, Math.floor(telaAltura * PIRAMIDE_ESCALA_LEITURA));
        if (prof.largura !== largura || prof.altura !== altura ||
            prof.telaLargura !== telaLargura || prof.telaAltura !== telaAltura) {
            return false;
        }
        const camara = this._camera.entity;
        const fov = this._camera.fov || 60;
        if (camara.getPosition().distance(prof.camara) > 0.005 ||
            camara.getEulerAngles().distance(prof.angulos) > 0.02 ||
            Math.abs(fov - prof.fov) > 0.01) {
            return false;
        }
        if (this._edificiosVisiveis() !== prof.edifVisiveis) {
            return false;
        }
        return true;
    }

    /**
     * Garante que a profundidade em memória corresponde à vista actual,
     * esperando uma captura em curso ou lançando uma nova se necessário.
     *
     * @returns {Promise<boolean>} Se ficou disponível.
     * @private
     */
    async _garantirProfundidadeAtual() {
        if (this._profundidadeValidaParaCamaraAtual()) {
            return true;
        }
        for (let tentativa = 0; tentativa < 2; tentativa++) {
            const ok = await this._capturarProfundidade();
            if (!ok) return false;
            if (this._profundidadeValidaParaCamaraAtual()) {
                return true;
            }
        }
        return this._profundidade.valida && !!this._profundidade.dados;
    }

    /**
     * Captura de uma só vez o mapa de profundidade do ecrã inteiro (a um
     * quarto da resolução) para memória, permitindo calcular o sítio sob o
     * rato a cada imagem sem pedir mais leituras à placa gráfica enquanto a
     * câmara estiver parada.
     *
     * @returns {Promise<boolean>} Se a leitura terminou com sucesso.
     * @private
     */
    _capturarProfundidade() {
        const prof = this._profundidade;
        if (prof.aLer && prof.promessa) {
            return prof.promessa;
        }
        const { width: telaLargura, height: telaAltura } = this._medidasDaTela();
        const largura = Math.max(1, Math.floor(telaLargura * PIRAMIDE_ESCALA_LEITURA));
        const altura = Math.max(1, Math.floor(telaAltura * PIRAMIDE_ESCALA_LEITURA));
        const marcas = this._piramide ?
            [this._piramide.entidade, this._piramide.quadrado].filter(e => e.enabled) : [];

        let invViewProj;
        let near;
        let far;
        let isOrtho;
        let isWebGL2;
        let snapPos;
        let snapAng;
        let snapFov;
        let edifVisiveis;
        let depthBuffer;
        let renderTargetDepth;

        try {
            if (!this._leitorDoSitio) {
                this._leitorDoSitio = new Picker(this.app, largura, altura, true);
            } else if (this._leitorDoSitio.width !== largura || this._leitorDoSitio.height !== altura) {
                this._leitorDoSitio.resize(largura, altura);
            }
            marcas.forEach((e) => { e.enabled = false; });
            this._leitorDoSitio.prepare(this._camera, this.app.scene);

            depthBuffer = this._leitorDoSitio.depthBuffer;
            renderTargetDepth = this._leitorDoSitio.renderTargetDepth;
            if (!depthBuffer || depthBuffer.width !== largura || depthBuffer.height !== altura) {
                prof.semProfundidade = !depthBuffer;
                return Promise.resolve(false);
            }
            const cam = this._camera.camera;
            invViewProj = tmpM1.mul2(cam.projectionMatrix, cam.viewMatrix).clone().invert();
            near = this._camera.nearClip;
            far = this._camera.farClip;
            isOrtho = this._camera.projection === PROJECTION_ORTHOGRAPHIC;
            isWebGL2 = !!this.app.graphicsDevice.isWebGL2;
            const camEnt = this._camera.entity;
            snapPos = camEnt.getPosition().clone();
            snapAng = camEnt.getEulerAngles().clone();
            snapFov = this._camera.fov || 60;
            edifVisiveis = this._edificiosVisiveis();
        } catch (e) {
            return Promise.resolve(false);
        } finally {
            marcas.forEach((e) => { e.enabled = true; });
        }

        const bytes = largura * altura * 4;
        if (!prof.dadosProximo || prof.dadosProximo.length !== bytes) {
            prof.dadosProximo = new Uint8Array(bytes);
        }
        const destino = prof.dadosProximo;
        prof.aLer = true;
        prof.ultimaCaptura = performance.now();
        prof.semProfundidade = false;

        const promessa = depthBuffer.read(0, 0, largura, altura, {
            immediate: true,
            renderTarget: renderTargetDepth,
            data: destino
        }).then((resultado) => {
            if (!this._camera || this.app?._destroyed) {
                return false;
            }
            const antigo = prof.dados;
            prof.dados = (resultado && resultado.length === bytes) ? resultado : destino;
            if (prof.dados === destino) {
                prof.dadosProximo = antigo;
            }
            prof.largura = largura;
            prof.altura = altura;
            prof.telaLargura = telaLargura;
            prof.telaAltura = telaAltura;
            prof.invViewProj.copy(invViewProj);
            prof.near = near;
            prof.far = far;
            prof.isOrtho = isOrtho;
            prof.isWebGL2 = isWebGL2;
            prof.camara.copy(snapPos);
            prof.angulos.copy(snapAng);
            prof.fov = snapFov;
            prof.edifVisiveis = edifVisiveis;
            prof.valida = true;
            prof.recemChegou = true;
            if (this._apontar.dentro && !this._apontar.aArrastar && typeof window !== 'undefined') {
                window.desenho?.acordar?.();
            }
            return true;
        }).catch(() => false).finally(() => {
            prof.aLer = false;
            if (prof.promessa === promessa) {
                prof.promessa = null;
            }
        });
        prof.promessa = promessa;
        return promessa;
    }

    /**
     * Lê a profundidade linear normalizada de um pixel inteiro do buffer.
     *
     * @param {number} ix - Coordenada X no buffer.
     * @param {number} iy - Coordenada Y no buffer (de cima).
     * @returns {number|null} Profundidade linear ou null se vazio.
     * @private
     */
    _lerProfundidadeTexel(ix, iy) {
        const prof = this._profundidade;
        const row = prof.isWebGL2 ? (prof.altura - 1 - iy) : iy;
        const off = (row * prof.largura + ix) * 4;
        const buf = prof.dados;
        const intBits = ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0;
        if (intBits === 4294967295) return null;
        _intView[0] = intBits;
        const d = _floatView[0];
        return (d > 0 && isFinite(d)) ? d : null;
    }

    /**
     * Interpola suavemente a profundidade linear (em 1/z, correcto em
     * perspectiva) entre os 4 texéis vizinhos da mesma superfície, evitando
     * degraus de 4×4 pixéis sem misturar telhados com ruas atrás deles.
     *
     * @param {number} px - Na tela, da esquerda.
     * @param {number} py - Na tela, de cima.
     * @returns {number|null} Profundidade interpolada ou null.
     * @private
     */
    _lerProfundidadeSuave(px, py) {
        const prof = this._profundidade;
        const w = prof.largura;
        const h = prof.altura;
        const u = math.clamp((px / prof.telaLargura) * w - 0.5, 0, w - 1);
        const v = math.clamp((py / prof.telaAltura) * h - 0.5, 0, h - 1);
        const ix0 = Math.floor(u);
        const iy0 = Math.floor(v);
        const ix1 = Math.min(ix0 + 1, w - 1);
        const iy1 = Math.min(iy0 + 1, h - 1);
        const fx = u - ix0;
        const fy = v - iy0;

        const dBase = this._lerProfundidadeTexel(fx < 0.5 ? ix0 : ix1, fy < 0.5 ? iy0 : iy1);
        if (dBase === null) return null;

        const lim = Math.max(0.5 / prof.far, dBase * 0.06);
        let sumW = 0;
        let sumInv = 0;
        const acumular = (ix, iy, peso) => {
            if (peso <= 0) return;
            const d = this._lerProfundidadeTexel(ix, iy);
            if (d !== null && Math.abs(d - dBase) <= lim) {
                sumW += peso;
                sumInv += peso / d;
            }
        };
        acumular(ix0, iy0, (1 - fx) * (1 - fy));
        acumular(ix1, iy0, fx * (1 - fy));
        acumular(ix0, iy1, (1 - fx) * fy);
        acumular(ix1, iy1, fx * fy);
        return (sumW > 0 && sumInv > 0) ? (sumW / sumInv) : dBase;
    }

    /**
     * Reconstrói a posição 3D mundial directamente sob as coordenadas
     * contínuas do rato `(px, py)` usando a profundidade guardada em memória.
     *
     * @param {number} px - Na tela, da esquerda.
     * @param {number} py - Na tela, de cima.
     * @param {Vec3} out - Vector onde escrever o ponto.
     * @returns {Vec3|null} O ponto, ou null se céu.
     * @private
     */
    _desprojetarPonto(px, py, out) {
        const prof = this._profundidade;
        if (!prof.valida || !prof.dados) return null;
        const d = this._lerProfundidadeSuave(px, py);
        if (d === null) return null;
        const ndcDepth = prof.isOrtho ? d : prof.far * d / (d * (prof.far - prof.near) + prof.near);
        tmpV4.set(
            (px / prof.telaLargura) * 2 - 1,
            (1 - py / prof.telaAltura) * 2 - 1,
            ndcDepth * 2 - 1,
            1
        );
        prof.invViewProj.transformVec4(tmpV4, tmpV4);
        if (Math.abs(tmpV4.w) < 1e-8) return null;
        return out.set(tmpV4.x / tmpV4.w, tmpV4.y / tmpV4.w, tmpV4.z / tmpV4.w);
    }

    /**
     * Calcula sincronamente o sítio e a normal do chão sob `(px, py)` a
     * partir do mapa de profundidade em memória.
     *
     * @param {number} px - Na tela, da esquerda.
     * @param {number} py - Na tela, de cima.
     * @param {Vec3} outSitio - Vector destino para o sítio.
     * @param {Vec3} outChao - Vector destino para a normal.
     * @returns {{sitio: Vec3|null, chao: Vec3}} O sítio válido (ou null) e a normal.
     * @private
     */
    _lerSitioEChaoNaMemoria(px, py, outSitio, outChao) {
        const prof = this._profundidade;
        outChao.set(0, 1, 0);
        const meio = this._desprojetarPonto(px, py, outSitio);
        if (!meio) {
            const chaoPlano = this._sitioValido(this._sitioNoChao(px, py, outSitio));
            return { sitio: chaoPlano, chao: outChao };
        }
        const dx = px + QUADRADO_VIZINHOS <= prof.telaLargura ? QUADRADO_VIZINHOS : -QUADRADO_VIZINHOS;
        const dy = py + QUADRADO_VIZINHOS <= prof.telaAltura ? QUADRADO_VIZINHOS : -QUADRADO_VIZINHOS;
        const direita = this._desprojetarPonto(px + dx, py, tmpP1);
        const baixo = this._desprojetarPonto(px, py + dy, tmpP2);
        if (direita && baixo) {
            tmpLado.sub2(direita, meio);
            if (dx < 0) tmpLado.mulScalar(-1);
            tmpFundo.sub2(baixo, meio);
            if (dy < 0) tmpFundo.mulScalar(-1);
            tmpV3.cross(tmpLado, tmpFundo);
            if (tmpV3.y < 0) tmpV3.mulScalar(-1);
            if (tmpV3.length() > 1e-6) {
                tmpV3.normalize();
                if (Math.acos(math.clamp(tmpV3.y, -1, 1)) * math.RAD_TO_DEG <= QUADRADO_INCLINACAO_MAXIMA) {
                    outChao.copy(tmpV3);
                }
            }
        }
        return { sitio: this._sitioValido(meio), chao: outChao };
    }

    /**
     * Projecta o raio da câmara actual pelo ponto `(px, py)` contra o plano
     * local `(pontoNoPlano, normalDoPlano)` — mantém a pirâmide colada ao
     * cursor à velocidade do ecrã enquanto uma nova leitura da placa corre.
     *
     * @param {number} px - Na tela, da esquerda.
     * @param {number} py - Na tela, de cima.
     * @param {Vec3} pontoNoPlano - Ponto de referência na superfície.
     * @param {Vec3} normalDoPlano - Normal da superfície.
     * @param {Vec3} out - Vector onde guardar a intersecção.
     * @returns {Vec3|null} O ponto válido ou null.
     * @private
     */
    _projetarNoPlano(px, py, pontoNoPlano, normalDoPlano, out) {
        const origem = this._camera.screenToWorld(px, py, this._camera.nearClip, tmpRayO);
        const direcao = this._camera.screenToWorld(px, py, this._camera.farClip, tmpRayD).sub(origem).normalize();
        let normal = normalDoPlano;
        let denom = direcao.dot(normal);
        if (denom > -1e-4) {
            normal = Vec3.UP;
            denom = direcao.dot(normal);
            if (denom > -1e-4) return null;
        }
        const t = tmpPlano.sub2(pontoNoPlano, origem).dot(normal) / denom;
        if (!(t > 0.1 && t < 5000)) return null;
        out.copy(direcao).mulScalar(t).add(origem);
        return this._sitioValido(out);
    }

    /**
     * Manda a placa gráfica desenhar o bairro para o leitor de
     * profundidade, e devolve com que se lê, depois, o sítio que está em
     * cada ponto do ecrã — tantos pontos quantos se quiser, desta mesma
     * vez. Ou nada, se a placa não o souber fazer.
     *
     * A um quarto da resolução chega para acertar num sítio, e poupa a
     * placa gráfica. A pirâmide e o quadrado saem de cena enquanto se
     * desenha, para não serem eles a resposta.
     *
     * @returns {((px: number, py: number) => Promise<Vec3|null>)|null} O
     * leitor.
     * @private
     */
    _prepararLeitura() {
        const { width: telaLargura, height: telaAltura } = this._medidasDaTela();
        const largura = Math.max(1, Math.floor(telaLargura * PIRAMIDE_ESCALA_LEITURA));
        const altura = Math.max(1, Math.floor(telaAltura * PIRAMIDE_ESCALA_LEITURA));
        const marcas = this._piramide ?
            [this._piramide.entidade, this._piramide.quadrado].filter(e => e.enabled) : [];

        try {
            if (!this._leitorDoSitio) {
                this._leitorDoSitio = new Picker(this.app, largura, altura, true);
            } else if (this._leitorDoSitio.width !== largura || this._leitorDoSitio.height !== altura) {
                this._leitorDoSitio.resize(largura, altura);
            }
            marcas.forEach((e) => { e.enabled = false; });
            this._leitorDoSitio.prepare(this._camera, this.app.scene);
        } catch (e) {
            return null;
        } finally {
            marcas.forEach((e) => { e.enabled = true; });
        }

        const leitor = this._leitorDoSitio;
        return (px, py) => {
            const x = math.clamp(Math.floor(px * PIRAMIDE_ESCALA_LEITURA), 0, largura - 1);
            const y = math.clamp(Math.floor(py * PIRAMIDE_ESCALA_LEITURA), 0, altura - 1);
            return leitor.getWorldPointAsync(x, y).then(ponto => (ponto ? ponto.clone() : null));
        };
    }

    /**
     * Onde o raio que sai da câmara por um ponto do ecrã bate no chão do
     * bairro, ou nada se o raio for para o céu.
     *
     * @param {number} px - Na tela, da esquerda.
     * @param {number} py - Na tela, de cima.
     * @param {Vec3} [out] - Vector opcional onde escrever o resultado.
     * @returns {Vec3|null} O sítio.
     * @private
     */
    _sitioNoChao(px, py, out = new Vec3()) {
        const origem = this._camera.screenToWorld(px, py, this._camera.nearClip, tmpRayO);
        const direcao = this._camera.screenToWorld(px, py, this._camera.farClip, tmpRayD).sub(origem).normalize();
        if (direcao.y > -0.01) {
            return null;
        }
        const t = (ALTURA_DO_CHAO - origem.y) / direcao.y;
        return t > 0 ? out.copy(direcao).mulScalar(t).add(origem) : null;
    }

    /**
     * Deixa passar só os sítios que são bairro: o céu e a paisagem ao
     * fundo também são desenhados, mas não são sítio aonde se vá.
     *
     * @param {Vec3|null} sitio - O sítio.
     * @returns {Vec3|null} O mesmo sítio, ou nada.
     * @private
     */
    _sitioValido(sitio) {
        if (!sitio) {
            return null;
        }
        const camara = this._pose.position;
        if (sitio.y >= camara.y) {
            return null;
        }
        if (this._playArea && typeof this._playArea.distanceTo === 'function') {
            const fora = this._playArea.contains(sitio.x, sitio.z) ? 0 : this._playArea.distanceTo(sitio.x, sitio.z);
            if (!(fora <= FOLGA_FORA_DO_TERRENO)) {
                return null;
            }
        }
        return sitio;
    }

    /**
     * Põe a câmara a caminho de um sítio do bairro.
     *
     * A câmara não desce, não se vira e não se inclina: fica à mesma
     * altura e a olhar como olhava, e desliza pelo chão na direcção do
     * sítio — de lado, o bastante para o ter à frente, e para a frente até
     * só faltar VIAGEM_APROXIMACAO do caminho. Nunca recua: com o sítio já
     * perto, só desliza de lado. E não chega tão perto que o sítio fique
     * mais de VIAGEM_ABAIXO_DO_MEIO graus abaixo do meio da vista.
     *
     * @param {Vec3} sitio - Para onde ir.
     * @private
     */
    _irAte(sitio) {
        // Carregar num sítio também é pegar na câmara (ver 'mexeu').
        this.fire('mexeu');
        this._avisarGesto('ir');
        const posicao = this._pose.position;
        const angulos = this._pose.angles;

        let inclinacao = angulos.x;
        while (inclinacao > 180) inclinacao -= 360;
        while (inclinacao < -180) inclinacao += 360;

        // Para onde se olha continua igual; o que conta é quanto o sítio
        // está à frente, nessa direcção, pelo chão.
        const rumo = angulos.y * math.DEG_TO_RAD;
        const frenteX = -Math.sin(rumo);
        const frenteZ = -Math.cos(rumo);
        const aFrente = (sitio.x - posicao.x) * frenteX + (sitio.z - posicao.z) * frenteZ;
        const desnivel = Math.max(0.5, posicao.y - sitio.y);

        // Fica a faltar só uma fracção do caminho — mas não tão perto que
        // o sítio escorregue para o fundo do ecrã, e nunca para trás.
        const olharMaisBaixo = Math.min(89, Math.max(0, -inclinacao) + VIAGEM_ABAIXO_DO_MEIO);
        const pertoDeMais = desnivel / Math.tan(olharMaisBaixo * math.DEG_TO_RAD);
        const fica = Math.max(0, Math.min(aFrente, Math.max(aFrente * VIAGEM_APROXIMACAO, pertoDeMais)));
        const para = new Vec3(sitio.x - frenteX * fica, posicao.y, sitio.z - frenteZ * fica);

        const percurso = posicao.distance(para);
        if (percurso < 0.05) {
            return;
        }

        // Quanto mais longe, mais tempo — mas a crescer muito menos do que
        // a distância: é isso que faz andar mais depressa quando se aponta
        // para longe.
        const duracao = VIAGEM_DURACAO_MINIMA +
            VIAGEM_DURACAO_EXTRA * Math.min(percurso / VIAGEM_DISTANCIA_LONGA, 1);

        this._viagem = {
            de: posicao.clone(),
            para,
            sitio: sitio.clone(),
            inclinacao0: inclinacao,
            inclinacao1: inclinacao,
            rumo0: angulos.y,
            rumo1: angulos.y,
            t: 0,
            duracao
        };
    }

    /**
     * Faz a pirâmide: quatro faces de lado, que se juntam num bico em
     * baixo, e o quadrado de cima. Tem um metro de alto e o bico no ponto
     * (0, 0, 0) — é escalada e posta no sítio a cada imagem.
     *
     * É desenhada por cima de tudo, na última camada que o motor desenha
     * (a das coisas de ecrã): numa camada anterior, o bairro era pintado
     * depois dela e tapava-a.
     *
     * @private
     */
    _fazerPiramide() {
        const L = 0.42;
        const cantos = [[-L, 1, -L], [L, 1, -L], [L, 1, L], [-L, 1, L]];
        const posicoes = [];
        const cores = [];
        const indices = [];
        const juntar = (ponto, cor) => {
            posicoes.push(ponto[0], ponto[1], ponto[2]);
            cores.push(cor[0], cor[1], cor[2], 255);
            return posicoes.length / 3 - 1;
        };
        for (let i = 0; i < 4; i++) {
            const cor = i % 2 ? PIRAMIDE_CORES.escura : PIRAMIDE_CORES.clara;
            const a = juntar([0, 0, 0], cor);
            const b = juntar(cantos[i], cor);
            const c = juntar(cantos[(i + 1) % 4], cor);
            indices.push(a, c, b);
        }
        const topo = cantos.map(canto => juntar(canto, PIRAMIDE_CORES.topo));
        indices.push(topo[0], topo[1], topo[2], topo[0], topo[2], topo[3]);

        const malha = new Mesh(this.app.graphicsDevice);
        malha.setPositions(posicoes);
        malha.setColors32(cores);
        malha.setIndices(indices);
        malha.update();

        const material = new StandardMaterial();
        material.useLighting = false;
        material.diffuse = new Color(0, 0, 0);
        material.emissive = new Color(1, 1, 1);
        material.emissiveVertexColor = true;
        material.cull = CULLFACE_NONE;
        material.depthTest = false;
        material.depthWrite = false;
        material.blendType = BLEND_NORMAL;
        material.opacity = 0;
        material.update();

        const entidade = new Entity('destino-do-clique');
        const camada = this.app.scene.layers.getLayerByName('UI') ||
            this.app.scene.layers.getLayerByName('World');
        entidade.addComponent('render', {
            meshInstances: [new MeshInstance(malha, material)],
            layers: camada ? [camada.id] : undefined,
            castShadows: false,
            receiveShadows: false
        });
        entidade.enabled = false;
        this.app.root.addChild(entidade);

        // O quadrado deitado no chão: só o contorno, branco, com um metro
        // de lado e o meio no ponto (0, 0, 0). Aparece e some com a
        // pirâmide, pelo mesmo material.
        const fora = 0.5;
        const dentro = 0.5 - QUADRADO_TRACO;
        const cantosDeFora = [[-fora, -fora], [fora, -fora], [fora, fora], [-fora, fora]];
        const cantosDeDentro = [[-dentro, -dentro], [dentro, -dentro], [dentro, dentro], [-dentro, dentro]];
        const posicoesDoQuadrado = [];
        const coresDoQuadrado = [];
        [...cantosDeFora, ...cantosDeDentro].forEach(([x, z]) => {
            posicoesDoQuadrado.push(x, 0, z);
            coresDoQuadrado.push(255, 255, 255, 255);
        });
        const indicesDoQuadrado = [];
        for (let i = 0; i < 4; i++) {
            const j = (i + 1) % 4;
            indicesDoQuadrado.push(i, j, 4 + j, i, 4 + j, 4 + i);
        }
        const malhaDoQuadrado = new Mesh(this.app.graphicsDevice);
        malhaDoQuadrado.setPositions(posicoesDoQuadrado);
        malhaDoQuadrado.setColors32(coresDoQuadrado);
        malhaDoQuadrado.setIndices(indicesDoQuadrado);
        malhaDoQuadrado.update();

        const quadrado = new Entity('chao-do-clique');
        quadrado.addComponent('render', {
            meshInstances: [new MeshInstance(malhaDoQuadrado, material)],
            layers: camada ? [camada.id] : undefined,
            castShadows: false,
            receiveShadows: false
        });
        quadrado.enabled = false;
        this.app.root.addChild(quadrado);

        this._piramide = { entidade, quadrado, material, opacidade: -1 };
    }

    /**
     * A pirâmide e o quadrado a cada imagem: onde estão, quanto se vêem, e
     * o balanço.
     *
     * Durante uma viagem ficam pousados no sítio para onde se vai. Fora
     * disso, seguem o rato — quando ele está em cima do bairro, sem estar
     * a arrastar — à velocidade do ecrã: com a câmara parada lêem
     * directamente da profundidade em memória (com interpolação entre
     * texéis) e, enquanto a câmara anda, projectam o raio actual do rato
     * contra a superfície local enquanto a leitura da placa se renova em
     * fundo. Aparecem e somem a esbater-se. A pirâmide balança um nada no
     * ar, a rodar devagar, para se ver que está viva; o quadrado fica
     * deitado no chão, inclinado como ele, e com os lados alinhados com a
     * vista.
     *
     * @param {number} dt - O tempo desde a imagem anterior.
     * @private
     */
    _atualizarPiramide(dt) {
        const apontar = this._apontar;
        const prof = this._profundidade;
        let alvo = null;
        let emViagem = false;

        if (this._viagem && this._viagem.sitio) {
            alvo = this._viagem.sitio;
            emViagem = true;
        } else if (apontar.dentro && !apontar.aArrastar && this._mode === 'fly' && this._podeApontar()) {
            const camara = this._camera.entity;
            const camPos = camara.getPosition();
            const camAng = camara.getEulerAngles();
            const camFov = this._camera.fov || 60;
            const { width: telaLargura, height: telaAltura } = this._medidasDaTela();
            const largura = Math.max(1, Math.floor(telaLargura * PIRAMIDE_ESCALA_LEITURA));
            const altura = Math.max(1, Math.floor(telaAltura * PIRAMIDE_ESCALA_LEITURA));
            const mudouTamanho = !prof.valida || prof.largura !== largura || prof.altura !== altura ||
                prof.telaLargura !== telaLargura || prof.telaAltura !== telaAltura;
            const andou = !prof.valida ||
                camPos.distance(prof.camara) > 0.005 ||
                camAng.distance(prof.angulos) > 0.02 ||
                Math.abs(camFov - prof.fov) > 0.01;
            const mexeuCamara = camPos.distance(apontar.camara) > 0.002 ||
                camAng.distance(apontar.angulos) > 0.01;
            apontar.camara.copy(camPos);
            apontar.angulos.copy(camAng);

            if (!prof.semProfundidade) {
                const edifMudou = this._edificiosVisiveis() !== prof.edifVisiveis;
                const carregando = this._cenaACarregar();
                const agora = performance.now();
                const precisaCapturar = !prof.valida || mudouTamanho || edifMudou ||
                    (andou && (!mexeuCamara || !apontar.temRef || agora - prof.ultimaCaptura > PIRAMIDE_LEITURA_MS)) ||
                    (carregando && agora - prof.ultimaCaptura > PIRAMIDE_CARGA_MS);
                if (!prof.aLer && precisaCapturar) {
                    this._capturarProfundidade();
                }
            }

            if (prof.valida && prof.dados) {
                if ((!andou && !mudouTamanho) || prof.recemChegou) {
                    prof.recemChegou = false;
                    const lido = this._lerSitioEChaoNaMemoria(apontar.x, apontar.y, tmpP0, tmpNorm);
                    if (lido.sitio) {
                        apontar.sitioRef.copy(lido.sitio);
                        apontar.chaoRef.copy(lido.chao);
                        apontar.temRef = true;
                        apontar.sitio = apontar.sitioRef;
                        apontar.chao.copy(apontar.chaoRef);
                    } else {
                        apontar.temRef = false;
                        apontar.sitio = null;
                        apontar.chao.set(0, 1, 0);
                    }
                }
                if (andou || mudouTamanho) {
                    if (apontar.temRef) {
                        const proj = this._projetarNoPlano(apontar.x, apontar.y, apontar.sitioRef, apontar.chaoRef, tmpP0);
                        apontar.sitio = proj;
                        apontar.chao.copy(apontar.chaoRef);
                    } else {
                        apontar.sitio = null;
                    }
                }
                alvo = apontar.sitio;
            } else if (prof.semProfundidade) {
                apontar.sitio = this._sitioValido(this._sitioNoChao(apontar.x, apontar.y, tmpP0));
                apontar.chao.set(0, 1, 0);
                alvo = apontar.sitio;
            }
            apontar.mexeu = false;
        }

        if (!this._piramide) {
            if (!alvo) {
                return;
            }
            this._fazerPiramide();
        }
        const { entidade, quadrado, material } = this._piramide;

        // Aparecer e sumir, a esbater (independente da cadência do ecrã).
        apontar.opacidade = math.lerp(apontar.opacidade, alvo ? 1 : 0, 1 - Math.exp(-12 * dt));
        if (alvo && apontar.opacidade > 0.995) {
            apontar.opacidade = 1;
        }
        if (!alvo && apontar.opacidade < 0.02) {
            apontar.opacidade = 0;
            if (entidade.enabled || quadrado.enabled) {
                entidade.enabled = false;
                quadrado.enabled = false;
                if (typeof window !== 'undefined') window.desenho?.acordar?.();
            }
            apontar.dist = 0;
            return;
        }
        if (Math.abs(this._piramide.opacidade - apontar.opacidade) > 0.01 ||
            (apontar.opacidade === 1 && this._piramide.opacidade !== 1)) {
            this._piramide.opacidade = apontar.opacidade;
            material.opacity = apontar.opacidade;
            material.update();
        }

        // Onde: durante o apontar, segue o raio do rato sem atraso no ecrã e
        // suaviza só a profundidade nos degraus entre telhados e ruas.
        let aDeslizar = false;
        if (alvo) {
            if (emViagem) {
                if (!entidade.enabled || apontar.opacidade < 0.1) {
                    apontar.onde.copy(alvo);
                    apontar.chaoDoQuadrado.copy(apontar.chao);
                } else {
                    apontar.onde.lerp(apontar.onde, alvo, 1 - Math.exp(-24 * dt));
                    apontar.chaoDoQuadrado.lerp(apontar.chaoDoQuadrado, apontar.chao, 1 - Math.exp(-14 * dt)).normalize();
                }
                apontar.dist = this._camera.entity.getPosition().distance(apontar.onde);
            } else {
                const origem = this._camera.screenToWorld(apontar.x, apontar.y, this._camera.nearClip, tmpRayO);
                const longe = this._camera.screenToWorld(apontar.x, apontar.y, this._camera.farClip, tmpRayD);
                const direcao = longe.sub(origem).normalize();
                const distAlvo = Math.max(0.1, tmpPlano.sub2(alvo, origem).dot(direcao));
                if (!entidade.enabled || apontar.opacidade < 0.1 || !(apontar.dist > 0)) {
                    apontar.dist = distAlvo;
                    apontar.onde.copy(alvo);
                    apontar.chaoDoQuadrado.copy(apontar.chao);
                } else {
                    if (Math.abs(apontar.dist - distAlvo) > 0.05) {
                        aDeslizar = true;
                    }
                    apontar.dist = math.lerp(apontar.dist, distAlvo, 1 - Math.exp(-28 * dt));
                    apontar.onde.copy(direcao).mulScalar(apontar.dist).add(origem);
                    if (apontar.chaoDoQuadrado.distance(apontar.chao) > 0.01) {
                        aDeslizar = true;
                    }
                    apontar.chaoDoQuadrado.lerp(apontar.chaoDoQuadrado, apontar.chao, 1 - Math.exp(-16 * dt)).normalize();
                }
            }
        }
        entidade.enabled = true;
        quadrado.enabled = true;

        // Não deixa o esbater nem um deslize a meio serem congelados pelo
        // desenho sob demanda; parado e já assente, volta a descansar.
        if (typeof window !== 'undefined' && (
            (!alvo && apontar.opacidade > 0) ||
            (alvo && apontar.opacidade < 1) ||
            aDeslizar
        )) {
            window.desenho?.acordar?.();
        }

        // Do mesmo tamanho no ecrã, perto ou longe.
        const { height: alturaTela } = this._medidasDaTela();
        const distancia = this._camera.entity.getPosition().distance(apontar.onde);
        const tamanho = distancia * 2 * Math.tan(this._camera.fov * 0.5 * math.DEG_TO_RAD) *
            PIRAMIDE_PONTOS / Math.max(1, alturaTela);

        apontar.tempo += dt;
        const balanco = tamanho * (0.2 + 0.12 * Math.sin(apontar.tempo * 4));
        entidade.setPosition(apontar.onde.x, apontar.onde.y + balanco, apontar.onde.z);
        entidade.setLocalScale(tamanho, tamanho, tamanho);

        // A rodar devagar sobre si. Com a câmara a olhar muito para baixo,
        // a pirâmide deita-se um pouco para longe dela: vista de cima era só
        // o quadrado do topo, e assim vê-se sempre como se estivesse a
        // PIRAMIDE_ELEVACAO graus de altura — com o bico no sítio na mesma.
        const descida = -this._pose.angles.x;
        const deitar = Math.max(0, descida - PIRAMIDE_ELEVACAO);
        tmpQ1.setFromAxisAngle(Vec3.UP, this._pose.angles.y);
        tmpQ2.setFromAxisAngle(Vec3.RIGHT, -deitar);
        tmpQ1.mul(tmpQ2);
        tmpQ2.setFromAxisAngle(Vec3.UP, apontar.tempo * 45);
        tmpQ1.mul(tmpQ2);
        entidade.setRotation(tmpQ1);

        // O quadrado, deitado no chão debaixo do bico: primeiro virado como
        // a vista, depois inclinado como o chão. Fica um nada acima dele,
        // para não se misturar com a terra.
        const chao = apontar.chaoDoQuadrado;
        tmpQ1.setFromDirections(Vec3.UP, chao);
        tmpQ2.setFromAxisAngle(Vec3.UP, this._pose.angles.y);
        tmpQ1.mul(tmpQ2);
        quadrado.setRotation(tmpQ1);
        const folga = tamanho * 0.03;
        quadrado.setPosition(apontar.onde.x + chao.x * folga, apontar.onde.y + chao.y * folga, apontar.onde.z + chao.z * folga);
        const lado = tamanho * QUADRADO_LADO;
        quadrado.setLocalScale(lado, lado, lado);
    }

    /**
     * @param {'orbit' | 'fly' | 'focus'} mode - The mode to set.
     * @private
     */
    _setMode(mode) {
        // override mode depending on enabled features
        switch (true) {
            case this.enableFly && !this.enableOrbit: {
                mode = 'fly';
                break;
            }
            case !this.enableFly && this.enableOrbit: {
                mode = 'orbit';
                break;
            }
            case !this.enableFly && !this.enableOrbit: {
                console.warn('CameraControls: both fly and orbit modes are disabled');
                return;
            }
        }

        // check if mode is the same
        if (this._mode === mode) {
            return;
        }
        this._mode = mode;

        // detach old controller
        if (this._controller) {
            this._controller.detach();
        }

        // attach new controller
        switch (this._mode) {
            case 'orbit': {
                this._controller = this._orbitController;
                break;
            }
            case 'fly': {
                this._controller = this._flyController;
                break;
            }
            case 'focus': {
                this._controller = this._focusController;
                break;
            }
        }
        this._controller.attach(this._pose, false);
    }

    /**
     * @param {Vec3} focus - The focus point.
     * @param {boolean} [resetZoom] - Whether to reset the zoom.
     */
    focus(focus, resetZoom = false) {
        this._viagem = null;
        this._setMode('focus');
        const zoomDist = resetZoom ?
            this._startZoomDist : this._camera.entity.getPosition().distance(focus);
        const position = tmpV1.copy(this._camera.entity.forward)
        .mulScalar(-zoomDist)
        .add(focus);
        this._controller.attach(pose.look(position, focus));
    }

    /**
     * @param {Vec3} focus - The focus point.
     * @param {boolean} [resetZoom] - Whether to reset the zoom.
     */
    look(focus, resetZoom = false) {
        this._viagem = null;
        this._setMode('focus');
        const position = resetZoom ?
            tmpV1.copy(this._camera.entity.getPosition())
            .sub(focus)
            .normalize()
            .mulScalar(this._startZoomDist)
            .add(focus) : this._camera.entity.getPosition();
        this._controller.attach(pose.look(position, focus));
    }

    /**
     * @param {Vec3} focus - The focus point.
     * @param {Vec3} position - The start point.
     */
    reset(focus, position) {
        this._viagem = null;
        this._setMode('focus');
        this._controller.attach(pose.look(position, focus));
    }

    /**
     * Places the camera at a known viewpoint looking at `focus`, whichever
     * control mode is active. Used to get out of a corner of the map.
     *
     * The play area is disarmed so the viewpoint can sit outside the mapped
     * terrain, exactly as the opening view does; it re-engages as soon as the
     * camera flies back in.
     *
     * @param {Vec3} position - Where to put the camera.
     * @param {Vec3} focus - The point to look towards.
     */
    recenter(position, focus) {
        this._viagem = null;
        this._boundsArmed = false;
        this._entryLimit = null;
        this._lastInsideValid = false;
        this._pose.look(position, focus);
        this._controller.attach(this._pose, false);
    }

    /**
     * Leva a câmara, a deslizar, até um sítio e uma maneira de olhar — a
     * mesma viagem de quando se carrega num ponto do bairro (a curva que
     * começa e acaba devagar), mas para onde se quiser e virada para onde
     * se quiser. Usa-a a navegação, para mostrar o percurso até uma casa
     * (ver navegacao-3d.mjs). Como no `recenter`, os limites do terreno
     * desarmam-se, para a câmara poder ficar fora do bairro a olhar para
     * ele; voltam a armar-se quando ela entrar.
     *
     * @param {Vec3} posicao - Para onde vai a câmara.
     * @param {number} inclinacao - Quanto olha para baixo (graus negativos)
     * ou para cima.
     * @param {number} rumo - Para onde olha, em graus (o mesmo ângulo da
     * câmara à volta da vertical).
     * @param {number} [duracao] - Quanto demora, em segundos.
     * @param {boolean} [aVelocidadeCerta] - Sem começar nem acabar devagar:
     * para viagens que se seguem umas às outras sem parar, como as da
     * câmara a seguir quem anda.
     * @param {boolean} [suave] - Ao ritmo da altura: perto do chão devagar,
     * lá em cima mais depressa, e sem a pressa a meio (ver
     * viagem-suave.mjs); demora então mais do que `duracao`, se for
     * preciso. Para viagens grandes, como a volta do percurso de uma casa.
     * @returns {number} Quanto vai demorar, em segundos.
     */
    viajar(posicao, inclinacao, rumo, duracao = 1.6, aVelocidadeCerta = false, suave = false) {
        this._boundsArmed = false;
        this._entryLimit = null;
        this._lastInsideValid = false;
        const angulos = this._pose.angles;
        let inclinacao0 = angulos.x;
        while (inclinacao0 > 180) inclinacao0 -= 360;
        while (inclinacao0 < -180) inclinacao0 += 360;
        // Vira-se pelo lado mais curto.
        let rumo1 = rumo;
        while (rumo1 - angulos.y > 180) rumo1 -= 360;
        while (rumo1 - angulos.y < -180) rumo1 += 360;
        this._setMode('fly');
        const inclinacao1 = math.clamp(inclinacao, -89, 89);
        let tempo = Math.max(0.1, duracao);
        let alturas = null;
        if (suave && !aVelocidadeCerta) {
            const giro = Math.max(Math.abs(inclinacao1 - inclinacao0), Math.abs(rumo1 - angulos.y));
            ({ duracao: tempo, alturas } = prepararViagemSuave(this._pose.position, posicao, giro, ALTURA_DO_CHAO, tempo));
        }
        this._viagem = {
            de: this._pose.position.clone(),
            para: posicao.clone(),
            sitio: null,
            inclinacao0,
            inclinacao1,
            rumo0: angulos.y,
            rumo1,
            t: 0,
            duracao: tempo,
            aVelocidadeCerta,
            suave: suave && !aVelocidadeCerta,
            alturas
        };
        return tempo;
    }

    /**
     * Vira a câmara para o norte, a deslizar, sem sair do sítio nem mudar a
     * inclinação — o que a bússola faz quando se carrega nela.
     *
     * @param {number} [rumo] - O rumo em que o norte fica para cima no
     * ecrã (a bússola sabe qual é: ver compass.mjs).
     */
    virarParaNorte(rumo = 0) {
        const v = this.vista();
        let falta = (rumo - v.rumo) % 360;
        if (falta > 180) falta -= 360;
        if (falta < -180) falta += 360;
        if (Math.abs(falta) < 0.05) {
            return;
        }
        this.viajar(v.posicao, v.inclinacao, rumo, 0.6);
    }

    /**
     * O sítio do bairro que está num ponto do ecrã, lido à placa gráfica,
     * para quem precise de saber o que ali se vê — o local marcado que chega
     * por uma ligação acerta assim a altura a que fica (ver navegacao-3d.mjs).
     *
     * @param {number} x - Na tela, da esquerda.
     * @param {number} y - Na tela, de cima.
     * @returns {Promise<Vec3|null>} O sítio, ou nada.
     */
    async lerPonto(x, y) {
        if (await this._garantirProfundidadeAtual()) {
            return this._desprojetarPonto(x, y, new Vec3());
        }
        if (this._profundidade.promessa) {
            await this._profundidade.promessa.catch(() => {});
        }
        const ler = this._prepararLeitura();
        return ler ? ler(x, y).catch(() => null) : null;
    }

    /**
     * Diz às instruções que um gesto foi feito no bairro (ver "As
     * instruções", no index.html). Aqui os nomes são 'ir', 'olhar',
     * 'aproximar', 'arrastar' (Ctrl e arrastar) e 'andar' (WASD ou setas). O mesmo gesto, repetido seguido, só se diz de tempos a
     * tempos.
     *
     * @param {string} nome - O gesto.
     * @private
     */
    _avisarGesto(nome) {
        const agora = performance.now();
        const antes = this._gestosAvisados[nome];
        if (antes !== undefined && agora - antes < 400) {
            return;
        }
        this._gestosAvisados[nome] = agora;
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('gestoNoBairro', { detail: { gesto: nome } }));
        }
    }

    /**
     * Diz à página, na janela, que se carregou sem largar (ou que pode vir
     * a ser).
     *
     * @param {string} nome - 'premirNoBairro' ou 'aPremirNoBairro'.
     * @param {number} x - Na tela, da esquerda.
     * @param {number} y - Na tela, de cima.
     * @param {Vec3|null} sitio - O sítio do bairro, ou nada.
     * @private
     */
    _avisarPremir(nome, x, y, sitio) {
        if (typeof window === 'undefined') {
            return;
        }
        const tela = this.app.graphicsDevice.canvas.getBoundingClientRect();
        window.dispatchEvent(new CustomEvent(nome, {
            detail: {
                x: x + tela.left,
                y: y + tela.top,
                sitio: sitio ? { x: sitio.x, y: sitio.y, z: sitio.z } : null
            }
        }));
    }

    /**
     * Onde a câmara está e para onde olha, na forma que `viajar` recebe —
     * para se lá poder voltar depois (a navegação volta à vista de antes
     * da pesquisa).
     *
     * @returns {{posicao: Vec3, inclinacao: number, rumo: number}} A vista.
     */
    vista() {
        let inclinacao = this._pose.angles.x;
        while (inclinacao > 180) inclinacao -= 360;
        while (inclinacao < -180) inclinacao += 360;
        return { posicao: this._pose.position.clone(), inclinacao, rumo: this._pose.angles.y };
    }

    /**
     * A altura mais alta a que a câmara pode andar (a da vista de abertura).
     *
     * @returns {number} A altura, ou Infinity se ainda não se sabe.
     */
    alturaMaxima() {
        return this._initialY !== undefined ? this._initialY : Infinity;
    }

    /**
     * Um tecto mais alto do que o de sempre, enquanto for preciso.
     *
     * A navegação mostra, ao escolher uma casa, o caminho todo até ela; num
     * telemóvel ao alto, um caminho comprido só cabe visto de mais alto do
     * que a vista de abertura. Enquanto o caminho está à vista, o tecto fica
     * aqui; quando sai (ver `soltarOTecto`), vai descendo atrás da câmara, e
     * ela nunca é puxada para baixo de repente.
     *
     * @type {number|null}
     * @private
     */
    _tectoAlto = null;

    /**
     * Se o tecto alto já foi largado, e desce agora com a câmara.
     *
     * @type {boolean}
     * @private
     */
    _tectoASoltar = false;

    /**
     * Sobe o tecto da câmara até esta altura (nunca acima da abóbada do
     * céu), até se pedir `soltarOTecto`.
     *
     * @param {number} altura - A altura que a câmara pode atingir.
     */
    subirOTecto(altura) {
        if (!(altura > this.alturaMaxima())) return;
        this._tectoAlto = Math.max(altura, this._tectoASoltar ? 0 : (this._tectoAlto || 0));
        this._tectoASoltar = false;
    }

    /**
     * Larga o tecto alto: a partir daqui ele desce atrás da câmara, até
     * voltar ao de sempre.
     */
    soltarOTecto() {
        if (this._tectoAlto !== null) this._tectoASoltar = true;
    }

    /**
     * A altura mais alta a que a câmara pode estar agora: a de sempre, ou a
     * do tecto alto enquanto ele durar.
     *
     * @returns {number} A altura.
     * @private
     */
    _tectoAgora() {
        const deSempre = this.alturaMaxima();
        if (this._tectoAlto === null) return deSempre;
        if (this._tectoASoltar) {
            this._tectoAlto = Math.min(this._tectoAlto, Math.max(this._pose.position.y, deSempre));
            if (this._tectoAlto <= deSempre + 0.01) {
                this._tectoAlto = null;
                this._tectoASoltar = false;
                return deSempre;
            }
        }
        return Math.max(deSempre, this._tectoAlto);
    }

    /**
     * Se a câmara pode estar ali sem ser empurrada: abaixo do tecto (o
     * de sempre, ou o que se pede) e dentro das paredes da taça do céu.
     *
     * @param {number} x - Onde, no bairro.
     * @param {number} y - A altura.
     * @param {number} z - Onde, no bairro.
     * @param {number} [tecto] - O tecto a contar; o de agora, se não se der.
     * @returns {boolean} Se pode.
     */
    podeEstar(x, y, z, tecto) {
        if (y > (tecto !== undefined ? tecto : this._tectoAgora()) + 0.01) return false;
        if (!this.travagem) return true;
        const cupula = this._medidasDaCupula();
        if (!cupula) return true;
        if (y > cupula.topo - this.margemDaCupula) return false;
        const parede = Math.max(1, this._paredeA(cupula, y) - this.margemDaCupula);
        return Math.hypot(x - cupula.centroX, z - cupula.centroZ) <= parede - 0.5;
    }

    /**
     * A altura mais alta que o tecto alto pode ter: a do alto da taça do
     * céu, com a folga das paredes.
     *
     * @returns {number} A altura.
     */
    tectoPossivel() {
        const cupula = this.travagem ? this._medidasDaCupula() : null;
        return cupula ? cupula.topo - this.margemDaCupula : Infinity;
    }

    /**
     * @param {number} dt - The time delta.
     */
    update(dt) {
        dt = Math.min(dt, 0.1);
        const { keyCode } = KeyboardMouseSource;

        const { key, button, mouse, wheel } = this._desktopInput.read();
        const { touch, pinch, count } = this._orbitMobileInput.read();
        this._flyMobileInput.read();
        const { leftStick, rightStick } = this._gamepadInput.read();

        // apply dead zone to gamepad sticks
        applyDeadZone(leftStick, this.gamepadDeadZone.x, this.gamepadDeadZone.y);
        applyDeadZone(rightStick, this.gamepadDeadZone.x, this.gamepadDeadZone.y);

        // Com o Alt em baixo, as setas deixam de andar: passam a olhar, e
        // é isso que dá a volta à vista a quem não tem rato. O WASD anda
        // na mesma, para se poder andar e olhar ao mesmo tempo.
        const aOlhar = altCarregado() ? 1 : 0;

        // As setas têm conta à parte, e não se lhes trava a soma.
        //
        // O motor não diz que teclas estão em baixo: diz o que mudou desde
        // a imagem anterior — mais um ao carregar, menos um ao largar — e é
        // somando isso que se sabe o que está a ser premido. Uma soma
        // dessas tem de ficar sempre completa: travá-la a meio, só na
        // metade de carregar, deixava o largar por descontar e a câmara
        // ficava com um empurrão fantasma para sempre. Somam-se as duas,
        // portanto, e o Alt só decide para onde é que a das setas vai.
        this._state.axis.add(tmpV1.set(
            key[keyCode.D] - key[keyCode.A],
            0, // Q and E keys disabled: (key[keyCode.E] - key[keyCode.Q]),
            key[keyCode.W] - key[keyCode.S]
        ));
        this._setas.add(tmpV1.set(
            key[keyCode.RIGHT] - key[keyCode.LEFT],
            0,
            key[keyCode.UP] - key[keyCode.DOWN]
        ));
        for (let i = 0; i < this._state.mouse.length; i++) {
            this._state.mouse[i] += button[i];
        }
        this._state.shift += key[keyCode.SHIFT];
        this._state.ctrl += key[keyCode.CTRL];
        this._state.touches += count[0];

        // Quem pega nos comandos fica com a câmara: uma tecla de andar, a
        // roda, um arrasto com o rato ou com o dedo, uma pinça ou um stick
        // do comando param a viagem onde ela vai. E diz-se a quem esteja a
        // levar a câmara (a navegação, quando ela segue a seta de quem anda:
        // ver navegacao-3d.mjs), para a largar.
        const botaoEmBaixo = this._state.mouse.some(b => b > 0);
        this._botaoEmBaixo = botaoEmBaixo || this._state.touches > 0;
        const pegou = this._state.axis.lengthSq() > 0 ||
            this._setas.lengthSq() > 0 ||
            wheel[0] !== 0 ||
            pinch[0] !== 0 ||
            (botaoEmBaixo && (mouse[0] !== 0 || mouse[1] !== 0)) ||
            touch[0] !== 0 || touch[1] !== 0 ||
            leftStick[0] !== 0 || leftStick[1] !== 0 ||
            rightStick[0] !== 0 || rightStick[1] !== 0;
        if (pegou) {
            this._viagem = null;
            this.fire('mexeu');
        }

        // FPS: Always Fly Mode
        this._setMode('fly');

        const orbit = +(this._mode === 'orbit');
        const fly = +(this._mode === 'fly');
        const double = +(this._state.touches > 1);
        const desktopPan = +(this._state.shift || this._state.mouse[1]);
        // Com o Ctrl em baixo, arrastar com o rato não roda a vista: agarra o
        // bairro e puxa-o, e a câmara anda na horizontal com ele.
        const ctrlArrasto = this._state.ctrl > 0 && this._state.mouse[0] > 0;

        // rate-based multipliers (keyboard, gamepad, virtual joystick)
        const moveMult = (this._state.shift ? this.moveFastSpeed : this._state.ctrl ?
            this.moveSlowSpeed : this.moveSpeed) * dt;
        const rotateJoystickMult = this.rotateSpeed * this.rotateJoystickSens * 60 * dt;

        // delta-based multipliers (mouse, touch, wheel)
        const rotateDeltaMult = this.rotateSpeed;

        const { deltas } = frame;

        // O que anda é o WASD mais, se o Alt não estiver em baixo, as setas.
        const keyMove = this._state.axis.clone();
        if (!aOlhar) {
            keyMove.add(this._setas);
        }
        keyMove.normalize();
        // Andar de tecla (WASD ou setas): é o "andar com o teclado" das
        // instruções.
        if (keyMove.x !== 0 || keyMove.z !== 0) this._avisarGesto('andar');
        
        const panMove = screenToWorld(this._camera, mouse[0], mouse[1], this._pose.distance);
        const v = tmpV1.set(0, 0, 0); // Reuse v for rotate below
        v.add(panMove.mulScalar(orbit * desktopPan * +this.enablePan));
        
        if (this._initialY === undefined) {
            this._initialY = this._camera.entity.getPosition().y;
        }

        if (!this._initialFov) {
            this._initialFov = this._camera.fov || 60;
        }

        // Gesture Mutual Exclusion
        let activePinch = pinch[0];
        let activeTouchX = touch[0];
        let activeTouchY = touch[1];

        if (double === 1) {
            const slideMag = Math.sqrt(touch[0] * touch[0] + touch[1] * touch[1]);
            const pinchMag = Math.abs(pinch[0]);
            
            if (!this._twoFingerGesture) {
                this._accumulatedSlide = (this._accumulatedSlide || 0) + slideMag;
                this._accumulatedPinch = (this._accumulatedPinch || 0) + pinchMag;
                
                // Independent higher thresholds to ignore micro-displacements (wiggles)
                // Anchor zoom produces 2x pinch compared to slide.
                if (this._accumulatedPinch > 25 && this._accumulatedPinch > this._accumulatedSlide) {
                    this._twoFingerGesture = 'pinch';
                } else if (this._accumulatedSlide > 20) {
                    this._twoFingerGesture = 'slide';
                }
            }
            
            if (this._twoFingerGesture === 'slide') {
                activePinch = 0;
            } else if (this._twoFingerGesture === 'pinch') {
                activeTouchX = 0;
                activeTouchY = 0;
            } else {
                // Not enough movement yet to decide, suppress both to avoid jitter
                activePinch = 0;
                activeTouchX = 0;
                activeTouchY = 0;
            }
        } else {
            this._twoFingerGesture = null;
            this._accumulatedSlide = 0;
            this._accumulatedPinch = 0;
        }

        // Apply continuous zoom as camera movement instead of FOV
        if (!this._zoomOffset) this._zoomOffset = 0;
        
        if (wheel && wheel[0] !== 0) {
            // Sensibilidade muito mais reduzida: de 15.0 para 3.0
            this._zoomOffset += Math.sign(wheel[0]) * -3.0;
        }
        if (double === 1 && activePinch !== 0) {
            this._zoomOffset += activePinch * -0.1;
        }

        // Suaviza os deltas de toque para um pan (arrasto) suave, com metade da duração anterior.
        // Acontece sempre para que o abrandamento (ease out) continue mesmo depois de largar.
        if (!this._smoothTouchPan) this._smoothTouchPan = new Vec2(0, 0);
        const targetPanX = (double === 1) ? activeTouchX : 0;
        const targetPanY = (double === 1) ? activeTouchY : 0;
        this._smoothTouchPan.x = math.lerp(this._smoothTouchPan.x, targetPanX, 5.0 * dt);
        this._smoothTouchPan.y = math.lerp(this._smoothTouchPan.y, targetPanY, 5.0 * dt);

        // Dois dedos a deslizar andam com a câmara, pelo mesmo sítio que
        // as teclas: para o lado para onde os dedos vão, e para a frente
        // quando sobem.
        if (Math.abs(this._smoothTouchPan.x) > 0.001 || Math.abs(this._smoothTouchPan.y) > 0.001) {
            keyMove.x += this._smoothTouchPan.x * 0.10;
            keyMove.z += this._smoothTouchPan.y * 0.10; // Inverted Z
        }

        // O stick esquerdo entra pelo mesmo sítio que as teclas, e não pelo
        // do motor.
        //
        // Mais abaixo, no bloco do movimento à moda dos jogos, a posição
        // que o motor calculou é deitada fora e refeita à mão a partir
        // deste keyMove. Enquanto o stick só falasse ao motor, o que ele
        // dissesse morria ali: a vista rodava com o stick direito, mas a
        // câmara nunca saía do sítio com o esquerdo.
        //
        // O comprimento é limitado a um porque o stick vem multiplicado
        // pela conta da zona morta e chega a passar dos dois — sem isto,
        // andava-se com o comando ao dobro da velocidade das teclas.
        if (leftStick[0] !== 0 || leftStick[1] !== 0) {
            this._avisarGesto('andar');
            keyMove.x += leftStick[0];
            keyMove.z -= leftStick[1];
            const passo = Math.sqrt(keyMove.x * keyMove.x + keyMove.z * keyMove.z);
            if (passo > 1) {
                keyMove.x /= passo;
                keyMove.z /= passo;
            }
        }

        // Fix FOV to initial
        this._camera.fov = this._initialFov || 60;

        // Dynamic LOD based on FOV (Zooming in increases LOD quality)
        if (this._initialFov && this._camera) {
            const fovRatio = this._initialFov / this._camera.fov; 
            
            if (!this._splatGsplat) {
                const splatEl = document.querySelector('pc-entity[name="gsplat-scene"]');
                if (splatEl && splatEl.entity && splatEl.entity.gsplat) {
                    this._splatGsplat = splatEl.entity.gsplat;
                }
            }
            
            if (this._splatGsplat) {
                const isLow = typeof window !== 'undefined' && window.actualQuality === 'low';
                const isMed = typeof window !== 'undefined' && window.actualQuality === 'med';
                
                // Estes valores mandam mesmo (reescrevem a cada imagem os que
                // ficam definidos no arranque da pagina) e tem de acompanhar
                // os do index.html.
                let baseDist = 150;
                if (isLow) baseDist = 70;
                else if (isMed) baseDist = 110;
                // Quando o index.html ja a decidiu (e no modo Automatico a
                // vai mexendo conforme a fluidez), manda a dele.
                if (typeof window !== 'undefined' && window.distanciaDoDetalhe > 0) {
                    baseDist = window.distanciaDoDetalhe;
                }
                
                this._splatGsplat.lodBaseDistance = baseDist * fovRatio;
            }
        }

        // desktop rotate (Drag to Look)
        v.set(0, 0, 0);
        
        // Target rotation based on mouse input (reduced multiplier to 0.4 for better tracking and slower speed)
        const targetRotate = tmpV2.set(-mouse[0] * 0.4, -mouse[1] * 0.4, 0).mulScalar(ctrlArrasto ? 0 : rotateDeltaMult);
        
        v.add(targetRotate);
        deltas.rotate.append([v.x, v.y, v.z]);


        // Um dedo no ecrã arrasta o bairro, para o lado para onde vai. Cada
        // ponto do ecrã que o dedo anda vale os graus que esse ponto ocupa
        // na abertura da câmara, vezes VELOCIDADE_DO_DEDO; por isso ao
        // aproximar o dedo abranda com ela. O filtro dá o arranque e a
        // travagem suaves, sem mudar o caminho todo.
        // Suavizamos o input (low-pass filter) para garantir
        // uma animação de ease in e ease out agradável.
        if (!this._smoothTouchRotate) this._smoothTouchRotate = new Vec2(0, 0);
        const telaDoDedo = this.app.graphicsDevice.canvas;
        const medidaDaTela = (this._camera.horizontalFov ? telaDoDedo.clientWidth : telaDoDedo.clientHeight) || 1;
        const grausPorPonto = (this._camera.fov || 60) / medidaDaTela;
        const targetRotX = -(1 - double) * touch[0] * VELOCIDADE_DO_DEDO;
        const targetRotY = -(1 - double) * touch[1] * VELOCIDADE_DO_DEDO;
        const ritmo = Math.min(1, SUAVIDADE_DO_DEDO * dt);
        this._smoothTouchRotate.x = math.lerp(this._smoothTouchRotate.x, targetRotX, ritmo);
        this._smoothTouchRotate.y = math.lerp(this._smoothTouchRotate.y, targetRotY, ritmo);

        v.set(0, 0, 0);
        const touchRotate = tmpV2.set(this._smoothTouchRotate.x, this._smoothTouchRotate.y, 0);
        v.add(touchRotate.mulScalar(grausPorPonto));
        deltas.rotate.append([v.x, v.y, v.z]);

        // A vista segue o dedo com o mesmo amortecimento do rato,
        // garantindo um movimento mais uniforme e com uma animação 
        // de ease in e out natural e suave.

        // gamepad move
        v.set(0, 0, 0);
        const stickMove = tmpV2.set(leftStick[0], 0, -leftStick[1]);
        v.add(stickMove.mulScalar(fly * moveMult));
        deltas.move.append([v.x, v.y, v.z]);

        // gamepad rotate
        v.set(0, 0, 0);
        const stickRotate = tmpV2.set(rightStick[0], rightStick[1], 0);
        v.add(stickRotate.mulScalar(fly * rotateJoystickMult));
        deltas.rotate.append([v.x, v.y, v.z]);

        // As setas a olhar, com o Alt em baixo. Entram pelo mesmo sítio que
        // o stick direito do comando, e à mesma velocidade: é a mesma
        // volta, dada por outra mão.
        if (aOlhar) {
            v.set(0, 0, 0);
            const setaOlhar = tmpV2.set(this._setas.x, -this._setas.z, 0);
            v.add(setaOlhar.mulScalar(fly * rotateJoystickMult));
            deltas.rotate.append([v.x, v.y, v.z]);
        }

        // check if XR is active for frame discard
        if (this.app.xr?.active) {
            frame.read();
            return;
        }

        // check focus end
        if (this._mode === 'focus') {
            const focusInterrupt = deltas.move.length() + deltas.rotate.length() > 0;
            const focusComplete = this._focusController.complete();
            if (focusInterrupt || focusComplete) {
                this._setMode('orbit');
            }
        }

        // Save the manual position we maintained from the last frame
        const currentPos = this._pose.position.clone();
        
        // update controller by consuming frame
        this._pose.copy(this._controller.update(frame, dt));
        
        // --- FPS WASD MANUAL XZ MOVEMENT ---
        if (this._mode === 'fly') {
            // Restore our manual position (ignoring the controller's unaware position entirely!)
            this._pose.position.copy(currentPos);
            
            if (!this._smoothMoveVelocity) {
                this._smoothMoveVelocity = new Vec3(0, 0, 0);
            }

            const yaw = this._pose.angles.y * math.DEG_TO_RAD;
            const flatForwardX = -Math.sin(yaw);
            const flatForwardZ = -Math.cos(yaw);
            const flatRightX = Math.cos(yaw);
            const flatRightZ = -Math.sin(yaw);
            
            // Target movement based on input
            let moveX = flatForwardX * keyMove.z + flatRightX * keyMove.x;
            let moveZ = flatForwardZ * keyMove.z + flatRightZ * keyMove.x;
            
            const targetVec = tmpV1.set(moveX, 0, moveZ);
            if (targetVec.length() > 0.0001) {
                targetVec.mulScalar(fly * moveMult);
            } else {
                targetVec.set(0, 0, 0);
            }
            
            // Apply ease in and out (inertia)
            this._smoothMoveVelocity.lerp(this._smoothMoveVelocity, targetVec, 5.0 * dt);

            if (this._smoothMoveVelocity.length() > 0.00001) {
                this._pose.position.add(this._smoothMoveVelocity);
            }

            // Ctrl + arrastar: o bairro segue o rato. Cada ponto de ecrã que
            // o rato anda vale, em metros, o que um ponto de ecrã vale no
            // chão à altura a que a câmara está — assim o que está debaixo
            // do cursor fica debaixo do cursor, seja de perto ou de longe.
            if (ctrlArrasto && (mouse[0] !== 0 || mouse[1] !== 0)) {
                const altura = Math.max(3, this._pose.position.y);
                const tela = this.app.graphicsDevice.canvas;
                const alturaDaTela = (tela && tela.clientHeight) || 1;
                const metrosPorPonto = 2 * altura * Math.tan(this._camera.fov * 0.5 * math.DEG_TO_RAD) / alturaDaTela;
                const lado = -mouse[0] * metrosPorPonto;
                const frente = mouse[1] * metrosPorPonto;
                this._pose.position.x += flatRightX * lado + flatForwardX * frente;
                this._pose.position.z += flatRightZ * lado + flatForwardZ * frente;
                this._avisarGesto('arrastar');
            }
            // NO ATTACH HERE!
        }

        // --- Apontar e ir: a viagem até ao sítio do clique ---
        // A cada imagem a câmara é posta no ponto da viagem que o relógio
        // manda, pela curva que começa e acaba devagar; e o comando de voo
        // fica a saber onde ela está, para, ao chegar, continuar dali sem
        // dar um salto para trás.
        if (this._viagem && this._mode === 'fly') {
            const viagem = this._viagem;
            viagem.t = Math.min(1, viagem.t + dt / viagem.duracao);
            // A suave anda ao ritmo da altura (ver viagem-suave.mjs).
            let k, f;
            if (viagem.suave) {
                ({ k, f } = pontoDaViagemSuave(viagem.t, viagem.alturas));
            } else {
                k = f = viagem.aVelocidadeCerta ? viagem.t : entradaESaida(viagem.t);
            }
            this._pose.position.lerp(viagem.de, viagem.para, f);
            this._pose.angles.set(
                math.lerp(viagem.inclinacao0, viagem.inclinacao1, k),
                math.lerp(viagem.rumo0, viagem.rumo1, k),
                0
            );
            this._controller.attach(this._pose, false);
            if (this._smoothMoveVelocity) {
                this._smoothMoveVelocity.set(0, 0, 0);
            }
            if (viagem.t >= 1) {
                this._viagem = null;
            }
        }

        // --- A volta das instruções (ver `voltaDasInstrucoes`) ---
        if (this.voltaDasInstrucoes) {
            const podeRodar = this._mode === 'fly' && !this._botaoEmBaixo && !this._viagem;
            const graus = this.voltaDasInstrucoes(podeRodar);
            if (podeRodar && Number.isFinite(graus) && graus !== 0) {
                this._pose.angles.y += graus;
                this._controller.attach(this._pose, false);
            }
        }

        // --- O avanço das instruções (ver `avancoDasInstrucoes`) ---
        if (this.avancoDasInstrucoes) {
            const podeMexer = this._mode === 'fly' && !this._botaoEmBaixo && !this._viagem;
            const metros = this.avancoDasInstrucoes(podeMexer);
            if (podeMexer && Number.isFinite(metros) && metros !== 0) {
                const inclinacao = this._pose.angles.x * math.DEG_TO_RAD;
                const rumo = this._pose.angles.y * math.DEG_TO_RAD;
                this._pose.position.x += -Math.sin(rumo) * Math.cos(inclinacao) * metros;
                this._pose.position.y += Math.sin(inclinacao) * metros;
                this._pose.position.z += -Math.cos(rumo) * Math.cos(inclinacao) * metros;
                this._controller.attach(this._pose, false);
            }
        }

        // --- HARD CLAMP PITCH TO PREVENT FLIPPING ---
        let currentPitch = this._pose.angles.x;
        while (currentPitch > 180) currentPitch -= 360;
        while (currentPitch < -180) currentPitch += 360;

        if (currentPitch < -89.5 || currentPitch > 89.5) {
            const targetPitch = Math.max(-89.5, Math.min(89.5, currentPitch));
            this._pose.angles.x = targetPitch;
            
            if (this._mode === 'orbit') {
                const focus = this._pose.getFocus(tmpV2).clone();
                const dist = this._pose.position.distance(focus);
                
                // Recalculate position based on the clamped pitch
                const ex = targetPitch * math.DEG_TO_RAD;
                const ey = this._pose.angles.y * math.DEG_TO_RAD;
                
                const cx = Math.cos(ex);
                const sx = Math.sin(ex);
                const cy = Math.cos(ey);
                const sy = Math.sin(ey);
                
                this._pose.position.set(
                    focus.x + (cx * sy) * dist,
                    focus.y + (-sx) * dist,
                    focus.z + (cx * cy) * dist
                );
                
                // Re-sync controller so it doesn't bounce back
                this._controller.attach(this._pose, false);
            }
        }
        
        // Aplica o movimento do zoom (aproximar/afastar) antes dos limites de chão e teto
        if (this._zoomOffset && Math.abs(this._zoomOffset) > 0.001) {
            let moveThisFrame = math.lerp(0, this._zoomOffset, 12.0 * dt);
            
            const pitch = this._pose.angles.x * math.DEG_TO_RAD;
            const yaw = this._pose.angles.y * math.DEG_TO_RAD;
            // Vetor em direção ao centro do ecrã (forward)
            const trueForwardX = -Math.sin(yaw) * Math.cos(pitch);
            const trueForwardY = Math.sin(pitch);
            const trueForwardZ = -Math.cos(yaw) * Math.cos(pitch);
            
            const nextY = this._pose.position.y + trueForwardY * moveThisFrame;
            const MIN_ALTITUDE = 15.0;
            const MAX_ALTITUDE = this._tectoAgora();
            
            // Impede deslizar pelo chão ou teto quando forçamos o zoom contra eles
            if (nextY < MIN_ALTITUDE || nextY > MAX_ALTITUDE) {
                if (Math.abs(trueForwardY) > 0.0001) {
                    const limite = nextY < MIN_ALTITUDE ? MIN_ALTITUDE : MAX_ALTITUDE;
                    moveThisFrame = (limite - this._pose.position.y) / trueForwardY;
                } else {
                    moveThisFrame = 0;
                }
                this._zoomOffset = 0; // Trava o momento instantaneamente
            } else {
                this._zoomOffset -= moveThisFrame;
            }
            
            this._pose.position.x += trueForwardX * moveThisFrame;
            this._pose.position.y += trueForwardY * moveThisFrame;
            this._pose.position.z += trueForwardZ * moveThisFrame;
            
            // Atualizar o controlador para não ressaltar
            if (this._mode === 'orbit') {
                const focus = this._pose.getFocus(tmpV2).clone();
                this._pose.look(this._pose.position, focus);
                this._controller.attach(this._pose, false);
            }
        }

        // Chão e tecto: os da cúpula do céu, e só com a travagem ligada.
        const baixo = this._alturaMinima();
        const alto = this._alturaMaxima();
        if (this._pose.position.y < baixo) {
            this._pose.position.y = baixo;
            if (this._mode === 'orbit') {
                const focus = this._pose.getFocus(tmpV2).clone();
                this._pose.look(this._pose.position, focus);
                this._controller.attach(this._pose, false);
            }
        }
        if (this._pose.position.y > alto) {
            this._pose.position.y = alto;
            if (this._mode === 'orbit') {
                const focus = this._pose.getFocus(tmpV2).clone();
                this._pose.look(this._pose.position, focus);
                this._controller.attach(this._pose, false);
            }
        }

        let isAtBoundary = false;
        const EDGE_EPS = 0.01;

        const cupula = this.travagem ? this._medidasDaCupula() : null;
        if (cupula) {
            // A parede da taça é o fim do mundo visível: passar dela seria
            // sair da fotografia e ver o céu pelo lado de fora.
            const pos = this._pose.position;
            const dx = pos.x - cupula.centroX;
            const dz = pos.z - cupula.centroZ;
            const distancia = Math.sqrt(dx * dx + dz * dz);
            const parede = Math.max(1, this._paredeA(cupula, pos.y) - this.margemDaCupula);

            if (distancia > parede) {
                isAtBoundary = true;
                const encolher = parede / distancia;
                pos.x = cupula.centroX + dx * encolher;
                pos.z = cupula.centroZ + dz * encolher;
                if (this._mode === 'orbit') {
                    const focus = this._pose.getFocus(tmpV2).clone();
                    this._pose.look(pos, focus);
                    this._controller.attach(this._pose, false);
                }
            } else if (distancia > parede - EDGE_EPS) {
                isAtBoundary = true;
            }
        } else if (this.travagem && this._playArea) {
            const area = this._playArea;
            const pos = this._pose.position;

            // Opening frame: remember how far out the view starts, so the
            // camera can hold that viewpoint yet never retreat beyond it.
            if (this._entryLimit === null) {
                const startDistance = area.distanceTo(pos.x, pos.z);
                this._entryLimit = isFinite(startDistance) ? startDistance : 0;
            }

            // Once the camera reaches the terrain, the tighter limit takes over
            // for good.
            if (!this._boundsArmed && area.contains(pos.x, pos.z)) {
                this._boundsArmed = true;
            }

            if (this._positionAllowed(pos.x, pos.z)) {
                this._lastInsideX = pos.x;
                this._lastInsideZ = pos.z;
                this._lastInsideValid = true;
            } else if (this._lastInsideValid) {
                // Give back only the axis that left the area, so the camera
                // slides along the edge instead of stopping dead.
                if (this._positionAllowed(pos.x, this._lastInsideZ)) {
                    pos.z = this._lastInsideZ;
                } else if (this._positionAllowed(this._lastInsideX, pos.z)) {
                    pos.x = this._lastInsideX;
                } else {
                    pos.x = this._lastInsideX;
                    pos.z = this._lastInsideZ;
                }

                isAtBoundary = true;
                this._lastInsideX = pos.x;
                this._lastInsideZ = pos.z;

                if (this._mode === 'orbit') {
                    const focus = this._pose.getFocus(tmpV2).clone();
                    this._pose.look(this._pose.position, focus);
                    this._controller.attach(this._pose, false);
                }
            }
        } else if (this.travagem && this.maxDistance > 0 &&
                this._pose.position.length() >= this.maxDistance - EDGE_EPS) {
            // Fallback until the map footprint is known
            isAtBoundary = true;
            if (this._pose.position.length() > this.maxDistance) {
                this._pose.position.normalize().mulScalar(this.maxDistance);
                if (this._mode === 'orbit') {
                    const focus = this._pose.getFocus(tmpV2).clone();
                    this._pose.look(this._pose.position, focus);
                    this._controller.attach(this._pose, false);
                }
            }
        }

        if (isAtBoundary !== this._wasAtBoundary) {
            this._wasAtBoundary = isAtBoundary;
            if (isAtBoundary) {
                window.dispatchEvent(new CustomEvent('cameraBoundaryHit'));
            } else {
                window.dispatchEvent(new CustomEvent('cameraBoundaryLeft'));
            }
        }

        // --- GLOBAL ALTITUDE LIMITS ---
        // Impede que a câmara fure o chão (trespassar o gaussian) 
        // e repõe o teto de altitude original da câmara (ou o tecto alto da
        // navegação, enquanto ele durar: ver `subirOTecto`).
        const MIN_ALTITUDE = 15.0;
        if (this._pose.position.y < MIN_ALTITUDE) {
            this._pose.position.y = MIN_ALTITUDE;
        }
        const tecto = this._tectoAgora();
        if (this._pose.position.y > tecto) {
            this._pose.position.y = tecto;
        }

        this._camera.entity.setPosition(this._pose.position);
        this._camera.entity.setEulerAngles(this._pose.angles);

        // A câmara mudou de sítio: as contas do ecrã (worldToScreen) têm de
        // ser já as desta imagem. O motor só as dá por velhas mesmo antes
        // de desenhar, e quem as usasse a seguir a esta atualização — os
        // marcadores das anotações, o cursor das instruções — punha-se
        // onde o bairro estava na imagem anterior, e escorregava sempre
        // que a vista andava.
        const lente = this._camera.camera;
        if (lente) {
            lente._viewMatDirty = true;
            lente._viewProjMatDirty = true;
        }

        this._atualizarPiramide(dt);
    }
}

export { CameraControls };
