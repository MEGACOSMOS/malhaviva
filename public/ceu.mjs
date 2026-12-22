import {
    ADDRESS_CLAMP_TO_EDGE, PIXELFORMAT_RGBA8, Quat, TEXTURETYPE_RGBP, Texture, Vec3, reprojectTexture
} from 'playcanvas';
import { AJUSTES_PADRAO, LARGURA_FINAL, LARGURA_RAPIDA, tratarFotografia } from './ceu-fotografia.mjs?v=6';

/**
 * O céu do bairro: a panorâmica do Olho de Águia à volta do mapa.
 *
 * A fotografia é uma panorâmica esférica tirada por cima do bairro — vê-se
 * o rio, a ponte e a cidade ao fundo. Posta como céu, o mapa deixa de
 * flutuar no preto e passa a estar no sítio onde de facto está.
 *
 * O motor não sabe desenhar directamente uma panorâmica esticada como
 * esta: precisa dela arrumada nas seis faces de um cubo à volta do
 * observador. Essa arrumação é feita uma vez, no arranque, e o tamanho das
 * faces acompanha o nível de qualidade — num telemóvel guardar seis faces
 * grandes gastaria memória que faz falta ao bairro.
 *
 * Há duas maneiras de o pendurar. "Infinito" é o céu de sempre: por muito
 * que se ande, fica sempre à mesma distância, como o horizonte verdadeiro.
 * "Cúpula" assenta a panorâmica numa taça em volta do mapa, o que põe a
 * paisagem à distância certa em vez de a deixar no infinito.
 *
 * A taça do motor é a do motor: uma esfera com o fundo chato. Esse fundo
 * chato era o que fazia o chão da fotografia escorregar — ela é atirada de
 * um ponto só, o sítio de onde o drone a tirou, e ia bater contra um disco
 * liso que não é o chão a sério. Aqui não se lhe mexe na forma: o chão é
 * tirado da própria fotografia, que se apaga a partir de uns graus abaixo
 * do horizonte (ver ceu-fotografia.mjs). Onde ela se apaga fica o fundo do
 * bairro, e quem faz de chão passa a ser o bairro, que é quem o tem a
 * sério. A paisagem ao longe, essa, fica — é a que faz falta e é a que não
 * escorrega.
 */

// A fotografia já vem tratada: a luz, a cor e o contraste foram assados
// nela de uma vez por todas, a partir do original em vírgula flutuante
// (ver scripts/assar-ceu.py). Assim não há contas a fazer a cada visita,
// não há bandas de tanto esticar 256 tons, e o que passava do branco em
// vez de chapar ficou com desenho. O editor aqui em baixo continua a
// servir para experimentar por cima — mas o que ele mostrar já é acerto
// sobre acerto.
const IMAGEM = '/ceu-olho-de-aguia.jpg';

// A mesma fotografia já com o tratamento de fábrica (AJUSTES_PADRAO, e o
// chão apagado) feito de uma vez, no guião scripts/assar-domo.mjs, com a
// própria função do site. Com os ajustes de fábrica é esta que vai para o
// domo, tal como vem: no telemóvel o tratamento ponto a ponto dos oito
// milhões de pontos levava quase um segundo a cada visita, e o ficheiro é
// um quarto do outro (o chão apagado não pesa nada). Só quando alguém mexe
// nos ajustes, no menu de desenvolvedor, se volta à original.
const IMAGEM_ASSADA = '/ceu-domo.jpg';

// Quantas leituras da fotografia faz cada ponto do cubo ao ser feito. O
// motor faz 1024 (uma grelha de 32 × 32 dentro de cada ponto), mas a
// fotografia tem a mesma finura das faces de 1024 e a placa gráfica já tira
// a média do que cai num ponto (os mipmaps): com uma leitura só o domo sai
// igual (54,7 dB de diferença, medido em 2026-12-02) e a placa trabalha mil
// vezes menos — num telemóvel eram segundos de placa presa no arranque.
const LEITURAS_POR_PONTO = 1;

// Tamanho de cada face do cubo, conforme o nível de qualidade. São seis
// faces, por isso o custo em memória é seis vezes o quadrado destes
// números (1024: 24 MB). 1024 é o máximo que a fotografia dá (tem 4096 de
// largura, e cada face é um quarto da volta). O Baixo tem o domo tão nítido
// como o Alto: lá o bairro é malha, que gasta pouco, e o domo é quase tudo o
// que se vê à volta. Só o modo de poupança pede menos (`opcoes.faces`).
const TAMANHO_DAS_FACES = {
    max: 1024,
    high: 1024,
    med: 512,
    low: 1024
};

