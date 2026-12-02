/**
 * A navegação no bairro em 3D: o percurso até uma casa por cima do bairro
 * de Gaussian splats — a linha pelas ruas, o número da casa por cima do
 * telhado, a entrada marcada (ou, com a localização ligada, uma seta onde
 * está quem vê, que vai pelo caminho à medida que se anda) — e a câmara a
 * ir até um sítio de onde se vê tudo.
 *
 * As contas do percurso são as de navegacao.mjs; aqui só se desenha. As
 * ruas e as casas vêm em graus (latitude e longitude); a cena do site tem
 * os seus eixos — x para leste, z para sul, y para cima, em metros. A
 * passagem é a do registo do ortofotomapa, e o chão do bairro na cena (a
 * altura de cada ponto) vem em navegacao/chao.bin; os dois são feitos por
 * scripts/navegacao/reconhecer.py.
 *
 * A linha é uma fita deitada no chão do bairro, como a dos mapas de
 * navegação em 3D: com a sua largura em metros, vista em perspetiva — mais
 * larga perto da câmara, mais fina ao longe, e achatada onde atravessa a
 * vista. A cada imagem, as duas beiras da fita são postas no sítio do ecrã
 * onde caem, como os marcadores, e o desenho fica por cima do bairro (uma
 * casa à frente não a tapa). Só não segue a perspetiva até ao fim nos
 * extremos: ao longe nunca fica mais fina do que se consegue ver, e ao pé
 * da câmara nunca fica tão larga que tape a rua. Os pontinhos até à casa
 * são pequenos discos pousados no chão, da mesma maneira.
 *
 * As casas do lote F ficam fora da zona do drone: para elas, pousa-se no
 * chão, plana, uma fotografia de satélite do lote, que sai com o percurso.
 *
 * Também o local marcado (carregar sem largar num sítio do bairro) é
 * daqui: o alfinete no sítio, o percurso até ele, e a câmara a ir vê-lo
 * quando chega por uma ligação (ver "O local marcado", mais abaixo).
 */
import {
    Vec3, Color, Entity, Mesh, MeshInstance, StandardMaterial, Texture,
    BLEND_NORMAL, CULLFACE_NONE, ADDRESS_CLAMP_TO_EDGE, FILTER_LINEAR, FILTER_LINEAR_MIPMAP_LINEAR
} from 'playcanvas';
import { alisar, arredondar, preencher, METROS_POR_MINUTO } from './navegacao.mjs?v=10';
import { endireitar } from './endireitar.mjs?v=1';

// Quanto se alisa a linha, em metros (as contas são as do traçado de
// origem).
const ALISAR_M = 4;
// A linha passa um nada acima do chão.
const ACIMA_DO_CHAO = 0.35;
// A fita do percurso, deitada no chão: a largura do branco, em metros; o
// mínimo e o máximo que ela tem no ecrã, em pontos (ao longe e ao pé da
// câmara); e o contorno escuro à volta, em pontos, igual perto e longe.
// Mais fina do que no princípio (2 metros, entre 5 e 26 pontos, contorno
// de 2): a fita larga tapava a rua por onde passa.
const LARGURA_M = 1.2;
const LARGURA_MINIMA = 3.5;
const LARGURA_MAXIMA = 16;
const CONTORNO = 1.5;
// Os pontinhos até à casa (e até ao caminho, de onde se está): discos no
// chão, com o raio em metros, o mínimo e o máximo no ecrã, o espaço entre
// eles no chão (e o mínimo no ecrã, para ao longe não se colarem) e o seu
// contorno.
const PONTO_M = 0.4;
const PONTO_MINIMO = 2.2;
const PONTO_MAXIMO = 7;
const ENTRE_PONTOS_M = 2;
const ENTRE_PONTOS = 9;
const CONTORNO_DO_PONTO = 1.6;
// Pontos do caminho mais perto do que isto do anterior, no ecrã, não se
// notam: saltam-se.
const JUNTO = 2;
const BRANCO = '#ffffff';
// O caminho já andado, com a localização ligada.
const ANDADO = '#8e8e96';
const ESCURO = '#05050a';
const OPACIDADE_DO_ESCURO = 0.85;
// O que fica a menos disto à frente da câmara, em metros, não se desenha:
// está atrás dela, ou mesmo em cima.
const PERTO_DE_MAIS = 0.5;
// O número da casa fica esta altura acima do telhado; sem telhado medido,
// esta acima do chão.
const ACIMA_DO_TELHADO = 1.5;
const ACIMA_DO_CHAO_SEM_TELHADO = 6;
// A câmara: quanto demora a ir; entre que inclinações (graus a olhar para
// baixo) e que desvios do rumo da entrada para a casa escolhe a que mostra
// o percurso todo de mais perto; e a que altura mínima fica acima do chão
// por baixo dela.
const DURACAO_DA_VIAGEM = 1.8;
const INCLINACOES = [35, 42, 50, 58, 66, 74];
const DESVIOS = [0, -20, 20, -40, 40];
const ALTURA_MINIMA = 18;
// Quando o percurso não cabe assim (num telemóvel ao alto, um percurso
// comprido): todos os rumos, de 15 em 15 graus, e mais inclinações; e, se
// nem assim, tectos mais altos do que o da vista de abertura — a câmara
// sobe só para esta vista (ver `subirOTecto` em camera-controls.mjs).
const RUMOS_TODOS = 24;
const INCLINACOES_TODAS = [20, 25, 30, 35, 42, 50, 58, 66, 74, 80, 85];
const TECTOS_ACIMA = [30, 70, 120, 190, 280, 380];
// Quando o percurso não cabe todo, de cima, a esta inclinação.
const INCLINACAO_DE_RECURSO = 60;
// A linha de vista da câmara até ao percurso passa pelo menos esta altura
// acima do chão — que um morro não fique à frente.
const ACIMA_DO_MORRO = 1.5;
// De perto (um passo das indicações, a casa, a entrada): a esta distância
// e com esta inclinação.
const DE_PERTO = 38;
const INCLINACAO_DE_PERTO = 42;
// Onde está quem vê, com a localização ligada: a mais do que
// LONGE_DO_BAIRRO_M do caminho mais perto, está fora do bairro, e o
// percurso começa na entrada; mais perto, começa onde a pessoa está, a
// pontinhos até ao caminho se ele ficar a mais de FORA_DA_REDE_M.
const LONGE_DO_BAIRRO_M = 400;
const FORA_DA_REDE_M = 12;
// A seguir o percurso: a menos de ENCOSTAR_M do caminho, a seta passa a ir
// em cima dele; a mais de DESVIO_M, a pessoa saiu dele, e o percurso
// refaz-se a partir de onde ela está. Onde ela vai procura-se primeiro à
// frente de onde já ia (até ATRAS_M para trás).
const ENCOSTAR_M = 8;
const DESVIO_M = 30;
const ATRAS_M = 15;
// A seta de quem anda, em 3D, deitada no caminho: o feitio (o do antigo
// ícone da navegação: x para a direita, y para a frente, em tamanhos), a
// espessura, e o comprido que tem no ecrã, em pontos, perto ou longe.
const SETA = [[0, 1], [0.62, -0.78], [0, -0.42], [-0.62, -0.78]];
const COMPRIDO_DA_SETA = 1.78;
const ESPESSURA_DA_SETA = 0.38;
const SETA_NO_ECRA = 66;
// Quanto demora a seta a ir de um sítio dado pela localização ao seguinte
// (e a câmara, a segui-la), em segundos.
const DESLIZAR_S = 1;
// A câmara a seguir a seta, como nos mapas de navegação: atrás dela, virada
// para onde o caminho segue, com esta inclinação e esta altura acima dela
// (metros), e a seta a esta fração da parte livre do ecrã, a contar de
// baixo.
const INCLINACAO_A_SEGUIR = 48;
const ALTURA_A_SEGUIR = 30;
const SETA_NA_VISTA = 0.28;

// O local marcado (carregar sem largar num sítio do bairro): o alfinete
// fica no sítio onde se carregou (um telhado, a rua), e o fim do percurso
// até lá. Aberto de uma ligação, a câmara vai vê-lo desta inclinação e
// desta altura acima dele, com ele ao meio da parte livre do ecrã; e a
// altura do alfinete acerta-se ao que lá se vê (ver `acertarAAltura`), entre
// o chão e ALTURA_DO_ALFINETE_MAXIMA acima dele.
const INCLINACAO_DO_LOCAL = 55;
const ALTURA_DO_LOCAL = 55;
const ALTURA_DO_ALFINETE_MAXIMA = 25;
// O alfinete desenhado: um quadrado branco com um bico a apontar para o
// sítio, e um quadrado escuro dentro — o sinal do destino no painel.
const ALFINETE = '<svg viewBox="0 0 28 40" aria-hidden="true">' +
    '<path d="M2.5 2.5 H25.5 V25.5 H17.5 L14 37 L10.5 25.5 H2.5 Z" fill="#ffffff" stroke="#05050a" stroke-width="2.5" stroke-linejoin="miter"/>' +
    '<rect x="9" y="9" width="10" height="10" fill="#05050a"/></svg>';

// O lote F, que o drone não fotografou: a fotografia de satélite pousada
// no chão, plana (ver scripts/navegacao/lote-f.py), um nada acima dele; e
// quanto demora a aparecer e a sair, em segundos.
const LOTE_F = '/navegacao/lote-f.json';
const LOTE_F_ACIMA_DO_CHAO = 0.2;
const LOTE_F_ESBATER_S = 0.8;

const RAIO_DA_TERRA = 6378137;

/**
 * Prepara a navegação no bairro em 3D: lê o chão do bairro (só quando for
 * preciso pela primeira vez — não pesa no arranque).
 *
 * @param {object} app - A aplicação 3D (PlayCanvas).
 * @param {object} opcoes - O que a página dá: `rede` (a Rede, já lida),
 *     `camara` (a entidade da câmara), `diz` (os textos das línguas),
 *     `folgas` (o que tapa o ecrã: {esquerda, cima, direita, baixo}, em
 *     pontos), `quandoSeguir` (chamada quando a câmara passa a seguir a
 *     seta de quem anda, ou a larga) e `quandoCarregarNoLocal` (chamada
 *     quando se carrega no alfinete do local marcado, sem percurso).
 * @returns {Promise<object>} O que se lhe pode pedir: mostrar o percurso
 *     até uma casa (`mostrar`), tirá-lo (`limpar`), tirá-lo e levar a
 *     câmara à vista de antes dele (`voltar`), voltar a enquadrá-lo
 *     (`enquadrar`), ir ver um passo de perto (`verPasso`), pôr e tirar a
 *     seta de quem vê (`mostrarVoce`, `tirarVoce`), pôr a câmara a segui-la
 *     (`seguir`) e renomear os marcadores numa língua nova
 *     (`mudarLingua`).
 */
