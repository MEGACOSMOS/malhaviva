/**
 * A viagem suave da câmara: devagar perto do chão, mais depressa lá em cima,
 * e sem a pressa a meio.
 *
 * Usam-na as duas câmaras (camera-controls.mjs e camera-controls-classico.mjs)
 * quando a navegação pede `viajar(..., suave)` — a volta do percurso de uma
 * casa à vista de antes.
 *
 * Porquê: a ordem em que as manchas do bairro se desenham é refeita à parte
 * e chega umas imagens atrasada. Na viagem de sempre (a curva cúbica, em 1,8
 * segundos), a volta do percurso passava dos 150 m/s a meio, e a ordem à
 * vista chegava a ser a de um sítio 12 m atrás da câmara: o bairro via-se
 * esborratado e torto até ela a apanhar. O atraso, em metros, cresce com a
 * velocidade; o que se nota cresce com a velocidade a dividir pela distância
 * ao que se vê. Andar a um ritmo proporcional à altura é o que mantém isso
 * pequeno e igual do princípio ao fim — e é também o que parece calmo.
 *
 * Nada disto muda a maneira de desenhar o bairro: só o caminho e o relógio
 * da câmara.
 */

// A câmara nunca anda mais do que RITMO vezes a altura a que vai por
// segundo, nem roda mais do que GIRO graus por segundo; para isso demora o
// que for preciso, até MAXIMA segundos. A altura conta-se a partir do chão,
// e nunca é menos de ALTURA_MINIMA metros.
const RITMO = 2.2;
const GIRO = 60;
const MAXIMA = 3.5;
const ALTURA_MINIMA = 4;

/**
 * A curva do seno: começa devagar, anda, e acaba devagar, e no meio vai a
 * π/2 vezes a média (a cúbica vai a 3 vezes).
 *
 * @param {number} t - De zero a um.
 * @returns {number} De zero a um.
 */
const seno = t => (1 - Math.cos(Math.PI * t)) / 2;

/**
 * Quanto deve demorar a viagem, e as alturas por onde vai.
 *
 * @param {object} de - Onde a câmara está ({x, y, z}).
 * @param {object} para - Para onde vai ({x, y, z}).
 * @param {number} giro - O maior ângulo que tem de rodar, em graus (o da
 *     inclinação ou o do rumo).
 * @param {number} chao - A altura do chão, no sistema do mapa.
 * @param {number} duracao - O mínimo que demora, em segundos.
 * @returns {{duracao: number, alturas: ({h0: number, h1: number}|null)}} A
 *     duração; e as alturas acima do chão ao partir e ao chegar, se mudarem
 *     (sem mudar, o caminho anda por igual).
 */
export function prepararViagemSuave(de, para, giro, chao, duracao) {
    const h0 = Math.max(ALTURA_MINIMA, de.y - chao);
    const h1 = Math.max(ALTURA_MINIMA, para.y - chao);
    const razao = Math.log(h1 / h0);
    const comprimento = Math.hypot(para.x - de.x, para.y - de.y, para.z - de.z);
    // Quantas "alturas" se percorrem, ao todo, a andar ao ritmo da altura:
    // com a altura a mudar em linha recta pelo caminho, é o comprimento
    // vezes ln(h1/h0)/(h1−h0); sem mudar, o comprimento a dividir pela altura.
    const alturas = Math.abs(razao) > 0.01 ?
        comprimento * Math.abs(razao) / Math.abs(h1 - h0) :
        comprimento / h0;
    const precisa = Math.max(alturas * Math.PI / 2 / RITMO, Math.abs(giro) * Math.PI / 2 / GIRO);
    return {
        duracao: Math.max(duracao, Math.min(MAXIMA, precisa)),
        alturas: Math.abs(razao) > 0.01 ? { h0, h1 } : null
    };
}

/**
 * Onde vai a viagem suave a meio.
 *
 * @param {number} t - O relógio da viagem, de zero a um.
 * @param {({h0: number, h1: number}|null)} alturas - As de
 *     `prepararViagemSuave`.
 * @returns {{k: number, f: number}} `k`, quanto se rodou (de zero a um);
 *     `f`, quanto se andou do caminho (de zero a um). A altura muda em
 *     progressão geométrica — cada instante sobe ou desce a mesma fracção
 *     da altura a que se vai — e o caminho, sempre a direito, acompanha-a.
 */
export function pontoDaViagemSuave(t, alturas) {
    const k = seno(t);
    if (!alturas) return { k, f: k };
    const { h0, h1 } = alturas;
    return { k, f: (h0 * Math.pow(h1 / h0, k) - h0) / (h1 - h0) };
}