// Onde ficam guardadas as afinações, para sobreviverem a um recarregar.
// O número no fim muda sempre que os valores de fábrica mudam: assim o que
// ficou guardado de uma afinação antiga não volta a ser aplicado por cima
// de uma fotografia que já a traz embutida.
const CHAVE = 'ceu-olho-de-aguia-v17';

const PADRAO = {
    ligado: true,
    rotacao: 296,
    brilho: 0.8,
    cupula: false,
    // Sem cúpula, quanto se sobe a fotografia à volta do bairro, em graus.
    subida: 7,
    tamanhoDaCupula: 857.6,
    alturaDaCupula: 0.1,
    // A cúpula não tem de ficar centrada na origem do mapa: a panorâmica
    // foi tirada de um ponto concreto do bairro, e é sobre esse ponto que
    // ela assenta melhor. Estas duas medidas deslocam-na no plano.
    deslocamentoX: -0.06,
    deslocamentoZ: 0
};

/**
 * Põe a panorâmica como céu e devolve os comandos para a afinar.
 *
 * @param {object} app - A aplicação 3D.
 * @returns {object} Comandos do céu.
 */
export function ligarCeu(app, opcoes) {
    // A largura a que a fotografia é trabalhada antes de virar cubo. Por
    // omissão é a grande; num aparelho pequeno a página pede menos, que as
    // faces do cubo lá são pequenas e a diferença não se vê.
    const LARGURA_MAIOR = Math.min(LARGURA_FINAL, (opcoes && opcoes.larguraMaxima) || LARGURA_FINAL);
    const definicoes = Object.assign({}, PADRAO, lerGuardado());
    definicoes.ajustes = Object.assign({}, AJUSTES_PADRAO, definicoes.ajustes || {});
    let cubo = null;
    // As fotografias já trazidas (só a original fica guardada, para o editor;
    // a assada larga-se mal o cubo está feito, que são 32 MB de memória).
    const trazidas = new Map();
    let temporizador = null;

    /**
     * Lê as afinações guardadas na visita anterior.
     *
     * @returns {object} O que estiver guardado, ou nada.
     */
    function lerGuardado() {
        try {
            return JSON.parse(localStorage.getItem(CHAVE) || '{}');
        } catch (e) {
            return {};
        }
    }

    /**
     * Guarda as afinações para a próxima visita.
     */
    function guardar() {
        try {
            localStorage.setItem(CHAVE, JSON.stringify(definicoes));
        } catch (e) { /* sem espaço ou sem permissão: não é grave */ }
    }

    /**
     * Diz se os ajustes da fotografia são os de fábrica: os que a fotografia
     * assada já traz.
     *
     * @returns {boolean} Verdadeiro se forem.
     */
    function ajustesDeFabrica() {
        return Object.keys(AJUSTES_PADRAO).every((k) => Math.abs(definicoes.ajustes[k] - AJUSTES_PADRAO[k]) < 1e-6);
    }

    /**
     * Traz uma fotografia do servidor, uma vez só enquanto for precisa.
     *
     * Vem como `ImageBitmap` quando o navegador sabe fazê-lo: descomprime-se
     * fora do fio principal (a página não pára enquanto isso) e passa
     * directamente para a placa gráfica. Senão, como imagem de sempre.
     *
     * @param {string} url - A fotografia.
     * @returns {Promise<ImageBitmap|HTMLImageElement|null>} A fotografia, ou nada.
     */
    function trazerFotografia(url) {
        if (trazidas.has(url)) return trazidas.get(url);
        const comoImagem = () => new Promise((resolve) => {
            const imagem = new Image();
            imagem.onload = () => {
                const pronta = imagem.decode ? imagem.decode().catch(() => {}) : Promise.resolve();
                pronta.then(() => resolve(imagem));
            };
            imagem.onerror = () => resolve(null);
            imagem.src = url;
        });
        const pedido = (typeof createImageBitmap === 'function'
            ? fetch(url)
                .then((r) => {
                    if (!r.ok) throw new Error(url + ' ' + r.status);
                    return r.blob();
                })
                .then((b) => createImageBitmap(b))
                .catch(() => comoImagem())
            : comoImagem()
        ).then((imagem) => {
            if (!imagem) {
                console.warn('Céu: não foi possível trazer a fotografia.');
                trazidas.delete(url);
            }
            return imagem;
        });
        trazidas.set(url, pedido);
        return pedido;
    }

    /**
     * Larga uma fotografia já trazida.
     *
     * @param {string} url - A fotografia.
     */
    function largarFotografia(url) {
        const pedido = trazidas.get(url);
        trazidas.delete(url);
        if (pedido) pedido.then((imagem) => { if (imagem && imagem.close) imagem.close(); });
    }

    /**
     * Copia uma fotografia para uma tela, noutra largura, sem lhe mexer.
     *
     * @param {ImageBitmap|HTMLImageElement} imagem - A fotografia.
     * @param {number} largura - A largura da tela.
     * @returns {HTMLCanvasElement} A tela.
     */
    function emTela(imagem, largura) {
        const tela = document.createElement('canvas');
        tela.width = largura;
        tela.height = Math.round(largura / 2);
        tela.getContext('2d').drawImage(imagem, 0, 0, tela.width, tela.height);
        return tela;
    }

    /**
     * Arruma a fotografia nas seis faces do cubo do céu, já tratada.
     *
     * @param {number} [largura] - Largura de trabalho da fotografia.
     * @returns {Promise<object|null>} O cubo do céu, ou nada se falhar.
     */
    async function construirCubo(largura) {
        const larguraPedida = largura || LARGURA_FINAL;
        const assada = ajustesDeFabrica();
        const url = assada ? IMAGEM_ASSADA : IMAGEM;
        const imagem = await trazerFotografia(url);
        if (!imagem) return null;
        try {
            // A assada vai tal como vem (na largura grande, sem tela nenhuma)
            // ou só copiada para outra largura; a original é tratada aqui.
            let fonte;
            if (!assada) fonte = tratarFotografia(imagem, definicoes.ajustes, larguraPedida);
            else if (imagem.width === larguraPedida && typeof ImageBitmap !== 'undefined' && imagem instanceof ImageBitmap) fonte = imagem;
            else fonte = emTela(imagem, larguraPedida);
            // Sem cúpula, sobe-se a fotografia uns graus: o horizonte dela
            // fica acima do bairro em vez de lhe passar pelo meio.
            if (!definicoes.cupula && definicoes.subida) {
                const tela = document.createElement('canvas');
                tela.width = fonte.width;
                tela.height = fonte.height;
                const c = tela.getContext('2d');
                const passo = Math.round(fonte.height * definicoes.subida / 180);
                c.drawImage(fonte, 0, -passo);
                // A faixa de baixo que fica vazia: estica-se a última linha.
                c.drawImage(fonte, 0, fonte.height - 1, fonte.width, 1, 0, fonte.height - passo, fonte.width, passo);
                if (fonte !== imagem && fonte.getContext) { fonte.width = 0; fonte.height = 0; }
                fonte = tela;
            }
            // A textura tem de ser feita exactamente como o motor a fazia
            // quando carregava a fotografia sozinho. Parece detalhe, mas
            // não é: mexer na projecção ou nos mipmaps muda a maneira como
            // a imagem é enrolada no cubo, e a paisagem acaba noutro sítio
            // do horizonte.
            const plana = new Texture(app.graphicsDevice, {
                name: 'ceu-tratado',
                width: fonte.width,
                height: fonte.height,
                format: PIXELFORMAT_RGBA8,
                mipmaps: true
            });
            plana.setSource(fonte);

            // Sem cúpula a fotografia é vista em toda a sua nitidez (não há
            // projecção no chão a encolhê-la): no computador as faces vão a
            // 2048, para o cubo não perder pormenor da fotografia de 4096.
            // Ter ecrã tátil não faz de um computador um telemóvel: conta o
            // que a página já decidiu no princípio (`window.cameraClassica`)
            // e se o aparelho se manda com o dedo.
            const telemovel = window.cameraClassica === false ||
                (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
            const faces = (opcoes && opcoes.faces) ||
                (!definicoes.cupula && !telemovel ? 2048 : null) ||
                TAMANHO_DAS_FACES[window.actualQuality] || TAMANHO_DAS_FACES.med;
            // O mesmo cubo que o motor faz (`EnvLighting.generateSkyboxCubemap`),
            // com menos leituras por ponto (ver `LEITURAS_POR_PONTO`).
            const novo = new Texture(app.graphicsDevice, {
                name: 'lighting-' + faces,
                cubemap: true,
                width: faces,
                height: faces,
                format: PIXELFORMAT_RGBA8,
                type: TEXTURETYPE_RGBP,
                addressU: ADDRESS_CLAMP_TO_EDGE,
                addressV: ADDRESS_CLAMP_TO_EDGE,
                mipmaps: false
            });
            reprojectTexture(plana, novo, { numSamples: LEITURAS_POR_PONTO });
            plana.destroy();
            // A tela e a fotografia assada já não fazem falta: a memória
            // delas volta ao aparelho já (sem isto, no iPhone, uma tela
            // grande fica a contar até o navegador se lembrar dela).
            if (fonte !== imagem && fonte.getContext) { fonte.width = 0; fonte.height = 0; }
            if (assada) largarFotografia(url);
            if (cubo) cubo.destroy();
            cubo = novo;
            return cubo;
        } catch (e) {
            console.warn('Céu: não foi possível preparar a fotografia.', e);
            return null;
        }
    }

    /**
     * Refaz o céu depois de se mexer nos ajustes da fotografia.
     *
     * Enquanto a mão anda no cursor trabalha-se em pequeno, que é
     * instantâneo; mal ela pára, refaz-se em tamanho grande.
     */
    function refazerFotografia() {
        construirCubo(LARGURA_RAPIDA).then(aplicar);
        clearTimeout(temporizador);
        temporizador = setTimeout(() => {
            construirCubo(LARGURA_MAIOR).then(aplicar);
        }, 450);
    }

    /**
     * Escreve as afinações actuais na cena.
     */
    function aplicar() {
        const cena = app.scene;
        if (!cena) return;

        if (!definicoes.ligado) {
            cena.skybox = null;
            return;
        }
        if (!cubo) return;

        cena.skybox = cubo;
        cena.skyboxIntensity = definicoes.brilho;
        cena.skyboxRotation = new Quat().setFromEulerAngles(0, definicoes.rotacao, 0);

        if (cena.sky) {
            cena.sky.type = definicoes.cupula ? 'dome' : 'infinite';
            if (definicoes.cupula) {
                const t = definicoes.tamanhoDaCupula;
                const x = definicoes.deslocamentoX;
                const z = definicoes.deslocamentoZ;
                cena.sky.node.setLocalScale(t, t, t);
                cena.sky.node.setLocalPosition(x, definicoes.alturaDaCupula, z);
                // O centro tem de acompanhar a cúpula, senão a projecção
                // fica a olhar para um sítio onde ela já não está.
                cena.sky.center = new Vec3(x, definicoes.alturaDaCupula, z);
            }
        }
        guardar();
    }

    /**
     * Muda uma afinação e mostra logo o resultado.
     *
     * @param {string} campo - Nome da afinação.
     * @param {number|boolean} valor - Novo valor.
     */
    function afinar(campo, valor) {
        definicoes[campo] = valor;
        if (campo === 'cupula' && cubo) {
            // Com ou sem cúpula a fotografia sobe ou não: refaz-se o cubo.
            construirCubo(LARGURA_MAIOR).then(aplicar);
            return;
        }
        if (campo === 'ligado' && valor && !cubo) {
            construirCubo(LARGURA_MAIOR).then(aplicar);
            return;
        }
        aplicar();
    }

    /**
     * Muda um ajuste da própria fotografia — luz, cor ou desfoque — e
     * mostra logo o resultado.
     *
     * @param {string} campo - Nome do ajuste.
     * @param {number} valor - Novo valor.
     */
    function afinarFotografia(campo, valor) {
        definicoes.ajustes[campo] = valor;
        guardar();
        refazerFotografia();
    }

    if (definicoes.ligado) {
        construirCubo(LARGURA_MAIOR).then(aplicar);
    }

    return {
        definicoes,
        afinar,
        afinarFotografia,
        aplicar,

        /**
         * Onde ficam as paredes da cúpula, em metros do mundo.
         *
         * O motor desenha a cúpula a partir de uma esfera de meio metro:
         * corta-lhe a metade de baixo num chão chato, sobe tudo um décimo e
         * só depois multiplica pelo tamanho que aqui se escolhe. Daí saírem
         * estes três números: o chão fica a zero, a barriga mais larga a
         * cinco centésimos do tamanho, e o alto da abóbada a cinquenta e
         * cinco centésimos.
         *
         * Serve à câmara para saber até onde pode andar: as paredes da taça
         * são o fim do mundo visível, e passar delas seria sair da fotografia.
         *
         * Mesmo sem cúpula a câmara anda pela área dela, como se lá
         * estivesse: é esse o limite, e não as bordas do bairro.
         *
         * @returns {object} As medidas.
         */
        limites() {
            const tamanho = definicoes.tamanhoDaCupula;
            const base = definicoes.alturaDaCupula;
            return {
                centroX: definicoes.deslocamentoX,
                centroZ: definicoes.deslocamentoZ,
                raio: tamanho * 0.5,
                chao: base,
                barriga: base + tamanho * 0.05,
                topo: base + tamanho * 0.55
            };
        },
        /** Volta a pôr tudo como veio de fábrica. */
        reiniciar() {
            Object.assign(definicoes, PADRAO);
            definicoes.ajustes = Object.assign({}, AJUSTES_PADRAO);
            guardar();
            refazerFotografia();
        },
        /** Volta a pôr só a fotografia como veio da máquina. */
        reiniciarFotografia() {
            definicoes.ajustes = Object.assign({}, AJUSTES_PADRAO);
            guardar();
            refazerFotografia();
        }
    };
}
