import {
    Color, Entity, Layer, Mesh, MeshInstance, StandardMaterial,
    PRIMITIVE_TRIANGLES, DITHER_BAYER8, BLEND_NORMAL, FUNC_LESSEQUAL,
    SHADERLANGUAGE_GLSL, SHADERLANGUAGE_WGSL
} from 'playcanvas';
import { ROTACAO } from './endireitar.mjs?v=1';

/**
 * Os prédios à volta do bairro, em blocos simples.
 *
 * O bairro em manchas acaba onde o voo do drone acabou, e para lá dele o
 * mapa ficava às escuras até à fotografia do céu — o bairro parecia uma
 * ilha. À volta dele há uma cidade: os prédios de Almada, o hospital, as
 * escolas. Ficam aqui como uma maquete: volumes lisos, cor de betão
 * claro, sem pormenor, para se perceber onde o bairro está sem competirem
 * com ele.
 *
 * Os volumes foram medidos, não adivinhados (ver scripts/edificios):
 *  - a altura de cada telhado e do chão à volta vêm do voo LiDAR de 2024
 *    da Direção-Geral do Território, que mede a superfície do país com
 *    laser a cada meio metro;
 *  - as plantas vêm do OpenStreetMap, e as que lá faltam do próprio
 *    LiDAR.
 * Um prédio com partes de alturas diferentes fica em degraus.
 *
 * O ficheiro traz os vértices já na posição do mapa e a cor já sombreada
 * (paredes viradas ao sol mais claras, pé das paredes mais escuro, e um
 * esbatimento para o fundo à medida que se afastam). Aqui é só pô-los no
 * motor, sem luzes, sem contas a cada imagem.
 *
 * São um véu pontilhado, não blocos maciços: mesmo longe da câmara já
 * combinam os pontinhos (PRESENCA_BASE) com o véu (OPACIDADE), deixando
 * passar o céu e o bairro por trás. Cada imagem desenha-os duas vezes:
 * primeiro só a forma, invisível, para cada prédio tapar o que fica atrás
 * dele nos píxeis mantidos; depois a cor, por cima, com exactamente os
 * mesmos pontinhos e o véu. Assim, onde há dois prédios um atrás do outro,
 * vê-se só o da frente, e não um véu mais carregado.
 *
 * São desenhados por cima da cúpula do céu, numa camada que vem logo a
 * seguir a ela. A cúpula tem 430 metros de raio e é desenhada à distância
 * a que está: prédios mais longe do que isso ficariam tapados por ela, e
 * com o fundo dela, que é chato, também os que assentam abaixo dele. O
 * bairro em manchas é desenhado depois, por cima, e respeita-os: o que
 * fica atrás de um prédio não se vê.
 *
 * Só são trazidos depois de o bairro estar à vista, para não roubarem um
 * byte ao arranque — e só se estiverem ligados: quem os desligou nas
 * definições não os descarrega, a não ser que os volte a ligar.
 */

const PASTA = '/edificios/';
const VERSAO = 2;

// O chão à volta do bairro, em malha poligonal (scripts/chao/fazer_chao.py):
// o terreno do mesmo voo LiDAR, com o mesmo véu dos prédios. Não há chão
// dentro do bairro em manchas; na orla, onde elas se esbatem, entra por
// baixo delas.
const VERSAO_DO_CHAO = 1;

// Até onde, em metros, um prédio perto da câmara se vai desfazendo mais até
// sumir por completo: a esta distância fica na presença de base, a menos de
// dois terços dela já sumiu.
const DISTANCIA_A_QUE_SOMEM = 170;

// Véu base sobre o céu (1 seria opaco). Combinado com PRESENCA_BASE, dá aos
// prédios à distância o mesmo aspecto (pontinhos + véu mais leve) que tinham
// ao começar a aproximar a câmara.
const OPACIDADE = 0.6;

// Presença por omissão (0–1): mesmo longe da câmara, os prédios já têm os
// pontinhos (Bayer 8×8) e o véu atenuado de quando a câmara se começa a
// aproximar (~141 m no recorte anterior). 0.52 cai na grelha uniforme 2×2
// (75 % dos píxeis mantidos, sem faixas) e ~31 % de véu nos píxeis visíveis.
const PRESENCA_BASE = 0.52;

/**
 * Liga os prédios ao mapa.
 *
 * @param {object} app - A aplicação 3D.
 * @param {object} [opcoes]
 * @param {boolean} [opcoes.ligado=true] - Se aparecem logo (a caixa
 *   "Edifícios" das definições).
 * @returns {object} Comandos: `ligado(sim)` para os mostrar ou esconder.
 */
