/**
 * Onde vivem os vídeos e que versões existem de cada um.
 *
 * Todos os vídeos estão guardados na nuvem (Cloudflare R2), cada um em
 * várias resoluções. Este ficheiro é a única lista dessas versões: tanto o
 * player das entrevistas como o player das rotas vão buscar aqui os
 * endereços, para não haver duas listas a dizer coisas diferentes.
 */

const BASE = 'https://pub-0a409b596f304409941ca1f88f3b593b.r2.dev/';

// As versões de quase todos os vídeos foram refeitas em Novembro de 2026,
// com uma imagem-chave a cada 2 segundos e o índice no princípio do
// ficheiro, para a troca de qualidade se fazer num instante (ver
// `qualidade-video.mjs`). Estão numa pasta própria da nuvem, ao lado das
// antigas, e não no lugar delas: a nuvem não avisa os navegadores de que um
// ficheiro mudou, e quem tivesse guardado bocados de uma versão antiga podia
// juntá-los aos da nova e ficar com o filme estragado a meio. Com outro
// endereço, isso não pode acontecer. A Luna e a Helena já tinham sido
// feitas assim e ficaram onde estavam; os originais também.
const PASTA_DAS_VERSOES = 'versoes-2026-11/';
const NA_PASTA_DAS_VERSOES = [
    'Dulce', 'Sofia', 'Frei', 'Edson', 'Edmilson', 'Carlos',
    'Esvarena - 360 - A', 'Esvarena - 360 - B', 'Esvarena - 360 - C'
];

// As versões feitas a partir do original, da mais nítida para a mais leve.
// É por esta ordem que aparecem no menu, logo a seguir ao original.
export const RESOLUCOES = ['1440p', '1080p', '720p', '480p'];

// Rótulo do ficheiro original de cada vídeo, tal como saiu da montagem.
//
// As entrevistas foram filmadas em 4K (3840 x 2160), por isso o 2160p diz
// tudo. As rotas são 8K e muito mais largas — a imagem dá a volta
// toda ao observador — e como os números terminados em "p" só contam as
// linhas, ficariam a esconder metade da história. Nessas, o rótulo diz
// quantos pontos tem na horizontal.
const ROTULO_ORIGINAL = '2160p';
const ROTULO_ORIGINAL_360 = '8K (7680 px)';
export const VIDEOS_360 = ['Esvarena - 360 - A', 'Esvarena - 360 - B', 'Esvarena - 360 - C'];

/**
 * Como se chama a versão original de um vídeo no menu de qualidade.
 *
 * @param {string} nome - Nome do vídeo.
 * @returns {string} O rótulo a mostrar.
 */
export function rotuloOriginal(nome) {
    return VIDEOS_360.includes(nome) ? ROTULO_ORIGINAL_360 : ROTULO_ORIGINAL;
}

/**
 * Se um vídeo é uma rota (uma imagem que dá a volta ao observador).
 *
 * @param {string} nome - Nome do vídeo.
 * @returns {boolean} Verdadeiro nas rotas.
 */
export function e360(nome) {
    return VIDEOS_360.includes(nome);
}

/**
 * Se um rótulo corresponde à versão original de um vídeo.
 *
 * @param {string} nome - Nome do vídeo.
 * @param {string} resolucao - O rótulo a testar.
 * @returns {boolean} Verdadeiro se for o original.
 */
export function eOriginal(nome, resolucao) {
    return resolucao === rotuloOriginal(nome);
}

// Quantas linhas tem cada versão. É por aqui que se sabe se uma versão é
// mais nítida do que o ecrã consegue mostrar — nesse caso só gastaria
// dados sem se ver diferença.
const ALTURAS = { '1440p': 1440, '1080p': 1080, '720p': 720, '480p': 480 };

/**
 * Quantas linhas tem uma versão de um vídeo.
 *
 * @param {string} nome - Nome do vídeo.
 * @param {string} resolucao - Rótulo da versão.
 * @returns {number} Altura em pontos.
 */
export function alturaDe(nome, resolucao) {
    if (eOriginal(nome, resolucao)) return e360(nome) ? 3840 : 2160;
    return ALTURAS[resolucao] || 0;
}

// Quantos megabits por segundo é preciso conseguir descarregar para cada
// versão correr sem parar — os da Luna, da Helena e da rota A, que eram as
// versões mais pesadas quando esta tabela se fez. As rotas pesam bastante
// mais porque a imagem cobre tudo à volta.
//
// Isto é só a primeira ideia, para a escolha do primeiro instante: logo a
// seguir, o player pergunta à nuvem o tamanho de cada ficheiro e passa a
// contar com o peso verdadeiro de cada um (ver `qualidade-video.mjs`). E
// os ficheiros não pesam todos o mesmo: o 1440p da Dulce pesa 4,2 Mbps, o do
// Edson 14,9. Os testemunhos refeitos em Novembro de 2026 pesam mais do que
// os de antes (uma imagem-chave a cada 2 segundos custa muito numa
// entrevista quase parada, e manteve-se a nitidez de antes): o 1080p da
// Sofia, o mais pesado, passou de 1,6 para 2,6 Mbps.
const DEBITOS = {
    entrevista: { '480p': 0.4, '720p': 0.85, '1080p': 1.95, '1440p': 8.2, original: 48 },
    rota360: { '480p': 0.85, '720p': 2.3, '1080p': 6.6, '1440p': 18.9, original: 46 }
};

/**
 * Quanto pesa, por segundo, uma versão de um vídeo.
 *
 * @param {string} nome - Nome do vídeo.
 * @param {string} resolucao - Rótulo da versão.
 * @returns {number} Megabits por segundo.
 */