export async function prepararNavegacao3D(app, opcoes) {
    const { rede, camara } = opcoes;
    const { registo, chao } = rede.cena;
    const [resposta, infoDoLoteF] = await Promise.all([
        fetch(chao.ficheiro),
        // Onde fica a fotografia do lote F (ver mais abaixo): é pouco, e lê-se
        // já, para o chão de lá ser conhecido logo que se escolhe uma casa F.
        fetch(LOTE_F).then((r) => (r.ok ? r.json() : null)).catch(() => null)
    ]);
    if (!resposta.ok) throw new Error(chao.ficheiro + ': ' + resposta.status);
    const alturas = new Int16Array(await resposta.arrayBuffer());
    const diz = (chave, alternativa) => opcoes.diz(chave, alternativa);

    // ---- Dos graus para a cena ----
    const { s, R, t } = registo;
    const naCena = ([lat, lon]) => {
        const E = RAIO_DA_TERRA * lon * Math.PI / 180;
        const N = RAIO_DA_TERRA * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
        const a = (E - t[0]) / s;
        const b = (N - t[1]) / s;
        return [R[0][0] * a + R[1][0] * b, -(R[0][1] * a + R[1][1] * b)];
    };
    // E de volta: um ponto x, z da cena em graus — o sítio do local
    // marcado, para o endereço que se partilha. (A rotação do registo é
    // uma rotação: a inversa é a transposta.)
    const naTerra = ([x, z]) => {
        const a = R[0][0] * x - R[0][1] * z;
        const b = R[1][0] * x - R[1][1] * z;
        const E = a * s + t[0];
        const N = b * s + t[1];
        return [
            (2 * Math.atan(Math.exp(N / RAIO_DA_TERRA)) - Math.PI / 2) * 180 / Math.PI,
            E / RAIO_DA_TERRA * 180 / Math.PI
        ];
    };
    // A altura do chão do bairro (o y da cena) num ponto x, z: entre os
    // quatro pontos da grelha à volta; fora dela, o da beira.
    const chaoDoBairro = (x, z) => {
        const i = Math.min(chao.colunas - 1.001, Math.max(0, (x - chao.x0) / chao.passo));
        const j = Math.min(chao.linhas - 1.001, Math.max(0, (z - chao.z0) / chao.passo));
        const i0 = Math.floor(i);
        const j0 = Math.floor(j);
        const fi = i - i0;
        const fj = j - j0;
        const h = (jj, ii) => alturas[jj * chao.colunas + ii] * chao.escala + chao.base;
        const torto = (h(j0, i0) * (1 - fi) + h(j0, i0 + 1) * fi) * (1 - fj) +
            (h(j0 + 1, i0) * (1 - fi) + h(j0 + 1, i0 + 1) * fi) * fj;
        // O chão foi medido no modelo do drone ainda torto; o bairro que se
        // vê está direito (ver endireitar.mjs). No chão, a rotação mexe o
        // ponto um palmo de lado, no máximo — conta só a altura.
        return endireitar(x, torto, z)[1];
    };
    // ---- O lote F ----
    //
    // As casas F ficam fora da zona do drone: ali, no bairro em 3D, não há
    // bairro, e o chão medido é só a beira do ortofotomapa repetida, aos
    // altos e baixos. Só quando se procura uma delas é que a fotografia de
    // satélite do lote aparece, pousada no chão — plana, à altura das portas
    // das casas F —, e o percurso, a casa e a seta passam por cima dela; na
    // beira esbatida da fotografia, o chão volta devagar ao do bairro. Sai
    // com o percurso.
    const eDoLoteF = (casa) => /^F\d/i.test(casa.n);
    const lote = infoDoLoteF && (() => {
        const cantos = [
            naCena([infoDoLoteF.norte, infoDoLoteF.oeste]),
            naCena([infoDoLoteF.norte, infoDoLoteF.este]),
            naCena([infoDoLoteF.sul, infoDoLoteF.este]),
            naCena([infoDoLoteF.sul, infoDoLoteF.oeste])
        ];
        const portas = [];
        for (const [n, casas] of rede.casas) {
            if (/^F\d/i.test(n)) for (const c of casas) portas.push(chaoDoBairro(...naCena(c.porta)));
        }
        if (!portas.length) return null;
        portas.sort((a, b) => a - b);
        const m = portas.length >> 1;
        return {
            info: infoDoLoteF,
            cantos,
            // (A fotografia está virada a norte, e a cena quase: o
            // rectângulo dela na cena é este, a menos de um palmo.)
            x0: Math.min(...cantos.map((c) => c[0])),
            x1: Math.max(...cantos.map((c) => c[0])),
            z0: Math.min(...cantos.map((c) => c[1])),
            z1: Math.max(...cantos.map((c) => c[1])),
            beira: infoDoLoteF.beira || 14,
            altura: portas.length % 2 ? portas[m] : (portas[m - 1] + portas[m]) / 2
        };
    })();
    let loteFAVer = false;
    // Quanto conta o chão plano do lote F num ponto: tudo por dentro da
    // fotografia, nada fora dela, e devagar na beira esbatida.
    const pesoDoLoteF = (x, z) => {
        const d = Math.min(x - lote.x0, lote.x1 - x, z - lote.z0, lote.z1 - z) / lote.beira;
        if (d <= 0) return 0;
        const u = Math.min(1, d);
        return u * u * (3 - 2 * u);
    };
    // O chão onde se desenha: o do bairro, ou o do lote F enquanto a
    // fotografia dele está à vista.
    const chaoEm = (x, z) => {
        const h = chaoDoBairro(x, z);
        if (!loteFAVer) return h;
        return h + (lote.altura - h) * pesoDoLoteF(x, z);
    };

    let fotoDoLoteF = null;
    let pedidoDoLoteF = null;
    const prepararLoteF = () => {
        if (!pedidoDoLoteF) {
            pedidoDoLoteF = (async () => {
                const imagem = new Image();
                imagem.src = lote.info.imagem;
                await imagem.decode();
                const textura = new Texture(app.graphicsDevice, {
                    width: imagem.naturalWidth,
                    height: imagem.naturalHeight,
                    mipmaps: true,
                    minFilter: FILTER_LINEAR_MIPMAP_LINEAR,
                    magFilter: FILTER_LINEAR,
                    addressU: ADDRESS_CLAMP_TO_EDGE,
                    addressV: ADDRESS_CLAMP_TO_EDGE
                });
                textura.setSource(imagem);

                // Um rectângulo plano, com os cantos nos da fotografia. (A
                // textura não vira ao subir: v = 0 é a primeira linha da
                // fotografia, a de norte.)
                const y = lote.altura + LOTE_F_ACIMA_DO_CHAO;
                const malha = new Mesh(app.graphicsDevice);
                malha.setPositions(lote.cantos.flatMap(([x, z]) => [x, y, z]));
                malha.setUvs(0, [0, 0, 1, 0, 1, 1, 0, 1]);
                malha.setIndices([0, 3, 1, 1, 3, 2]);
                malha.update();

                const material = new StandardMaterial();
                material.useLighting = false;
                material.diffuse = new Color(0, 0, 0);
                material.emissive = new Color(1, 1, 1);
                material.emissiveMap = textura;
                material.opacityMap = textura;
                material.blendType = BLEND_NORMAL;
                material.cull = CULLFACE_NONE;
                material.depthWrite = false;
                material.opacity = 0;
                material.update();

                const entidade = new Entity('lote-f');
                entidade.addComponent('render', {
                    meshInstances: [new MeshInstance(malha, material)],
                    castShadows: false,
                    receiveShadows: false
                });
                entidade.enabled = false;
                app.root.addChild(entidade);
                fotoDoLoteF = { entidade, material };

                // Aparece e sai devagar.
                app.on('update', (dt) => {
                    const alvo = loteFAVer ? 1 : 0;
                    const agora = material.opacity;
                    if (agora === alvo) return;
                    const passo = Math.min(dt, 0.1) / LOTE_F_ESBATER_S;
                    material.opacity = alvo > agora ? Math.min(alvo, agora + passo) : Math.max(alvo, agora - passo);
                    material.update();
                    entidade.enabled = material.opacity > 0;
                });
                return fotoDoLoteF;
            })();
            pedidoDoLoteF.catch(() => { pedidoDoLoteF = null; });
        }
        return pedidoDoLoteF;
    };
    const mostrarLoteF = (ver) => {
        loteFAVer = !!(ver && lote);
        if (loteFAVer) {
            prepararLoteF().then((f) => {
                if (loteFAVer) f.entidade.enabled = true;
            }).catch(() => {});
        }
    };

    const noChao = ([x, z], acima) => [x, chaoEm(x, z) + acima, z];
    // Alisa a altura (eixo y) ao longo do percurso (média de Gauss pela
    // distância percorrida, com as pontas presas): tira eventuais degraus ou
    // ondulações pequenas da grelha do chão sem afastar a linha do terreno.
    const alisarAltura = (pontos, sigma) => {
        const n = pontos.length;
        if (n < 3 || sigma <= 0) return pontos;
        const s = [0];
        for (let i = 1; i < n; i++) {
            s.push(s[i - 1] + Math.hypot(pontos[i][0] - pontos[i - 1][0], pontos[i][2] - pontos[i - 1][2]));
        }
        const total = s[n - 1];
        if (total < 2) return pontos;
        const sig = Math.min(sigma, total / 4);
        const alcance = 3 * sig;
        const ys = pontos.map((p, i) => {
            if (i === 0 || i === n - 1) return p[1];
            let sy = 0;
            let sw = 0;
            for (let j = i; j >= 0 && s[i] - s[j] <= alcance; j--) {
                const w = Math.exp(-0.5 * ((s[i] - s[j]) / sig) ** 2);
                sy += pontos[j][1] * w;
                sw += w;
            }
            for (let j = i + 1; j < n && s[j] - s[i] <= alcance; j++) {
                const w = Math.exp(-0.5 * ((s[j] - s[i]) / sig) ** 2);
                sy += pontos[j][1] * w;
                sw += w;
            }
            const peso = Math.min(1, Math.min(s[i], total - s[i]) / (2 * sig));
            return p[1] + (sy / sw - p[1]) * peso;
        });
        return pontos.map((p, i) => [p[0], ys[i], p[2]]);
    };
    // Uma linha a direito pelo chão, de metro a metro (para os pontinhos
    // subirem e descerem com ele).
    const peloChao = (de, ate) => {
        const n = Math.max(1, Math.ceil(Math.hypot(ate[0] - de[0], ate[1] - de[1])));
        const pontos = [];
        for (let k = 0; k <= n; k++) {
            pontos.push(noChao([de[0] + (ate[0] - de[0]) * k / n, de[1] + (ate[1] - de[1]) * k / n], ACIMA_DO_CHAO));
        }
        return pontos;
    };

    // ---- A câmara ----
    const controlos = () => camara.script && camara.script.cameraControls;
    const tecto = () => {
        const c = controlos();
        return Math.min((c ? c.alturaMaxima() : Infinity) - 0.5, 400);
    };
    // Se de um sítio se vê outro sem um morro pelo meio. Só conta o chão, e
    // até três quartos do caminho: as casas não tapam o percurso, que é
    // desenhado por cima de tudo.
    const veDali = (de, para) => {
        const dx = para[0] - de[0];
        const dy = para[1] - de[1];
        const dz = para[2] - de[2];
        const passos = Math.ceil(Math.hypot(dx, dz) / 4);
        for (let k = 1; k < passos * 0.75; k++) {
            const u = k / passos;
            if (de[1] + dy * u < chaoEm(de[0] + dx * u, de[2] + dz * u) + ACIMA_DO_MORRO) return false;
        }
        return true;
    };
    // Para onde olha a câmara (o rumo, em graus) a partir de uma direção no
    // chão, com a convenção dela: o rumo 0 olha para -z.
    const rumoDe = (ux, uz) => Math.atan2(-ux, -uz) * 180 / Math.PI;
    const ponto3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

    // Os eixos de uma câmara que olha na direção u (no chão) com uma
    // inclinação: a frente, a direita e o cima.
    const eixos = (u, graus) => {
        const th = graus * Math.PI / 180;
        const frente = [u[0] * Math.cos(th), -Math.sin(th), u[1] * Math.cos(th)];
        const direita = [-u[1], 0, u[0]];
        const cima = [
            -direita[2] * frente[1],
            direita[2] * frente[0] - direita[0] * frente[2],
            direita[0] * frente[1]
        ];
        return { frente, direita, cima };
    };

    // A parte do ecrã que fica livre (sem o painel e o cabeçalho), de -1 a
    // 1, com uma margem para os nomes dos marcadores caberem; e a abertura
    // da câmara.
    const zonaLivre = () => {
        const tela = app.graphicsDevice.canvas;
        const largura = Math.max(1, tela.clientWidth);
        const altura = Math.max(1, tela.clientHeight);
        const f = opcoes.folgas ? opcoes.folgas() : { esquerda: 0, cima: 0, direita: 0, baixo: 0 };
        const tanV = Math.tan((camara.camera.fov || 60) * Math.PI / 360);
        return {
            tanV,
            tanH: tanV * largura / altura,
            xMin: -1 + 2 * (f.esquerda + 44) / largura,
            xMax: 1 - 2 * (f.direita + 44) / largura,
            yMin: -1 + 2 * (f.baixo + 32) / altura,
            yMax: 1 - 2 * (f.cima + 40) / altura
        };
    };

    /**
     * A câmara mais à frente, virada de uma certa maneira, de onde se vêem
     * os pontos todos dentro da zona livre do ecrã — sem passar da altura
     * máxima, nem ficar a menos de ALTURA_MINIMA do chão.
     *
     * Cada lado da zona livre é um plano que passa pela câmara; um ponto
     * vê-se se ficar do lado de dentro dos quatro. Com a câmara virada
     * sempre da mesma maneira, isso dá, para cada lado, um limite a onde ela
     * pode estar (n·c ≤ m), e as alturas dão mais dois. O sítio mais à
     * frente que respeita os seis está num canto, onde três deles se
     * encontram: vêem-se os cantos todos e fica-se com o melhor.
     *
     * @returns {number[]|null} A posição, ou nada se não houver nenhuma.
     */
    const maisAFrente = (pontos, e, z, piso, limite) => {
        const { frente, direita, cima } = e;
        const normais = [
            direita.map((v, i) => v - z.xMin * z.tanH * frente[i]),
            direita.map((v, i) => z.xMax * z.tanH * frente[i] - v),
            cima.map((v, i) => v - z.yMin * z.tanV * frente[i]),
            cima.map((v, i) => z.yMax * z.tanV * frente[i] - v)
        ];
        const limites = normais.map((n) => Math.min(...pontos.map((p) => ponto3(n, p))));
        normais.push([0, 1, 0], [0, -1, 0]);
        limites.push(limite, -piso);
        let melhor = null;
        let melhorFrente = -Infinity;
        for (let a = 0; a < 6; a++) {
            for (let b = a + 1; b < 6; b++) {
                for (let c = b + 1; c < 6; c++) {
                    const [n1, n2, n3] = [normais[a], normais[b], normais[c]];
                    // Os três planos encontram-se num ponto (regra de Cramer).
                    const det = n1[0] * (n2[1] * n3[2] - n2[2] * n3[1]) -
                        n1[1] * (n2[0] * n3[2] - n2[2] * n3[0]) +
                        n1[2] * (n2[0] * n3[1] - n2[1] * n3[0]);
                    if (Math.abs(det) < 1e-9) continue;
                    const [m1, m2, m3] = [limites[a], limites[b], limites[c]];
                    const x = (m1 * (n2[1] * n3[2] - n2[2] * n3[1]) - n1[1] * (m2 * n3[2] - n2[2] * m3) + n1[2] * (m2 * n3[1] - n2[1] * m3)) / det;
                    const y = (n1[0] * (m2 * n3[2] - n2[2] * m3) - m1 * (n2[0] * n3[2] - n2[2] * n3[0]) + n1[2] * (n2[0] * m3 - m2 * n3[0])) / det;
                    const zz = (n1[0] * (n2[1] * m3 - m2 * n3[1]) - n1[1] * (n2[0] * m3 - m2 * n3[0]) + m1 * (n2[0] * n3[1] - n2[1] * n3[0])) / det;
                    const q = [x, y, zz];
                    if (!normais.every((n, i) => ponto3(n, q) <= limites[i] + 1e-6)) continue;
                    const quanto = ponto3(frente, q);
                    if (quanto > melhorFrente) {
                        melhorFrente = quanto;
                        melhor = q;
                    }
                }
            }
        }
        return melhor;
    };

    // Onde caem os pontos no ecrã, de -1 a 1, vistos de q com os eixos e;
    // e o retângulo que os contém (nada, se algum ficar para trás).
    const noRetangulo = (pontos, q, e, z) => {
        const r = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
        for (const p of pontos) {
            const v = [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
            const fundo = ponto3(v, e.frente);
            if (fundo < 0.5) return null;
            const x = ponto3(v, e.direita) / (fundo * z.tanH);
            const y = ponto3(v, e.cima) / (fundo * z.tanV);
            r.x0 = Math.min(r.x0, x);
            r.x1 = Math.max(r.x1, x);
            r.y0 = Math.min(r.y0, y);
            r.y1 = Math.max(r.y1, y);
        }
        return r;
    };
    const dentro = (r, z) => !!r && r.x0 >= z.xMin - 1e-3 && r.x1 <= z.xMax + 1e-3 && r.y0 >= z.yMin - 1e-3 && r.y1 <= z.yMax + 1e-3;
    const direcaoDoRumo = (rumo) => [-Math.sin(rumo * Math.PI / 180), -Math.cos(rumo * Math.PI / 180)];

    /**
     * A câmara que mostra o percurso todo o mais de perto possível: olha
     * da entrada para a casa, ou ao longo do percurso (num ecrã ao alto,
     * estreito, é o que o deixa caber), ou um pouco de lado; inclinada entre
     * INCLINACOES; e com tudo dentro da parte do ecrã que o painel e o
     * cabeçalho não tapam, ao meio dela. Só conta um sítio onde a câmara
     * pode mesmo ficar: abaixo do tecto e dentro das paredes do céu (a
     * câmara empurrada para dentro delas deixava de mostrar tudo).
     *
     * @param {number[][]} pontos - O que tem de se ver.
     * @param {number[]} u - O rumo preferido, no chão.
     * @param {object} [como] - `largo` (experimentar todos os rumos e mais
     *     inclinações) e `limite` (o tecto a usar, se não o de sempre).
     * @returns {{posicao: number[], inclinacao: number, rumo: number}|null}
     */
    const cameraQueMostra = (pontos, u, { largo = false, limite = tecto() } = {}) => {
        const z = zonaLivre();
        if (z.xMax - z.xMin < 0.2 || z.yMax - z.yMin < 0.2) return null;
        const passo = Math.max(1, Math.floor(pontos.length / 60));
        const amostra = pontos.filter((_, i) => i % passo === 0).concat([pontos[pontos.length - 1]]);
        const centro = [0, 1, 2].map((i) => amostra.reduce((soma, p) => soma + p[i], 0) / amostra.length);
        const pisoDoPercurso = Math.min(...amostra.map((p) => p[1])) + ALTURA_MINIMA;
        const c = controlos();
        const podeEstar = (q) => !c || typeof c.podeEstar !== 'function' || c.podeEstar(q[0], q[1], q[2], limite);

        // Os rumos a experimentar: o da entrada para a casa, o comprido do
        // percurso (o eixo para onde ele mais se estende), e uns desvios.
        let sxx = 0;
        let szz = 0;
        let sxz = 0;
        for (const p of amostra) {
            const dx = p[0] - centro[0];
            const dz = p[2] - centro[2];
            sxx += dx * dx;
            szz += dz * dz;
            sxz += dx * dz;
        }
        const eixo = 0.5 * Math.atan2(2 * sxz, sxx - szz);
        let aoComprido = [Math.cos(eixo), Math.sin(eixo)];
        if (aoComprido[0] * u[0] + aoComprido[1] * u[1] < 0) aoComprido = [-aoComprido[0], -aoComprido[1]];
        const anguloDe = (d) => Math.atan2(d[1], d[0]);
        const longeDe = (a) => {
            const d = a - anguloDe(u);
            return Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) * 180 / Math.PI;
        };
        const rumos = DESVIOS.map((desvio) => ({ a: anguloDe(u) + desvio * Math.PI / 180, desvio: Math.abs(desvio) }));
        const diferenca = anguloDe(aoComprido) - anguloDe(u);
        const doEixo = Math.abs(Math.atan2(Math.sin(diferenca), Math.cos(diferenca))) * 180 / Math.PI;
        if (doEixo > 10) {
            for (const desvio of [0, -20, 20]) {
                rumos.push({ a: anguloDe(aoComprido) + desvio * Math.PI / 180, desvio: doEixo + Math.abs(desvio) / 2 });
            }
        }
        // À larga: todos os rumos à volta, a contar o desvio do preferido.
        if (largo) {
            for (let k = 0; k < RUMOS_TODOS; k++) {
                const a = anguloDe(u) + k * 2 * Math.PI / RUMOS_TODOS;
                rumos.push({ a, desvio: longeDe(a) });
            }
        }
        const inclinacoes = largo ? INCLINACOES_TODAS : INCLINACOES;

        let melhor = null;
        for (const { a, desvio } of rumos) {
            const ud = [Math.cos(a), Math.sin(a)];
            for (const graus of inclinacoes) {
                const e = eixos(ud, graus);
                // O chão por baixo da câmara não se sabe antes de saber onde
                // ela fica: tenta-se, e sobe-se o piso se for preciso.
                let piso = pisoDoPercurso;
                let q = null;
                for (let k = 0; k < 4; k++) {
                    q = maisAFrente(amostra, e, z, piso, limite);
                    if (!q) break;
                    const precisa = chaoEm(q[0], q[2]) + ALTURA_MINIMA;
                    if (q[1] >= precisa - 0.1) break;
                    piso = precisa;
                    q = null;
                }
                if (!q || !podeEstar(q) || !veDali(q, centro) || !veDali(q, amostra[amostra.length - 1])) continue;
                // De todas as que cabem, a mais perto do percurso, com algum
                // gosto por olhar da entrada para a casa e por não ficar a
                // pique por cima dele.
                const nota = Math.hypot(q[0] - centro[0], q[1] - centro[1], q[2] - centro[2]) *
                    (1 + 0.005 * desvio) * (1 + 0.012 * Math.max(0, graus - 50)) *
                    (1 + 0.015 * Math.max(0, 35 - graus));
                if (!melhor || nota < melhor.nota) {
                    melhor = { nota, posicao: q, inclinacao: -graus, rumo: rumoDe(ud[0], ud[1]), limite };
                }
            }
        }
        if (!melhor) return null;

        // O percurso fica encostado a um lado da zona livre (a câmara mais à
        // frente é a que lhe toca): roda-se um nada, para ficar ao meio.
        let { inclinacao, rumo } = melhor;
        const angulo = (v, tan) => Math.atan(v * tan) * 180 / Math.PI;
        for (let k = 0; k < 3; k++) {
            const r = noRetangulo(amostra, melhor.posicao, eixos(direcaoDoRumo(rumo), -inclinacao), z);
            if (!r) break;
            const acima = angulo((r.y0 + r.y1) / 2, z.tanV) - angulo((z.yMin + z.yMax) / 2, z.tanV);
            const aDireita = angulo((r.x0 + r.x1) / 2, z.tanH) - angulo((z.xMin + z.xMax) / 2, z.tanH);
            inclinacao = Math.max(-88, Math.min(-15, inclinacao + acima));
            rumo -= aDireita / Math.max(0.3, Math.cos(inclinacao * Math.PI / 180));
        }
        if (dentro(noRetangulo(amostra, melhor.posicao, eixos(direcaoDoRumo(rumo), -inclinacao), z), z)) {
            melhor.inclinacao = inclinacao;
            melhor.rumo = rumo;
        }
        return melhor;
    };

    /**
     * Quando nem um pedaço do percurso cabe: do mais alto que a câmara pode
     * ir, com um sítio (a casa, ou quem está a ver) no meio da zona livre do
     * ecrã.
     */
    const cameraDeRecurso = (alvo, u) => {
        const z = zonaLivre();
        const e = eixos(u, INCLINACAO_DE_RECURSO);
        const xc = (z.xMin + z.xMax) / 2;
        const yc = (z.yMin + z.yMax) / 2;
        const d = [0, 1, 2].map((i) => e.frente[i] + xc * z.tanH * e.direita[i] + yc * z.tanV * e.cima[i]);
        const y = Math.max(tecto(), alvo[1] + ALTURA_MINIMA);
        const t = (y - alvo[1]) / Math.max(0.05, -d[1]);
        return { posicao: [alvo[0] - t * d[0], y, alvo[2] - t * d[2]], inclinacao: -INCLINACAO_DE_RECURSO, rumo: rumoDe(u[0], u[1]) };
    };

    // ---- O percurso ----
    let atual = null;
    let vistaDeAntes = null;

    /**
     * A câmara que mostra tudo o que se lhe dá, custe o que custar: à
     * maneira de sempre; senão, de todos os rumos e com mais inclinações;
     * senão, de cada vez mais alto, acima do tecto da vista de abertura (a
     * câmara sobe só para esta vista). Nada, só se nem do alto do céu se
     * conseguir.
     */
    const cameraQueMostraTudo = (pontos, u) => {
        const vista = cameraQueMostra(pontos, u) || cameraQueMostra(pontos, u, { largo: true });
        if (vista) return vista;
        const c = controlos();
        if (!c || typeof c.subirOTecto !== 'function') return null;
        const deSempre = tecto();
        const possivel = typeof c.tectoPossivel === 'function' ? c.tectoPossivel() - 0.5 : deSempre;
        for (const acima of TECTOS_ACIMA) {
            const limite = Math.min(deSempre + acima, possivel);
            if (limite <= deSempre) break;
            const alta = cameraQueMostra(pontos, u, { largo: true, limite });
            if (alta) return alta;
            if (limite >= possivel) break;
        }
        return null;
    };

    /**
     * Leva a câmara até onde se vê o percurso todo, a olhar do princípio
     * para a casa — como quem vai entrar no bairro. Mesmo num telemóvel ao
     * alto, com um percurso comprido, cabe sempre tudo (ver
     * `cameraQueMostraTudo`). Só se nem assim couber se mostra o pedaço mais
     * comprido que couber: da entrada, é o fim, com a casa (a entrada é numa
     * estrada, e lá chega-se com o "Como chegar à entrada"); de onde a
     * pessoa está, com a localização ligada, é o princípio, com ela — é por
     * aí que ela vai começar a andar.
     */
    const enquadrar = () => {
        const c = controlos();
        if (!atual || !c || typeof c.viajar !== 'function') return;
        deixarDeSeguir();
        const { linha, acum, alvo, aqui, daqui } = atual;
        const direcao = (de, para) => {
            let dx = para[0] - de[0];
            let dz = para[2] - de[2];
            if (Math.hypot(dx, dz) < 1) {
                dx = camara.forward.x;
                dz = camara.forward.z;
            }
            const n = Math.hypot(dx, dz) || 1;
            return [dx / n, dz / n];
        };
        // De onde a pessoa está, quando é daí que o percurso começa.
        const comeco = aqui ? [aqui].concat(linha) : linha;
        let vista = cameraQueMostraTudo(comeco.concat([alvo]), direcao(comeco[0], alvo));
        const total = acum[acum.length - 1];
        for (let parte = 0.15; !vista && parte < 0.95; parte += 0.15) {
            if (daqui) {
                const k = acum.findIndex((d) => d >= total * (1 - parte));
                if (k < 2) break;
                const pedaco = comeco.slice(0, k + 1 + comeco.length - linha.length);
                vista = cameraQueMostra(pedaco, direcao(pedaco[0], pedaco[pedaco.length - 1]));
                if (vista) vista.ate = k;
            } else {
                const k = acum.findIndex((d) => d >= total * parte);
                if (k < 0 || k >= linha.length - 1) break;
                vista = cameraQueMostra(linha.slice(k).concat([alvo]), direcao(linha[k], alvo));
                if (vista) vista.desde = k;
            }
        }
        if (!vista) {
            const onde = daqui ? comeco[0] : alvo;
            const de = daqui ? comeco[0] : linha[Math.max(0, linha.length - 8)];
            const para = daqui ? linha[Math.min(linha.length - 1, 8)] : alvo;
            vista = cameraDeRecurso(onde, direcao(de, para));
        }
        atual.vista = vista;
        // Vista de cima do tecto de sempre: a câmara pode lá ir, enquanto o
        // percurso estiver à vista.
        if (vista.limite > tecto() && typeof c.subirOTecto === 'function') c.subirOTecto(vista.limite + 0.5);
        else if (typeof c.soltarOTecto === 'function') c.soltarOTecto();
        c.viajar(new Vec3(vista.posicao[0], vista.posicao[1], vista.posicao[2]), vista.inclinacao, vista.rumo, DURACAO_DA_VIAGEM);
    };

    /**
     * Leva a câmara a ver um sítio de perto, a olhar numa direção.
     *
     * @param {number[]} ponto - O sítio, na cena.
     * @param {number[]} u - Para onde se olha, no chão (x, z), de comprimento 1.
     */
    const verDePerto = (ponto, u) => {
        const c = controlos();
        if (!c || typeof c.viajar !== 'function') return;
        deixarDeSeguir();
        const th = INCLINACAO_DE_PERTO * Math.PI / 180;
        let recuo = DE_PERTO * Math.cos(th);
        let cy = Math.min(tecto(), ponto[1] + DE_PERTO * Math.sin(th));
        // Mais acima e mais a pique se um morro ou uma casa taparem a vista.
        for (let k = 0; k < 6; k++) {
            if (veDali([ponto[0] - u[0] * recuo, cy, ponto[2] - u[1] * recuo], ponto)) break;
            cy = Math.min(tecto(), cy + 6);
            recuo *= 0.85;
        }
        const posicao = new Vec3(ponto[0] - u[0] * recuo, cy, ponto[2] - u[1] * recuo);
        const inclinacao = -Math.atan2(cy - ponto[1], Math.max(1, recuo)) * 180 / Math.PI;
        c.viajar(posicao, inclinacao, rumoDe(u[0], u[1]), 1.4);
    };

    // O ponto da linha a uma distância do princípio, e para onde ela vai ali
    // (dos 4 metros antes aos 8 metros depois).
    const naLinha = (distancia) => {
        const { linha, acum } = atual;
        const d = Math.max(0, Math.min(acum[acum.length - 1], distancia));
        let k = 1;
        while (k < acum.length - 1 && acum[k] < d) k++;
        const a = linha[k - 1];
        const b = linha[k] || a;
        const L = acum[k] - acum[k - 1];
        const f = L ? (d - acum[k - 1]) / L : 0;
        const ponto = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
        let ka = k;
        while (ka > 1 && acum[ka - 1] > d - 4) ka--;
        let kb = k;
        while (kb < acum.length - 1 && acum[kb] < d + 8) kb++;
        let ux = linha[kb][0] - linha[ka - 1][0];
        let uz = linha[kb][2] - linha[ka - 1][2];
        if (Math.hypot(ux, uz) < 0.01) {
            ux = camara.forward.x;
            uz = camara.forward.z;
        }
        const m = Math.hypot(ux, uz) || 1;
        return { ponto, u: [ux / m, uz / m] };
    };

    /** Vai ver a casa de perto, a chegar pelo fim do percurso. */
    const verCasa = () => {
        if (!atual) return;
        const { linha, alvo } = atual;
        const fim = linha[linha.length - 1];
        let u = [alvo[0] - fim[0], alvo[2] - fim[2]];
        const n = Math.hypot(u[0], u[1]);
        u = n < 3 ? naLinha(Infinity).u : [u[0] / n, u[1] / n];
        verDePerto(alvo, u);
    };

    /**
     * Vai ver de perto um passo das indicações.
     *
     * @param {object} passo - O passo (com `desde`, os metros do princípio
     *     do percurso até onde ele começa).
     */
    const verPasso = (passo) => {
        if (!atual) return;
        if (passo.acao === 'chegada') {
            verCasa();
            return;
        }
        // A linha alisada é um nada mais curta do que o traçado de onde
        // saiu: o sítio do passo vai na mesma proporção.
        const proporcao = atual.acum[atual.acum.length - 1] / Math.max(1, atual.comprimento);
        const { ponto, u } = naLinha((passo.desde || 0) * proporcao);
        verDePerto(ponto, u);
    };

    // ---- O desenho: a linha e os marcadores ----
    //
    // Tudo numa camada da página por cima do bairro: a linha num desenho
    // (svg) do tamanho do ecrã, e os marcadores — o número da casa, a
    // entrada, a seta de quem está a ver — como os dos testemunhos (ver
    // annotations.mjs). Carregar num marcador leva a câmara a vê-lo de
    // perto. Para quem não vê o ecrã têm um nome que diz o que são, são
    // botões na fila do Tab, e saem dela (aria-hidden, tabindex -1) quando
    // ficam fora da vista — as regras de AGENTS.md para tudo o que se põe no
    // mapa.
    const camada = document.createElement('div');
    camada.id = 'percurso-3d';
    document.body.appendChild(camada);
    const SVG = 'http://www.w3.org/2000/svg';
    const desenho = document.createElementNS(SVG, 'svg');
    desenho.setAttribute('class', 'percurso-traco');
    desenho.setAttribute('aria-hidden', 'true');
    camada.appendChild(desenho);
    // Uma forma cheia (a fita, ou os discos); com `contorno`, cresce para
    // fora esses pontos de cada lado — é o contorno escuro, por baixo.
    const forma = (cor, opacidade, contorno) => {
        const p = document.createElementNS(SVG, 'path');
        p.setAttribute('fill', cor);
        p.setAttribute('fill-opacity', opacidade);
        if (contorno) {
            p.setAttribute('stroke', cor);
            p.setAttribute('stroke-width', 2 * contorno);
            p.setAttribute('stroke-opacity', opacidade);
            p.setAttribute('stroke-linejoin', 'round');
        }
        desenho.appendChild(p);
        return p;
    };
    // Por esta ordem: os contornos por baixo, e por cima deles o caminho já
    // andado (cinzento), o que falta (branco) e os pontinhos.
    const tracos = {
        contorno: [forma(ESCURO, OPACIDADE_DO_ESCURO, CONTORNO)],
        fundoDosPontinhos: [forma(ESCURO, OPACIDADE_DO_ESCURO, CONTORNO_DO_PONTO)],
        andado: [forma(ANDADO, 1, 0)],
        falta: [forma(BRANCO, 1, 0)],
        pontinhos: [forma(BRANCO, 1, 0)]
    };
    // A seta de quem anda, em 3D: a sombra no chão, os lados (escuros) e o
    // tampo (branco), por esta ordem — vista de cima, o tampo tapa os lados
    // de trás.
    const setaEl = document.createElementNS(SVG, 'g');
    setaEl.setAttribute('class', 'seta-desenho');
    setaEl.style.display = 'none';
    const poligono = (classe) => {
        const p = document.createElementNS(SVG, 'polygon');
        p.setAttribute('class', classe);
        setaEl.appendChild(p);
        return p;
    };
    const sombraDaSeta = poligono('sombra');
    const ladosDaSeta = SETA.map(() => poligono('lado'));
    const tampoDaSeta = poligono('tampo');
    desenho.appendChild(setaEl);
    const escritos = {};
    const escrever = (qual, d) => {
        if (escritos[qual] === d) return;
        escritos[qual] = d;
        for (const p of tracos[qual]) p.setAttribute('d', d);
    };

    // Do bairro para o ecrã, com a vista e a perspetiva que a câmara tem
    // nesta imagem (o motor refá-las antes de cada uma).
    const ecra = { largura: 1, altura: 1, vista: null, perspetiva: null };
    const prepararEcra = () => {
        const tela = app.graphicsDevice.canvas;
        ecra.largura = tela.clientWidth;
        ecra.altura = tela.clientHeight;
        ecra.vista = camara.camera.viewMatrix.data;
        ecra.perspetiva = camara.camera.projectionMatrix.data;
    };
    // Um ponto do bairro visto da câmara: [x, y, quanto está à frente dela].
    const naCamara = (q) => {
        const v = ecra.vista;
        return [
            v[0] * q[0] + v[4] * q[1] + v[8] * q[2] + v[12],
            v[1] * q[0] + v[5] * q[1] + v[9] * q[2] + v[13],
            -(v[2] * q[0] + v[6] * q[1] + v[10] * q[2] + v[14])
        ];
    };
    // Um ponto à frente da câmara, no ecrã, em pontos.
    const noEcra = (c) => {
        const p = ecra.perspetiva;
        const z = -c[2];
        const x = p[0] * c[0] + p[4] * c[1] + p[8] * z + p[12];
        const y = p[1] * c[0] + p[5] * c[1] + p[9] * z + p[13];
        const w = p[3] * c[0] + p[7] * c[1] + p[11] * z + p[15];
        return [(x / w + 1) * 0.5 * ecra.largura, (1 - y / w) * 0.5 * ecra.altura];
    };
    const xy = (s) => s[0].toFixed(1) + ' ' + s[1].toFixed(1);
    // Um ponto do ecrã afastado de s na direção de outro (a), com o
    // afastamento multiplicado por f.
    const esticar = (s, a, f) => [s[0] + (a[0] - s[0]) * f, s[1] + (a[1] - s[1]) * f];

    /**
     * Uma fita deitada no chão ao longo dos pontos, vista no ecrã: o "d" de
     * um path, com um polígono (a beira esquerda e, de volta, a direita) por
     * cada pedaço do caminho que fica à frente da câmara.
     *
     * Cada ponto dá as duas beiras da fita no chão, para um lado e para o
     * outro do caminho, e as duas vão para o ecrã com a perspetiva da
     * câmara. Só a largura que isso dá no ecrã é segurada entre
     * LARGURA_MINIMA e LARGURA_MAXIMA, sem mudar a direção das beiras — a
     * fita continua deitada.
     */
    const fitaNoEcra = (pontos) => {
        const n = pontos.length;
        if (n < 2) return '';
        const meia = LARGURA_M / 2;
        let d = '';
        let esquerda = [];
        let direita = [];
        let ultimo = null;
        const fechar = () => {
            if (esquerda.length >= 2) {
                d += 'M' + esquerda.map(xy).join('L') + 'L' + direita.reverse().map(xy).join('L') + 'Z';
            }
            esquerda = [];
            direita = [];
            ultimo = null;
        };
        for (let i = 0; i < n; i++) {
            const q = pontos[i];
            // Para onde o caminho vai ali, no chão (de um ponto ao outro à
            // volta deste), e o lado da fita.
            const a = pontos[Math.max(0, i - 1)];
            const b = pontos[Math.min(n - 1, i + 1)];
            const comprido = Math.hypot(b[0] - a[0], b[2] - a[2]);
            if (comprido < 1e-6) continue;
            const lx = -(b[2] - a[2]) / comprido * meia;
            const lz = (b[0] - a[0]) / comprido * meia;
            const cc = naCamara(q);
            const ce = naCamara([q[0] + lx, q[1], q[2] + lz]);
            const cd = naCamara([q[0] - lx, q[1], q[2] - lz]);
            if (cc[2] < PERTO_DE_MAIS || ce[2] < PERTO_DE_MAIS || cd[2] < PERTO_DE_MAIS) {
                // Atrás da câmara, ou mesmo em cima dela: a fita corta-se aqui.
                fechar();
                continue;
            }
            const sc = noEcra(cc);
            const fim = i === n - 1;
            if (ultimo && !fim && Math.abs(sc[0] - ultimo[0]) < JUNTO && Math.abs(sc[1] - ultimo[1]) < JUNTO) continue;
            const se = noEcra(ce);
            const sd = noEcra(cd);
            const largura = Math.hypot(se[0] - sd[0], se[1] - sd[1]);
            if (largura < 0.01) continue;
            const f = largura < LARGURA_MINIMA ? LARGURA_MINIMA / largura
                : largura > LARGURA_MAXIMA ? LARGURA_MAXIMA / largura : 1;
            esquerda.push(f === 1 ? se : esticar(sc, se, f));
            direita.push(f === 1 ? sd : esticar(sc, sd, f));
            ultimo = sc;
        }
        fechar();
        return d;
    };

    /**
     * Os pontinhos: discos pousados no chão, de ENTRE_PONTOS_M em
     * ENTRE_PONTOS_M metros ao longo de cada linha (e nunca mais perto do
     * que ENTRE_PONTOS no ecrã), cada um com o seu achatamento.
     */
    const discosNoEcra = (linhas) => {
        let d = '';
        for (const pontos of linhas) {
            let ultimo = null;
            let andado = 0;
            let proximo = 0;
            for (let i = 0; i < pontos.length; i++) {
                const q = pontos[i];
                if (i > 0) andado += Math.hypot(q[0] - pontos[i - 1][0], q[2] - pontos[i - 1][2]);
                if (andado < proximo) continue;
                const cc = naCamara(q);
                const cx = naCamara([q[0] + PONTO_M, q[1], q[2]]);
                const cz = naCamara([q[0], q[1], q[2] + PONTO_M]);
                if (cc[2] < PERTO_DE_MAIS || cx[2] < PERTO_DE_MAIS || cz[2] < PERTO_DE_MAIS) continue;
                const sc = noEcra(cc);
                if (ultimo && Math.hypot(sc[0] - ultimo[0], sc[1] - ultimo[1]) < ENTRE_PONTOS) continue;
                proximo = andado + ENTRE_PONTOS_M;
                ultimo = sc;
                const sx = noEcra(cx);
                const sz = noEcra(cz);
                const raio = Math.max(Math.hypot(sx[0] - sc[0], sx[1] - sc[1]), Math.hypot(sz[0] - sc[0], sz[1] - sc[1]), 0.01);
                const f = raio < PONTO_MINIMO ? PONTO_MINIMO / raio : raio > PONTO_MAXIMO ? PONTO_MAXIMO / raio : 1;
                const ax = (sx[0] - sc[0]) * f;
                const ay = (sx[1] - sc[1]) * f;
                const bx = (sz[0] - sc[0]) * f;
                const by = (sz[1] - sc[1]) * f;
                // O círculo do chão no ecrã é uma elipse: doze pontos dela.
                for (let k = 0; k < 12; k++) {
                    const t = k * Math.PI / 6;
                    const c = Math.cos(t);
                    const s = Math.sin(t);
                    d += (k ? 'L' : 'M') + xy([sc[0] + ax * c + bx * s, sc[1] + ay * c + by * s]);
                }
                d += 'Z';
            }
        }
        return d;
    };

    // A linha partida onde a pessoa vai: o pedaço já andado e o que falta.
    // O andado entra um ponto pelo que falta dentro, para as duas fitas se
    // sobreporem um nada onde se tocam, sem fresta.
    const partirLinha = (distancia) => {
        const { linha, acum } = atual;
        if (!(distancia > 0)) return [[], linha];
        const { ponto } = naLinha(distancia);
        let k = 1;
        while (k < acum.length - 1 && acum[k] < distancia) k++;
        return [linha.slice(0, k).concat([ponto], linha.slice(k, k + 1)), [ponto].concat(linha.slice(k))];
    };

    const fazerMarcador = (classe, texto, ponto, acao) => {
        const el = document.createElement('div');
        el.className = classe + ' fora';
        el.setAttribute('role', 'button');
        el.setAttribute('tabindex', '-1');
        el.setAttribute('aria-hidden', 'true');
        const rotulo = document.createElement('span');
        rotulo.setAttribute('aria-hidden', 'true');
        rotulo.textContent = texto;
        el.appendChild(rotulo);
        el.addEventListener('click', acao);
        el.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                acao();
            }
        });
        camada.appendChild(el);
        return { el, rotulo, ponto, visto: false };
    };
    // Os do percurso (a entrada, se ele começar nela, e a casa), e a seta de
    // quem está a ver, que fica enquanto a localização estiver ligada.
    let marcadores = { entrada: null, casa: null };
    let voce = null;
    // O local marcado (ver "O local marcado", mais abaixo): o alfinete, com
    // o sítio dele.
    let local = null;
    const nomear = () => {
        const numero = atual ? atual.casa.n : '';
        const paraOLocal = !!(atual && atual.casa.tipo === 'local');
        if (marcadores.entrada) {
            marcadores.entrada.el.setAttribute('aria-label', paraOLocal
                ? diz('nav.marcadorEntradaLocal', 'Entrada do bairro, onde começa o percurso até ao local marcado')
                : preencher(diz('nav.marcadorEntrada', 'Entrada do bairro, onde começa o percurso até à casa {numero}'), { numero }));
            marcadores.entrada.rotulo.textContent = diz('nav.entrada', 'Entrada');
        }
        if (marcadores.casa) {
            marcadores.casa.el.setAttribute('aria-label', preencher(diz('nav.marcadorCasa', 'Casa {numero}, onde acaba o percurso'), { numero }));
        }
        if (voce) voce.el.setAttribute('aria-label', diz('nav.marcadorVoce', 'Está aqui: o sítio onde está agora'));
        if (local) {
            local.el.setAttribute('aria-label', paraOLocal
                ? diz('loc.marcadorFim', 'Local marcado, onde acaba o percurso')
                : diz('loc.marcador', 'Local marcado: as direções até lá e a partilha'));
        }
    };
    const tirarMarcadores = () => {
        for (const m of Object.values(marcadores)) if (m) m.el.remove();
        marcadores = { entrada: null, casa: null };
    };

    // A seta no ecrã: os cantos dela no bairro, à volta do sítio C, virados
    // para u, com o tamanho que lhe dá o mesmo comprido no ecrã a qualquer
    // distância.
    const desenharSeta = (C, u) => {
        const camaraEm = camara.getPosition();
        const distancia = Math.hypot(C[0] - camaraEm.x, C[1] - camaraEm.y, C[2] - camaraEm.z);
        const tanV = 1 / ecra.perspetiva[5];
        const tamanho = Math.max(0.4, Math.min(15, SETA_NO_ECRA * 2 * tanV * distancia / ecra.altura / COMPRIDO_DA_SETA));
        const direita = [-u[1], u[0]];
        const cantos = (altura, escala) => SETA.map(([x, y]) => [
            C[0] + (direita[0] * x + u[0] * y) * tamanho * escala,
            C[1] + altura,
            C[2] + (direita[1] * x + u[1] * y) * tamanho * escala
        ].map(Number));
        const tampo = cantos(ESPESSURA_DA_SETA * tamanho, 1);
        const baixo = cantos(0, 1);
        const sombra = cantos(-0.05, 1.18);
        const vistos = [tampo, baixo, sombra].map((lista) => lista.map(naCamara));
        if (vistos.some((lista) => lista.some((c) => c[2] < PERTO_DE_MAIS))) {
            setaEl.style.display = 'none';
            return;
        }
        const [t, b, s] = vistos.map((lista) => lista.map(noEcra));
        const pontos = (lista) => lista.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
        sombraDaSeta.setAttribute('points', pontos(s));
        SETA.forEach((_, i) => {
            const j = (i + 1) % SETA.length;
            ladosDaSeta[i].setAttribute('points', pontos([t[i], t[j], b[j], b[i]]));
        });
        tampoDaSeta.setAttribute('points', pontos(t));
        setaEl.style.display = '';
    };

    // Antes de cada imagem ser desenhada, com a câmara já no sítio dela.
    app.on('prerender', () => {
        const todos = [marcadores.entrada, marcadores.casa, voce, local].filter(Boolean);
        if (!atual && !todos.length) return;
        prepararEcra();
        if (atual) {
            const [andado, falta] = partirLinha(atual.feito);
            escrever('contorno', fitaNoEcra(atual.linha));
            escrever('andado', andado.length > 1 ? fitaNoEcra(andado) : '');
            escrever('falta', fitaNoEcra(falta));
            const pontinhos = atual.encostado ? atual.ateCasa : atual.ateCasa.concat(atual.daquiAteAoCaminho);
            const d = discosNoEcra(pontinhos);
            escrever('pontinhos', d);
            escrever('fundoDosPontinhos', d);
        } else {
            for (const qual of Object.keys(tracos)) escrever(qual, '');
        }
        // A seta de quem anda desliza do sítio anterior para o novo.
        if (voce) {
            const k = voce.t0 ? Math.min(1, (performance.now() - voce.t0) / (DESLIZAR_S * 1000)) : 1;
            const { de, para } = voce;
            voce.ponto = [0, 1, 2].map((i) => de.ponto[i] + (para.ponto[i] - de.ponto[i]) * k);
            const u = [de.rumo[0] + (para.rumo[0] - de.rumo[0]) * k, de.rumo[1] + (para.rumo[1] - de.rumo[1]) * k];
            const n = Math.hypot(u[0], u[1]);
            voce.rumo = n > 0.01 ? [u[0] / n, u[1] / n] : para.rumo;
            desenharSeta(voce.ponto, voce.rumo);
        } else {
            setaEl.style.display = 'none';
        }
        for (const m of todos) {
            const c = naCamara(m.ponto);
            const s = c[2] > 1 ? noEcra(c) : null;
            // (Um marcador `escondido` ainda não está no mapa: o alfinete de
            // uma ligação, antes de cair — ver `deixarCair`.)
            const ve = !m.escondido && !!s && s[0] > -40 && s[0] < ecra.largura + 40 && s[1] > -40 && s[1] < ecra.altura + 40;
            if (ve !== m.visto) {
                m.visto = ve;
                m.el.classList.toggle('fora', !ve);
                if (ve) {
                    m.el.removeAttribute('aria-hidden');
                    m.el.setAttribute('tabindex', '0');
                } else {
                    // Um marcador que não se vê não está no mapa, e por isso
                    // também não pode estar na fila do Tab.
                    m.el.setAttribute('aria-hidden', 'true');
                    m.el.setAttribute('tabindex', '-1');
                    if (m.el === document.activeElement) m.el.blur();
                }
            }
            if (ve) m.el.style.transform = 'translate3d(' + s[0].toFixed(1) + 'px, ' + s[1].toFixed(1) + 'px, 0)';
        }
    });

    // Para onde a câmara está a olhar, no chão.
    const frenteDaCamara = () => {
        const f = camara.forward;
        const n = Math.hypot(f.x, f.z) || 1;
        return [f.x / n, f.z / n];
    };

    // O sítio do caminho mais perto de um ponto (x, z): a distância a ele,
    // e quantos metros do caminho ficam para trás. Procura-se primeiro à
    // frente de onde a pessoa já ia, para um caminho que volta a passar
    // perto de si próprio não a fazer saltar para a volta errada.
    const noCaminho = (x, z, desde) => {
        const { linha, acum } = atual;
        let melhor = null;
        let melhorAFrente = null;
        for (let i = 0; i < linha.length - 1; i++) {
            const a = linha[i];
            const b = linha[i + 1];
            const dx = b[0] - a[0];
            const dz = b[2] - a[2];
            const L2 = dx * dx + dz * dz;
            const u = L2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[2]) * dz) / L2)) : 0;
            const d = Math.hypot(x - (a[0] + u * dx), z - (a[2] + u * dz));
            const s = acum[i] + u * Math.sqrt(L2);
            if (!melhor || d < melhor.d) melhor = { d, s };
            if (s >= desde - ATRAS_M && (!melhorAFrente || d < melhorAFrente.d)) melhorAFrente = { d, s };
        }
        return melhorAFrente && melhorAFrente.d <= DESVIO_M ? melhorAFrente : melhor;
    };

    /**
     * Põe no bairro a seta de quem está a ver (com a localização ligada),
     * se for no bairro ou perto dele. A seguir um percurso que começou onde
     * a pessoa estava, a seta vai pelo caminho, virada para onde ele segue,
     * e o que fica para trás passa a cinzento.
     *
     * @param {number} lat
     * @param {number} lon
     * @returns {{longe: boolean, fora: boolean, feito: number}} Se a pessoa
     *     está longe do bairro; se saiu do caminho (está a mais de DESVIO_M
     *     dele, e o percurso tem de ser refeito); e quantos metros do
     *     percurso já andou.
     */
    const mostrarVoce = (lat, lon) => {
        const perto = rede.maisPerto(lat, lon);
        if (!perto || perto.distancia > LONGE_DO_BAIRRO_M) {
            tirarVoce();
            return { longe: true, fora: false, feito: 0 };
        }
        const [x, z] = naCena([lat, lon]);
        let ponto = noChao([x, z], 0.6);
        let rumo = null;
        let fora = false;
        let feito = 0;
        if (atual && atual.daqui) {
            const sitio = noCaminho(x, z, atual.feito);
            fora = sitio.d > DESVIO_M;
            if (!fora) {
                // Já no caminho, ou quase: a seta fica nele.
                const { ponto: noSitio, u } = naLinha(sitio.s);
                if (sitio.d <= ENCOSTAR_M || atual.encostado) {
                    ponto = [noSitio[0], noSitio[1] + 0.25, noSitio[2]];
                    atual.encostado = true;
                }
                rumo = u;
                atual.feito = sitio.s;
                feito = sitio.s * atual.comprimento / Math.max(1, atual.acum[atual.acum.length - 1]);
            }
        }
        if (!rumo) {
            // Fora do caminho: virada para o princípio dele, se houver um.
            const alvo = atual ? atual.linha[0] : null;
            const dx = alvo ? alvo[0] - x : 0;
            const dz = alvo ? alvo[2] - z : 0;
            const n = Math.hypot(dx, dz);
            rumo = n > 1 ? [dx / n, dz / n] : frenteDaCamara();
        }
        // Desliza do sítio onde está desenhada para o novo (ver o
        // prerender); a primeira vez, aparece logo lá. Carregar nela põe a
        // câmara a segui-la.
        const alvo = { ponto, rumo };
        if (!voce) {
            voce = fazerMarcador('seta-3d', '', ponto, () => seguir(true));
            Object.assign(voce, { rumo, de: alvo, para: alvo, t0: 0 });
        } else {
            voce.de = { ponto: voce.ponto, rumo: voce.rumo };
            voce.para = alvo;
            voce.t0 = performance.now();
        }
        nomear();
        if (seguindo) irAtrasDaSeta(DESLIZAR_S, true);
        return { longe: false, fora, feito };
    };
    const tirarVoce = () => {
        deixarDeSeguir();
        if (voce) voce.el.remove();
        voce = null;
    };

    // ---- A câmara a seguir a seta ----
    //
    // Como nos mapas de navegação: atrás da seta e acima dela, virada para
    // onde o caminho segue, com a seta no terço de baixo da parte livre do
    // ecrã. A cada sítio novo, a câmara vai atrás dela, ao mesmo tempo que a
    // seta desliza. Larga-a quando a pessoa pega na câmara (ver 'mexeu' em
    // camera-controls.mjs), ou a manda para outro lado (o percurso todo, um
    // passo, a casa); carregar na seta, ou no botão do painel, volta a pô-la
    // a segui-la.
    let seguindo = false;
    const avisar = () => {
        if (opcoes.quandoSeguir) opcoes.quandoSeguir(seguindo);
    };
    const deixarDeSeguir = () => {
        if (!seguindo) return;
        seguindo = false;
        avisar();
    };
    let ouvidos = null;
    const ouvirOsComandos = () => {
        const c = controlos();
        if (!c || ouvidos === c) return;
        ouvidos = c;
        c.on('mexeu', deixarDeSeguir);
    };
    const poseASeguir = (ponto, u) => {
        const z = zonaLivre();
        const th = INCLINACAO_A_SEGUIR * Math.PI / 180;
        // Quanto abaixo do meio do ecrã fica a seta.
        const alfa = Math.atan((z.yMin + (z.yMax - z.yMin) * SETA_NA_VISTA) * z.tanV);
        const h = Math.max(8, Math.min(ALTURA_A_SEGUIR, tecto() - ponto[1]));
        const atras = h / Math.tan(th - alfa);
        let posicao = [ponto[0] - u[0] * atras, ponto[1] + h, ponto[2] - u[1] * atras];
        // E de lado, para a seta ficar ao meio da parte livre (no
        // computador, o painel tapa a esquerda).
        const e = eixos(u, INCLINACAO_A_SEGUIR);
        const fundo = ponto3([ponto[0] - posicao[0], ponto[1] - posicao[1], ponto[2] - posicao[2]], e.frente);
        const lado = (z.xMin + z.xMax) / 2 * z.tanH * fundo;
        posicao = posicao.map((v, i) => v - e.direita[i] * lado);
        posicao[1] = Math.max(posicao[1], chaoEm(posicao[0], posicao[2]) + ALTURA_MINIMA / 2);
        return { posicao, inclinacao: -INCLINACAO_A_SEGUIR, rumo: rumoDe(u[0], u[1]) };
    };
    const irAtrasDaSeta = (duracao, aVelocidadeCerta) => {
        const c = controlos();
        if (!c || typeof c.viajar !== 'function' || !voce) return;
        ouvirOsComandos();
        const { posicao, inclinacao, rumo } = poseASeguir(voce.para.ponto, voce.para.rumo);
        c.viajar(new Vec3(posicao[0], posicao[1], posicao[2]), inclinacao, rumo, duracao, aVelocidadeCerta);
    };
    /**
     * Põe a câmara a seguir a seta de quem anda, ou larga-a.
     *
     * @param {boolean} sim
     */
    const seguir = (sim) => {
        seguindo = !!sim && !!voce;
        avisar();
        if (seguindo) irAtrasDaSeta(DURACAO_DA_VIAGEM, false);
    };

    /**
     * Mostra o percurso até uma casa (ou até ao local marcado): de onde
     * quem vê está, se se souber e for perto; senão, da entrada do bairro
     * mais perto dela. A linha, os marcadores, e a câmara a ir até onde se
     * vê tudo.
     *
     * @param {object} casa - A casa (de rede.json), ou o local marcado
     *     (Rede.destinoNoSitio, com o alfinete já posto: ver `marcarLocal`).
     * @param {object} [como] - `aqui` ({lat, lon}: onde a pessoa está) e
     *     `enquadrar` (se a câmara vai até ao percurso; sim, se não se
     *     disser).
     * @returns {object|null} O percurso: `passos` (as indicações, ver
     *     Rede.indicacoes, cada uma com `desde`), `metros`, `minutos`,
     *     `entrada` (o sítio da entrada, [lat, lon], se começar nela),
     *     `daqui` (se começa onde a pessoa está) e `longe` (se a pessoa
     *     está longe de mais para começar onde está).
     */
    const mostrar = (casa, { aqui = null, enquadrar: mover = true } = {}) => {
        // A vista de antes da pesquisa, para onde se volta no fim.
        if (!atual && !vistaDeAntes) {
            const c = controlos();
            if (c && typeof c.vista === 'function') vistaDeAntes = c.vista();
        }
        // O local marcado acaba a meio de um troço da rede, e não no nó de
        // uma casa.
        const paraOLocal = casa.tipo === 'local';
        const destino = paraOLocal ? casa.naRede : casa.no;
        // Antes de tudo o resto: com uma casa F, o chão de lá é o plano da
        // fotografia, e o percurso assenta nele.
        mostrarLoteF(!paraOLocal && eDoLoteF(casa));
        let origem = null;
        let inicio = null;
        let ligacao = null;
        let longe = false;
        if (aqui) {
            const perto = rede.maisPerto(aqui.lat, aqui.lon);
            if (perto && perto.distancia <= LONGE_DO_BAIRRO_M) {
                origem = { troco: perto.troco, ao: perto.ao };
                inicio = { tipo: 'aqui' };
                if (perto.distancia > FORA_DA_REDE_M) ligacao = [naCena([aqui.lat, aqui.lon]), naCena(perto.ponto)];
            } else {
                longe = true;
            }
        }
        if (!origem) {
            // (Um local marcado numa estrada é a sua própria entrada.)
            const ent = rede.entradaPara(destino);
            if (ent && ent.sitio) origem = { troco: ent.sitio.troco, ao: ent.sitio.ao };
            else if (ent) origem = { no: ent.no };
            else origem = paraOLocal ? { troco: destino.troco, ao: destino.ao } : { no: casa.no };
            inicio = { tipo: 'entrada', rua: ent ? ent.rua : '' };
        }
        const perc = rede.caminho(origem, destino);
        if (!perc) return null;
        const passos = rede.indicacoes(perc, casa, inicio);
        // Onde começa cada passo, em metros desde o princípio.
        let andado = 0;
        for (const p of passos) {
            p.desde = andado;
            if (p.acao !== 'inicio' && p.acao !== 'chegada') andado += p.metros || 0;
        }

        const linha = alisarAltura(alisar(perc.pontos.map(naCena), ALISAR_M).map((q) => noChao(q, ACIMA_DO_CHAO)), ALISAR_M);
        const acum = [0];
        for (let i = 1; i < linha.length; i++) {
            acum.push(acum[i - 1] + Math.hypot(linha[i][0] - linha[i - 1][0], linha[i][2] - linha[i - 1][2]));
        }
        const [cx, cz] = naCena(casa.ponto);
        // Sobre a fotografia do lote F, o número pousa nela, como um
        // alfinete num mapa: de pé por cima de um telhado que ali não existe
        // em 3D, deslizava sobre a fotografia quando a câmara mexia. O local
        // marcado acaba no alfinete, onde ele estiver.
        const telhado = casa.alto != null ? casa.alto + ACIMA_DO_TELHADO
            : loteFAVer ? chaoEm(cx, cz) + ACIMA_DO_CHAO
                : chaoEm(cx, cz) + ACIMA_DO_CHAO_SEM_TELHADO;
        const alvo = paraOLocal && local ? local.ponto.slice() : [cx, telhado, cz];
        // A pontinhos: do fim da linha ao meio da casa (se ela não ficar
        // mesmo ao pé), e de onde a pessoa está até ao caminho (até ela lá
        // chegar).
        const fim = linha[linha.length - 1];
        const ateCasa = Math.hypot(cx - fim[0], cz - fim[2]) > 3 ? [peloChao([fim[0], fim[2]], [cx, cz])] : [];
        const daquiAteAoCaminho = ligacao ? [peloChao(ligacao[0], ligacao[1])] : [];

        const porta = naCena(casa.porta);
        const total = perc.comprimento + Math.hypot(porta[0] - fim[0], porta[1] - fim[2]);
        atual = {
            casa,
            passos,
            linha,
            acum,
            alvo,
            ateCasa,
            daquiAteAoCaminho,
            comprimento: perc.comprimento,
            metros: arredondar(total),
            total,
            minutos: Math.max(1, Math.round(total / METROS_POR_MINUTO)),
            entrada: inicio.tipo === 'entrada' ? perc.pontos[0] : null,
            daqui: inicio.tipo === 'aqui',
            longe,
            // De onde a pessoa está, quando o percurso começa aí: entra no
            // enquadramento.
            aqui: ligacao ? noChao(ligacao[0], 1) : null,
            // Se a fotografia de satélite do lote F está pousada no chão.
            loteF: loteFAVer,
            // Quanto do caminho (alisado) já ficou para trás, e se a seta já
            // está em cima dele.
            feito: 0,
            encostado: !ligacao
        };

        tirarMarcadores();
        if (inicio.tipo === 'entrada') marcadores.entrada = fazerMarcador('inicio-3d', '', linha[0], () => verPasso(passos[0]));
        // O fim de um percurso até ao local marcado é o próprio alfinete.
        if (!paraOLocal) marcadores.casa = fazerMarcador('destino-3d', casa.n, alvo, verCasa);
        nomear();

        if (mover) enquadrar();
        return atual;
    };

    // ---- O local marcado ----
    //
    // Carregar sem largar num sítio do bairro (ver camera-controls.mjs) põe
    // lá um alfinete: o local marcado, de onde se pedem as direções até ele
    // e a ligação para o partilhar (o painel é do index.html, em "O local
    // marcado"). O alfinete fica no sítio que se viu debaixo do dedo — um
    // telhado, a rua — e é o fim do percurso, quando se pedem as direções.
    // Para quem não vê o ecrã é um botão com nome, na fila do Tab enquanto
    // está à vista, como os outros marcadores (ver AGENTS.md).

    /** Faz o alfinete cair no sítio dele (e aparecer, se estava escondido). */
    const deixarCair = () => {
        if (!local) return;
        local.escondido = false;
        local.el.classList.remove('a-cair');
        // (Para a animação começar de novo, o navegador tem de dar pela
        // falta da classe antes de ela voltar.)
        void local.el.offsetWidth;
        local.el.classList.add('a-cair');
    };

    /**
     * Se um sítio fica no bairro em 3D (dentro do chão medido): uma
     * ligação para um sítio de fora não abre o local marcado.
     *
     * @param {number} lat
     * @param {number} lon
     * @returns {boolean}
     */
    const dentroDoBairro = (lat, lon) => {
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
        const [x, z] = naCena([lat, lon]);
        return x >= chao.x0 && x <= chao.x0 + (chao.colunas - 1) * chao.passo &&
            z >= chao.z0 && z <= chao.z0 + (chao.linhas - 1) * chao.passo;
    };

    /**
     * Põe o alfinete num sítio: o que se viu debaixo do dedo (`ponto`, na
     * cena), ou o de uma ligação ou do histórico (`lat`, `lon` e, se se
     * souber, a altura `y`) — sem altura, no chão, até `acertarAAltura`
     * saber o que lá está.
     *
     * @param {object} onde - `ponto` ([x, y, z] na cena), ou `lat`, `lon`
     *     e `y`.
     * @param {object} [como] - `escondido`: o alfinete fica por cair (ver
     *     `deixarCair`); sem isto, cai já.
     * @returns {{lat: number, lon: number, ponto: number[]}} Onde ficou.
     */
    const marcarLocal = ({ ponto = null, lat = 0, lon = 0, y = null }, { escondido = false } = {}) => {
        tirarLocal();
        let sitio = ponto;
        if (sitio) {
            [lat, lon] = naTerra([sitio[0], sitio[2]]);
        } else {
            const [x, z] = naCena([lat, lon]);
            sitio = [x, Number.isFinite(y) ? y : chaoEm(x, z), z];
        }
        local = fazerMarcador('local-3d', '', sitio.slice(), () => {
            if (atual && atual.casa.tipo === 'local') verCasa();
            else if (opcoes.quandoCarregarNoLocal) opcoes.quandoCarregarNoLocal();
        });
        local.rotulo.innerHTML = ALFINETE;
        local.lat = lat;
        local.lon = lon;
        local.escondido = true;
        if (!escondido) deixarCair();
        nomear();
        return { lat, lon, ponto: local.ponto.slice() };
    };

    /** Tira o alfinete. */
    const tirarLocal = () => {
        if (local) local.el.remove();
        local = null;
    };

    /**
     * Uma câmara de onde se vê o sítio de cima, com ele ao meio da parte
     * livre do ecrã (sem o painel e o cabeçalho), virada para onde a câmara
     * já está virada: inclinada `graus` e a `altura` acima dele.
     */
    const vistaPara = (ponto, graus, altura) => {
        const z = zonaLivre();
        const u = frenteDaCamara();
        const th = graus * Math.PI / 180;
        // Quanto abaixo (ou acima) do meio do ecrã fica o meio da parte livre.
        const alfa = Math.atan(((z.yMin + z.yMax) / 2) * z.tanV);
        if (th - alfa < 0.05) return null;
        const atras = altura / Math.tan(th - alfa);
        let posicao = [ponto[0] - u[0] * atras, ponto[1] + altura, ponto[2] - u[1] * atras];
        // E de lado, para ficar ao meio da parte livre (no computador, o
        // painel tapa a esquerda).
        const e = eixos(u, graus);
        const fundo = ponto3([ponto[0] - posicao[0], ponto[1] - posicao[1], ponto[2] - posicao[2]], e.frente);
        const lado = (z.xMin + z.xMax) / 2 * z.tanH * fundo;
        posicao = posicao.map((v, i) => v - e.direita[i] * lado);
        return { posicao, inclinacao: -graus, rumo: rumoDe(u[0], u[1]) };
    };

    /**
     * Leva a câmara a ver o local marcado: de cima, a INCLINACAO_DO_LOCAL e
     * ALTURA_DO_LOCAL acima dele (ou menos, debaixo do tecto), com ele ao
     * meio da parte livre do ecrã. É o que se vê ao abrir uma ligação.
     *
     * @returns {number} Quanto demora a viagem, em segundos.
     */
    const verLocal = () => {
        const c = controlos();
        if (!local || !c || typeof c.viajar !== 'function') return 0;
        deixarDeSeguir();
        const altura = Math.max(ALTURA_MINIMA, Math.min(ALTURA_DO_LOCAL, tecto() - local.ponto[1]));
        const vista = vistaPara(local.ponto, INCLINACAO_DO_LOCAL, altura);
        if (!vista) return 0;
        c.viajar(new Vec3(vista.posicao[0], vista.posicao[1], vista.posicao[2]), vista.inclinacao, vista.rumo, DURACAO_DA_VIAGEM);
        return DURACAO_DA_VIAGEM;
    };

    /**
     * Se o painel do local tapar o alfinete (no telemóvel o painel fica em
     * baixo, e carregou-se lá em baixo), a câmara desliza até ele ficar à
     * vista — à mesma altura e com a mesma inclinação.
     */
    const mostrarLocalSeTapado = () => {
        const c = controlos();
        if (!local || !c || typeof c.vista !== 'function') return;
        prepararEcra();
        const z = zonaLivre();
        const cc = naCamara(local.ponto);
        if (cc[2] > 1) {
            const [sx, sy] = noEcra(cc);
            const nx = sx / ecra.largura * 2 - 1;
            const ny = 1 - sy / ecra.altura * 2;
            if (nx >= z.xMin && nx <= z.xMax && ny >= z.yMin && ny <= z.yMax) return;
        }
        const agora = c.vista();
        const vista = vistaPara(local.ponto, -agora.inclinacao, agora.posicao.y - local.ponto[1]);
        if (!vista || !(agora.posicao.y - local.ponto[1] > 1)) return;
        c.viajar(new Vec3(vista.posicao[0], vista.posicao[1], vista.posicao[2]), vista.inclinacao, vista.rumo, 0.7);
    };

    /**
     * A altura do alfinete de um local que chegou por uma ligação: o
     * endereço só diz a latitude e a longitude, e o alfinete começa no
     * chão. Aqui pergunta-se à placa gráfica o que se vê nesse sítio — um
     * telhado, um muro, a rua —, e o alfinete passa para lá.
     *
     * Um ponto (x, h, z) acima do que lá está fica no ar: a linha da câmara
     * até ele só bate em alguma coisa depois de passar por ele. Abaixo,
     * fica dentro (de uma casa, do chão): a linha bate antes de lá chegar.
     * A altura do que lá está é onde uma coisa passa à outra, e procura-se
     * ao meio, de metade em metade. No fim confere-se que a linha bate
     * mesmo ali: se o que a tapa for outra coisa (uma casa mais alta à
     * frente), o alfinete fica no chão.
     *
     * @returns {Promise<boolean>} Se acertou.
     */
    const acertarAAltura = async () => {
        const c = controlos();
        if (!local || !c || typeof c.lerPonto !== 'function') return false;
        const eu = local;
        const [x, , z] = eu.ponto;
        const chaoAqui = chaoEm(x, z);
        const ler = async (h) => {
            prepararEcra();
            const vista = naCamara([x, h, z]);
            if (vista[2] < 1) return null;
            const [sx, sy] = noEcra(vista);
            if (sx < 0 || sy < 0 || sx > ecra.largura || sy > ecra.altura) return null;
            const q = await c.lerPonto(sx, sy);
            if (!q || eu !== local) return null;
            const em = camara.getPosition();
            const ateAoPonto = Math.hypot(x - em.x, h - em.y, z - em.z);
            const ateAoQueSeVe = Math.hypot(q.x - em.x, q.y - em.y, q.z - em.z);
            return { antes: ateAoQueSeVe < ateAoPonto - 0.15, q };
        };
        let dentro = chaoAqui - 1.5;
        let noAr = chaoAqui + ALTURA_DO_ALFINETE_MAXIMA;
        for (let k = 0; k < 7; k++) {
            const meio = (dentro + noAr) / 2;
            const r = await ler(meio);
            if (!r) return false;
            if (r.antes) dentro = meio;
            else noAr = meio;
        }
        const h = noAr;
        // A conferir: um nada abaixo, a linha tem de bater ali mesmo.
        const r = await ler(h - 0.4);
        if (!r || eu !== local) return false;
        const longe = Math.hypot(r.q.x - x, r.q.y - h, r.q.z - z);
        if (longe > 1.6) return false;
        eu.ponto = [x, Math.max(chaoAqui, h), z];
        return true;
    };

    /**
     * Abre o local de uma ligação: a câmara vai vê-lo, a altura do alfinete
     * acerta-se ao que lá está, e o alfinete cai.
     *
     * @param {number} lat
     * @param {number} lon
     * @param {(ponto: number[]) => void} [quandoCair] - Chamada quando o
     *     alfinete cai, com o sítio onde ficou.
     * @returns {{lat: number, lon: number, ponto: number[]}} Onde ficou (até
     *     cair, no chão).
     */
    const abrirLocal = (lat, lon, quandoCair) => {
        const onde = marcarLocal({ lat, lon }, { escondido: true });
        const eu = local;
        const demora = verLocal();
        // Depois de a câmara chegar (e de o bairro ter tempo de se pôr
        // nítido à volta do sítio), acerta-se a altura; cai, acertada ou
        // não — e cai de certeza, mesmo que a placa gráfica não responda.
        setTimeout(() => {
            if (eu !== local) return;
            let caiu = false;
            const cair = () => {
                if (caiu || eu !== local) return;
                caiu = true;
                deixarCair();
                if (quandoCair) quandoCair(eu.ponto.slice());
            };
            acertarAAltura().then(cair, cair);
            setTimeout(cair, 2500);
        }, (demora + 0.6) * 1000);
        return onde;
    };

    /** Tira o percurso e os seus marcadores. */
    const limpar = () => {
        // O tecto alto (se o percurso precisou dele) vai descendo atrás da
        // câmara até ao de sempre.
        const c = controlos();
        if (c && typeof c.soltarOTecto === 'function') c.soltarOTecto();
        tirarMarcadores();
        mostrarLoteF(false);
        atual = null;
        vistaDeAntes = null;
        for (const qual of Object.keys(tracos)) escrever(qual, '');
        // O alfinete do local marcado fica (o painel dele volta): deixa de
        // ser o fim de um percurso.
        nomear();
    };

    /** Tira o percurso e leva a câmara de volta a onde estava antes dele. */
    const voltar = () => {
        const vista = vistaDeAntes;
        deixarDeSeguir();
        limpar();
        const c = controlos();
        // Devagar perto do chão, mais depressa lá em cima, e sem a pressa a meio:
        // a volta é das viagens grandes, e a correr o bairro via-se torto até a
        // ordem das manchas a apanhar (ver `suave` em camera-controls.mjs).
        if (vista && c && typeof c.viajar === 'function') c.viajar(vista.posicao, vista.inclinacao, vista.rumo, DURACAO_DA_VIAGEM, false, true);
    };

    return {
        mostrar, limpar, voltar, enquadrar, verPasso, mostrarVoce, tirarVoce, seguir,
        aSeguir: () => seguindo, mudarLingua: nomear, atual: () => atual,
        // O local marcado.
        marcarLocal, tirarLocal, abrirLocal, verLocal, mostrarLocalSeTapado, dentroDoBairro,
        local: () => (local ? { lat: local.lat, lon: local.lon, ponto: local.ponto.slice(), el: local.el } : null)
    };
}