export function ligarEdificios(app, { ligado: ligadoAoInicio = true } = {}) {
    let entidade = null;
    let mostrar = !!ligadoAoInicio;
    let aCaminho = null;

    function quandoOBairroEstiverAVista() {
        const ecra = document.getElementById('loading-overlay');
        if (!ecra || ecra.classList.contains('hidden')) return Promise.resolve();
        return new Promise((resolve) => {
            const vigia = new MutationObserver(() => {
                if (ecra.classList.contains('hidden')) {
                    vigia.disconnect();
                    resolve();
                }
            });
            vigia.observe(ecra, { attributes: true, attributeFilter: ['class'] });
        });
    }

    function criarCamada() {
        const camadas = app.scene.layers;
        let camada = camadas.getLayerByName('Edificios');
        if (camada) return camada;
        camada = new Layer({ name: 'Edificios' });
        const ceu = camadas.getLayerByName('Skybox');
        const depoisDoCeu = ceu ? camadas.getOpaqueIndex(ceu) + 1 : camadas.layerList.length;
        camadas.insertOpaque(camada, depoisDoCeu);
        // A metade transparente da camada (a do véu) logo a seguir à forma,
        // ainda antes do bairro.
        camadas.insertTransparent(camada, camadas.getOpaqueIndex(camada) + 1);
        // Todas as câmaras que desenham o mundo passam a desenhar também
        // esta camada (a do mapa e a dos óculos de VR, que é a mesma).
        const mundo = camadas.getLayerByName('World');
        app.root.findComponents('camera').forEach((camara) => {
            if (mundo && camara.layers.indexOf(mundo.id) === -1) return;
            if (camara.layers.indexOf(camada.id) === -1) {
                camara.layers = camara.layers.concat([camada.id]);
            }
        });
        return camada;
    }

    /**
     * Traz uma malha no formato dos prédios (.json + .bin: posições em 16
     * bits por eixo, cor por vértice, índices).
     *
     * @param {string} nome - "edificios" ou "chao".
     * @param {number} versao - Para o cache do navegador.
     * @returns {Promise<Mesh>} A malha.
     */
    async function trazerMalha(nome, versao) {
        const [meta, dados] = await Promise.all([
            fetch(PASTA + nome + '.json?v=' + versao).then((r) => {
                if (!r.ok) throw new Error(nome + '.json ' + r.status);
                return r.json();
            }),
            fetch(PASTA + nome + '.bin?v=' + versao).then((r) => {
                if (!r.ok) throw new Error(nome + '.bin ' + r.status);
                return r.arrayBuffer();
            })
        ]);

        const nv = meta.vertices;
        const ni = meta.triangulos * 3;
        // Posições guardadas em 16 bits por eixo (2–3 cm de passo nos
        // 1,5 km que cobrem), e desfeitas aqui.
        const q = new Uint16Array(dados, 0, nv * 3);
        const posicoes = new Float32Array(nv * 3);
        const [mx, my, mz] = meta.minimo;
        const [ex, ey, ez] = meta.escala;
        for (let i = 0; i < nv; i++) {
            posicoes[i * 3] = mx + q[i * 3] * ex;
            posicoes[i * 3 + 1] = my + q[i * 3 + 1] * ey;
            posicoes[i * 3 + 2] = mz + q[i * 3 + 2] * ez;
        }
        const cores = new Uint8Array(dados, nv * 6, nv * 4);
        const inicio = nv * 10;
        const indices = meta.indices32 ?
            new Uint32Array(dados.slice(inicio, inicio + ni * 4)) :
            new Uint16Array(dados.slice(inicio, inicio + ni * 2));

        const malha = new Mesh(app.graphicsDevice);
        malha.setPositions(posicoes);
        malha.setColors32(cores);
        malha.setIndices(indices);
        malha.update(PRIMITIVE_TRIANGLES);
        return malha;
    }

    async function carregar() {
        // O chão vem a seguir aos prédios e não os arrasta se falhar.
        const [malha, chao] = await Promise.all([
            trazerMalha('edificios', VERSAO),
            trazerMalha('chao', VERSAO_DO_CHAO).catch((e) => {
                console.warn('Chão à volta do bairro: não foi possível trazê-lo.', e);
                return null;
            })
        ]);

        // Sem luz: a sombra já vem na cor de cada vértice.
        function fazerMaterial(nome) {
            const material = new StandardMaterial();
            material.name = nome;
            material.useLighting = false;
            material.useSkybox = false;
            material.useFog = false;
            material.useTonemap = false;
            material.diffuse = new Color(0, 0, 0);
            material.emissive = new Color(1, 1, 1);
            material.emissiveVertexColor = true;
            material.vertexColorGamma = true;
            // Perto da câmara, os prédios desfazem-se em pontinhos até
            // sumirem: a câmara de abertura fica mesmo por cima dos prédios a
            // sul do bairro, e quem anda pela orla passa rente a outros. A
            // maquete nunca se pode pôr à frente do bairro. Aqui têm de ser
            // pontinhos: um véu mais leve continuava a tapar o bairro, porque
            // a forma tapa o que está atrás; os pontinhos abrem buracos nela.
            // As duas passagens abrem exactamente os mesmos buracos.
            material.opacityDither = DITHER_BAYER8;
            material.getShaderChunks(SHADERLANGUAGE_GLSL).set('opacityPS', `
uniform float material_opacity;
uniform float material_alphaDitherScale;
uniform vec4 uEdificiosPerto;
void getOpacity() {
    float d = distance(vPositionW, uEdificiosPerto.xyz);
    // w = 0: sem desfazer perto da câmara (o chão)
    dAlpha = material_opacity * (uEdificiosPerto.w > 0.0 ? smoothstep(uEdificiosPerto.w * 0.65, uEdificiosPerto.w, d) : 1.0);
}`);
            material.getShaderChunks(SHADERLANGUAGE_WGSL).set('opacityPS', `
uniform material_opacity: f32;
uniform material_alphaDitherScale: f32;
uniform uEdificiosPerto: vec4f;
fn getOpacity() {
    let d = distance(vPositionW, uniform.uEdificiosPerto.xyz);
    // w = 0: sem desfazer perto da câmara (o chão)
    dAlpha = uniform.material_opacity * select(1.0, smoothstep(uniform.uEdificiosPerto.w * 0.65, uniform.uEdificiosPerto.w, d), uniform.uEdificiosPerto.w > 0.0);
}`);
            material.shaderChunksVersion = '2.8';
            return material;
        }

        /**
         * As duas passagens de uma maquete (forma e véu).
         *
         * @param {string} prefixo - Nome dos materiais.
         * @returns {{forma: StandardMaterial, veu: StandardMaterial}}
         */
        function fazerPassagens(prefixo) {
            // 1.ª passagem: só a forma, sem cor, para tapar o que está atrás
            // nos píxeis que ficam (já com os pontinhos de PRESENCA_BASE mesmo
            // longe, e a desfazer-se até 0 perto da câmara).
            const forma = fazerMaterial(prefixo + '-forma');
            forma.opacity = PRESENCA_BASE;
            forma.redWrite = forma.greenWrite = forma.blueWrite = forma.alphaWrite = false;
            forma.update();

            // 2.ª passagem: a cor, em véu, só na face da frente de cada prédio
            // (a que a forma deixou marcada). Os pontinhos seguem a mesma
            // escala da forma (alphaDither = PRESENCA_BASE) enquanto o véu
            // acompanha OPACIDADE * PRESENCA_BASE — exactamente o tipo e a
            // quantidade de opacidade de quando a câmara se começa a aproximar.
            const veu = fazerMaterial(prefixo + '-veu');
            veu.opacity = OPACIDADE * PRESENCA_BASE;
            veu.alphaDither = PRESENCA_BASE;
            veu.blendType = BLEND_NORMAL;
            veu.depthWrite = false;
            veu.depthFunc = FUNC_LESSEQUAL;
            veu.update();
            return { forma, veu };
        }

        const { forma, veu } = fazerPassagens('edificios');
        // O chão tem o mesmo véu e os mesmos pontinhos, mas não se desfaz
        // perto da câmara (pedido de 11/12/2026): fica sempre igual. Não há
        // chão dentro do bairro, por isso não o tapa.
        const doChao = fazerPassagens('chao');
        const semDesfazer = new Float32Array([0, 0, 0, 0]);
        doChao.forma.setParameter('uEdificiosPerto', semDesfazer);
        doChao.veu.setParameter('uEdificiosPerto', semDesfazer);

        const camara = app.root.findByName('camera');
        const perto = new Float32Array([0, 0, 0, DISTANCIA_A_QUE_SOMEM]);
        app.on('prerender', () => {
            if (!camara || !entidade || !entidade.enabled) return;
            const p = camara.getPosition();
            perto[0] = p.x; perto[1] = p.y; perto[2] = p.z;
            forma.setParameter('uEdificiosPerto', perto);
            veu.setParameter('uEdificiosPerto', perto);
        });

        const camada = criarCamada();
        entidade = new Entity('edificios');
        entidade.addComponent('render', {
            // O chão tem as mesmas duas passagens (sem o desfazer perto da
            // câmara). Onde um prédio está à frente do chão vê-se só o
            // prédio, e vice-versa.
            meshInstances: [new MeshInstance(malha, forma), new MeshInstance(malha, veu)]
                .concat(chao ? [new MeshInstance(chao, doChao.forma), new MeshInstance(chao, doChao.veu)] : []),
            layers: [camada.id],
            castShadows: false,
            receiveShadows: false
        });
        // Os vértices vêm medidos no modelo do drone torto (era assim que
        // assentavam nele); roda-se com ele, para ficarem direitos também
        // (ver endireitar.mjs).
        entidade.setLocalRotation(...ROTACAO);
        entidade.enabled = mostrar;
        app.root.addChild(entidade);
    }

    /** Traz os prédios, uma vez só; se falhar, tenta-se de novo ao religar. */
    function trazer() {
        if (aCaminho) return;
        aCaminho = quandoOBairroEstiverAVista()
            .then(carregar)
            .catch((e) => {
                aCaminho = null;
                console.warn('Prédios à volta do bairro: não foi possível pô-los no mapa.', e);
            });
    }

    if (mostrar) trazer();

    return {
        ligado(sim) {
            mostrar = !!sim;
            if (entidade) entidade.enabled = mostrar;
            else if (mostrar) trazer();
        },
        get entidade() {
            return entidade;
        }
    };
}