export function debitoDe(nome, resolucao) {
    const tabela = e360(nome) ? DEBITOS.rota360 : DEBITOS.entrevista;
    return eOriginal(nome, resolucao) ? tabela.original : (tabela[resolucao] || 0);
}

// Versões que não se podem usar: ou ainda não foram carregadas para a
// nuvem, ou estão lá mas estragadas. Enquanto estiverem aqui não aparecem
// no menu nem são escolhidas sozinhas — assim ninguém apanha uma
// qualidade que depois não abre ou que acaba a meio.
//
// (As versões 1440p e 720p da rota C, que tinham saído da conversão
// cortadas aos 2:08, estiveram aqui até serem refeitas inteiras a partir do
// original, em Novembro de 2026.)
const POR_CARREGAR = {};

/**
 * As resoluções que existem mesmo de um vídeo.
 *
 * @param {string} nome - Nome do vídeo, sem resolução nem extensão.
 * @returns {string[]} Resoluções disponíveis, da mais nítida para a mais leve.
 */
export function resolucoesDe(nome) {
    const emFalta = POR_CARREGAR[nome] || [];
    return [rotuloOriginal(nome)].concat(RESOLUCOES.filter(r => !emFalta.includes(r)));
}

/**
 * O endereço de uma versão de um vídeo.
 *
 * @param {string} nome - Nome do vídeo.
 * @param {string} resolucao - Por exemplo '1080p'.
 * @returns {string} Endereço completo.
 */
export function enderecoDe(nome, resolucao) {
    const original = resolucao === rotuloOriginal(nome);
    const ficheiro = original ? `${nome}.mp4` : `${nome}_${resolucao}.mp4`;
    const pasta = !original && NA_PASTA_DAS_VERSOES.includes(nome) ? PASTA_DAS_VERSOES : '';
    return BASE + pasta + encodeURIComponent(ficheiro);
}

// Para onde cada rota olha ao começar — a volta (yaw) e a inclinação
// (pitch), em graus, medidos na fotografia do primeiro instante de cada
// rota (public/previas/). É daqui que o player parte, é para aqui que o
// botão de endireitar volta, e é assim que as janelas dos lados mostram a
// rota vizinha.
//
// Nas três, a vista neutra está apontada à cara da Esvarena, que é quem
// leva quem vê pelo bairro: ao abrir a rota, na janela do lado e sempre
// que se carrega em endireitar, é para ela que se olha. Quem mexer nestes
// números volte a medi-los na mesma fotografia — a cara ao meio da vista
// (ver AGENTS.md).
//
// A inclinação é zero nas três: a vista abre direita, no horizonte, com a
// cara dela ao meio na horizontal. O seguimento da cara no player também
// só vira para os lados (ver "Duas mãos na câmara", em video360.html), e
// a abertura e a janela do lado têm de bater com ele.
const OLHAR_INICIAL = {
    'Esvarena - 360 - A': { yaw: 76.3, pitch: 0 },
    'Esvarena - 360 - B': { yaw: 66.7, pitch: 0 },
    'Esvarena - 360 - C': { yaw: 77.7, pitch: 0 }
};

// A abertura da câmara com que uma rota se começa a ver, em graus.
export const ABERTURA_INICIAL = 80;

/**
 * Para onde uma rota olha ao começar.
 *
 * @param {string} nome - Nome do vídeo.
 * @returns {{yaw: number, pitch: number}} Volta e inclinação, em graus.
 */
export function olharInicialDe(nome) {
    return OLHAR_INICIAL[nome] || { yaw: 0, pitch: 0 };
}

// Onde está a pessoa em cada testemunho, na largura do plano 16:9 (de 0,
// borda esquerda, a 1, borda direita), medido nos próprios vídeos. No
// recorte vertical em telemóveis ao alto, o leitor enquadra a imagem à
// volta deste ponto em vez do meio do plano — onde algumas pessoas ficariam
// cortadas de lado.
const ENQUADRAMENTO_VERTICAL = {
    Dulce: 0.34,
    Luna: 0.35,
    Sofia: 0.65,
    Frei: 0.57,
    Edson: 0.55,
    Edmilson: 0.66,
    Carlos: 0.45,
    Helena: 0.33
};

/**
 * O centro horizontal onde está a pessoa num testemunho (0..1), para o
 * recorte vertical em telemóveis.
 *
 * @param {string} nome - Nome do vídeo.
 * @returns {number} Fração horizontal (0,5 por omissão).
 */
export function enquadramentoDe(nome) {
    return typeof ENQUADRAMENTO_VERTICAL[nome] === 'number' ? ENQUADRAMENTO_VERTICAL[nome] : 0.5;
}

/**
 * A imagem do primeiro instante de uma rota: a fotografia inteira,
 * a dar a volta toda (equirectangular), guardada no próprio site. É o
 * que o player mostra antes de o filme andar, e o que as janelas dos
 * lados mostram da rota vizinha.
 *
 * @param {string} nome - Nome do vídeo.
 * @returns {string} Endereço da imagem.
 */
export function previaDe(nome) {
    return '/previas/' + encodeURIComponent(nome) + '.jpg';
}

/**
 * Todas as versões de um vídeo, prontas a dar ao player.
 *
 * @param {string} nome - Nome do vídeo.
 * @returns {Object<string, string>} Resolução → endereço.
 */
export function fontesDeVideo(nome) {
    const fontes = {};
    resolucoesDe(nome).forEach((r) => {
        fontes[r] = enderecoDe(nome, r);
    });
    return fontes;
}
