/**
 * A vida no bairro: carros e pessoas a andar pelas ruas.
 *
 * Os carros são carros do próprio bairro: os 28 que ficaram mais bem
 * feitos no voo do drone, recortados das manchas (scripts/vida/carros.py).
 * A cada poucos segundos entra um por uma das estradas à beira do bairro,
 * passa pelas ruas largas de dentro e sai por outra estrada; ou só passa
 * pela estrada; e entram também pelas ruas estreitas e becos de dentro do
 * bairro onde cabe um carro, devagar. Andam muitos ao mesmo tempo, cada um
 * ao seu ritmo (uns mais depressa, outros mais devagar), por caminhos
 * escolhidos à sorte; quem tem outro carro à frente trava, e a rotunda só
 * se faz num sentido, o contrário ao dos ponteiros do relógio. Ao abrir, já
 * há carros a meio do caminho, que aparecem esbatendo-se.
 *
 * As pessoas são bonecos muito simples (cabeça, tronco, braços e pernas,
 * de cores lisas), a andar a pé pelas ruas e pelos becos, cada uma ao seu
 * passo, às vezes paradas um bocado. Aparecem mais perto de onde se está a
 * olhar, e desvanecem-se quando acabam o caminho, para nascer outra noutro
 * sítio.
 *
 * Por onde andam vem em vida/vida.json (scripts/vida/caminhos.py): as duas
 * redes, com o chão a cada metro. Os carros andam pela direita, mais
 * devagar nas curvas; as pessoas, cada uma no seu lado da rua.
 *
 * Os carros aparecem e somem desvanecendo-se (a opacidade das manchas, na
 * passagem delas para o motor, ver `aOpacidade`); as pessoas em pontinhos
 * (como os prédios à volta, ver edificios.mjs). As pessoas são desenhadas
 * numa camada logo a seguir ao céu, como a malha do bairro: antes dele,
 * o fundo chato da cúpula tapava-as.
 */
import {
    Asset, Color, Entity, Layer, Mesh, MeshInstance, Quat, StandardMaterial, Vec3,
    CapsuleGeometry, SphereGeometry, DITHER_BAYER8
} from 'playcanvas';

const FICHEIRO = '/vida/vida.json';
const USO_CARRO = 1;
const USO_PESSOA = 2;
// Uma estrada (as de fora do bairro vêm com esta largura de faz-de-conta).
const LARGURA_DA_ESTRADA = 7;

// ---- Os carros ----
// Quantos ao mesmo tempo, no máximo, em cada modo.
const CARROS_AO_MESMO_TEMPO = { high: 32, med: 26, low: 14, poupanca: 6 };
// Quantos já estão na rua quando a vida começa (uma parte do máximo).
const LOGO_DE_INICIO = 0.7;
// Quanto tempo até ao primeiro, e entre um e o seguinte, em segundos.
const PRIMEIRO_CARRO = [0.5, 1.5];
const ENTRE_CARROS = [0.3, 1.5];
// Cada carro existe em tantas cópias quantas precisar para haver, com este
// máximo, sempre por onde escolher (ver a garagem).
const FOLGA_NA_GARAGEM = 1.3;
// Com menos carros na rua do que esta parte do máximo, nascem também a meio
// das ruas, onde a câmara não vê.
const FORA_DA_VISTA_ABAIXO_DE = 0.85;
// Um carro não volta antes de passarem estes outros.
const SEM_REPETIR = 14;
// Um carro não entra se já houver outro a menos disto da entrada (metros).
const ENTRADA_LIVRE = 14;
// Com outro carro à frente: até onde se olha (metros, mais o que se anda em
// 1,4 s), a que distância se pára atrás dele, e a travagem forte (m/s²).
const OLHAR_EM_FRENTE = 5;
const PARA_ATRAS = 7;
const TRAVA_A_FUNDO = 6;
// Parado mais do que isto (s) à espera de outro num cruzamento, passa a ter
// a prioridade durante 3 s (quando três se esperam uns aos outros em roda,
// ninguém fica lá para sempre).
const ESPERA_MAXIMA = 5;
// Quantos segundos à frente se vê onde os caminhos de dois carros se
// encontram (de PASSO_PREVER em PASSO_PREVER metros), e quanto antes desse
// sítio pára quem cede. Cede quem vem da via menor (rotunda > estrada > rua >
// rua estreita); entre iguais, quem lá chega depois.
const PREVER = 3;
const PASSO_PREVER = 1.5;
const CEDE_ANTES = 5.5;
// Numa rua mais estreita do que isto (metros) não se cruzam dois carros: o
// primeiro a chegar fica com ela (com as estreitas seguidas a seguir) e quem
// vem ao contrário espera à entrada, VEZ_PARA_ANTES metros antes. Pede-se a
// vez a VEZ_PEDE_A metros e larga-se VEZ_LARGA_DEPOIS depois do fim. Quem
// espera a vez mais do que VEZ_DESISTE segundos vai-se embora, esbatendo-se,
// quando a câmara não o vê (ou, vendo, ao fim de VEZ_DESISTE_A_VISTA).
const UMA_SO_FAIXA = 4.5;
const VEZ_PEDE_A = 15;
const VEZ_PARA_ANTES = 5;
const VEZ_LARGA_DEPOIS = 2.5;
const VEZ_DESISTE = 14;
const VEZ_DESISTE_A_VISTA = 45;
// De cada dez, quantos entram nas ruas do bairro (os outros só passam na estrada).
const PELO_BAIRRO = 0.85;
// Velocidades (m/s): na estrada, numa rua larga do bairro (as vermelhas do
// mapa), numa rua estreita ou beco (as verdes), e o que se aguenta numa curva
// (aceleração de lado, m/s²); e o que se acelera e trava (m/s²).
const NA_ESTRADA = 11;
const NA_RUA = 5;
const NA_VIELA = 2.6;
const LARGURA_DA_RUA = 3.4;
const DE_LADO = 1.8;
// O ritmo de cada carro: as velocidades dele são as de cima vezes um número
// à sorte entre estes.
const RITMO = [0.7, 1.3];
const ACELERA = 1.6;
const TRAVA = 2.4;
// Pela direita: o meio do carro fica este tanto à direita do meio da rua (a
// estrada); numa rua do bairro, o que a largura deixar, até RUA_DIREITA_MAX.
const NA_ESTRADA_DIREITA = 1.7;
const RUA_DIREITA_MAX = 1.2;
// Quanto se alisa a linha do caminho (metros): pouco, para ir pelas linhas.
const ALISAR_CAMINHO = 1.5;
// Aparecer e sumir, em metros do princípio e do fim do caminho.
const CARRO_DESVANECE = 10;

// ---- As pessoas ----
const PESSOAS = { high: 22, med: 18, low: 12, poupanca: 6 };
// Quantos metros anda cada uma antes de sumir, e a pausa até nascer outra.
const CAMINHO_A_PE = [50, 220];
const PAUSA_A_PE = [1, 6];
// Perto de onde se olha (metros), e quantas nascem lá.
const PERTO_DO_OLHAR = 150;
const NASCEM_PERTO = 0.65;
// Mais longe do que isto da câmara, uma pessoa não se desenha (é um ponto).
const LONGE_DE_MAIS = 320;
// Aparecer e sumir, em segundos.
const PESSOA_DESVANECE = 0.9;

// Cores lisas, um nada apagadas, para não gritarem ao lado das manchas.
const PELES = ['#f0c8a0', '#d9a77a', '#b87d52', '#8c5a3a', '#5e3b26', '#4a2e1f'];
const CAMISOLAS = ['#c0473f', '#3f74b5', '#e3b93c', '#3f9a5c', '#e8e4dc', '#2f3842', '#d9783a',
    '#7d5a9c', '#e3a3a8', '#5aa6a6', '#8a8f96', '#f2f2ee'];
const CALCAS = ['#2b3444', '#1d1d20', '#5b6470', '#3d5a85', '#6b5035', '#9a9aa0', '#40403c'];

const sorte = (a, b) => a + Math.random() * (b - a);
const escolher = (lista) => lista[Math.floor(Math.random() * lista.length)];

/**
 * Liga a vida no bairro.
 *
 * @param {object} app - A aplicação 3D.
 * @param {object} opcoes
 * @param {boolean} opcoes.ligado - Se começa ligada.
 * @param {string} opcoes.modo - 'high', 'med' ou 'low'.
 * @param {boolean} [opcoes.poupanca] - O modo de poupança da placa gráfica.
 * @param {string|null} [opcoes.marca] - A marca que as manchas dos carros
 *     levam no azul (ver `marcaDaVida` em bairro-malha.mjs).
 * @returns {{ligado: function(boolean): void, aVista: function(): number}}
 */
export function ligarVida(app, opcoes) {
    let ligado = !!opcoes.ligado;
    let dados = null;
    let aPedir = null;
    const camara = app.root.findByName('camera');
    const raiz = new Entity('vida');
    app.root.addChild(raiz);
    raiz.enabled = ligado;

    const carros = [];
    const pessoas = [];
    let proximoCarro = sorte(...PRIMEIRO_CARRO);
    const ultimosCarros = [];
    const quantasPessoas = opcoes.poupanca ? PESSOAS.poupanca : (PESSOAS[opcoes.modo] || PESSOAS.med);
    const maxCarros = opcoes.poupanca ? CARROS_AO_MESMO_TEMPO.poupanca
        : (CARROS_AO_MESMO_TEMPO[opcoes.modo] || CARROS_AO_MESMO_TEMPO.med);

    function trazer() {
        if (aPedir) return aPedir;
        aPedir = fetch(FICHEIRO)
            .then((r) => (r.ok ? r.json() : Promise.reject(new Error(FICHEIRO + ' ' + r.status))))
            .then((d) => { dados = prepararRedes(d); encherAGaragem(); })
            .catch((e) => { console.warn('A vida no bairro não chegou:', e); });
        return aPedir;
    }
    if (ligado) trazer();

    const camada = criarCamada(app);
    const boneco = criarBoneco(app, camada);

    app.on('update', (dt) => {
        if (!ligado || !dados || !camara) return;
        dt = Math.min(dt, 0.1);
        agora += dt;
        // Os carros
        for (const c of carros) prever(c);
        for (const c of carros) olharEmFrente(c, dt);
        cruzamentos();
        for (let i = carros.length - 1; i >= 0; i--) {
            if (!andarCarro(carros[i], dt)) {
                arrumar(carros[i]);
                carros.splice(i, 1);
            }
        }
        proximoCarro -= dt;
        if (proximoCarro <= 0) {
            proximoCarro = sorte(...ENTRE_CARROS);
            if (carros.length < maxCarros) {
                // Pelas portas; e, se faltarem muitos, também a meio de uma
                // rua, fora da vista (as portas são poucas, e não chegam).
                novoCarro();
                if (carros.length < maxCarros * FORA_DA_VISTA_ABAIXO_DE) novoCarro('escondido');
            } else proximoCarro = Math.min(proximoCarro, 1.5);
        }
        // As pessoas
        const olhar = ondeSeOlha();
        for (const p of pessoas) andarPessoa(p, dt, olhar);
        while (pessoas.length < quantasPessoas) pessoas.push(novaPessoa(olhar, true));
    });

    // ---- As redes ----
    function prepararRedes(d) {
        const arestas = d.arestas.map(([a, b, uso, largura, pts, sentido = 0], i) => {
            const n = pts.length / 3;
            const xyz = new Float32Array(pts);
            let comprimento = 0;
            for (let k = 1; k < n; k++) {
                comprimento += Math.hypot(xyz[3 * k] - xyz[3 * k - 3], xyz[3 * k + 2] - xyz[3 * k - 1]);
            }
            const umaSo = !sentido && largura < UMA_SO_FAIXA;
            return { i, a, b, uso, largura, xyz, n, comprimento, sentido, umaSo };
        });
        // Os carros respeitam o sentido único das rotundas (nas ruas onde só
        // cabe um, ver UMA_SO_FAIXA). As pessoas andam como querem.
        const vizinhos = (uso) => {
            const v = d.nos.map(() => []);
            for (const e of arestas) {
                if (!(e.uso & uso)) continue;
                const unico = uso !== USO_CARRO ? 0 : e.sentido;
                if (unico >= 0) v[e.a].push({ e, de: e.a, para: e.b });
                if (unico <= 0) v[e.b].push({ e, de: e.b, para: e.a });
            }
            return v;
        };
        const deCarro = arestas.filter((e) => e.uso & USO_CARRO);
        const deAPe = arestas.filter((e) => e.uso & USO_PESSOA);
        return {
            nos: d.nos,
            portas: d.portas,
            carros: d.carros,
            arestas,
            viaCarro: vizinhos(USO_CARRO),
            viaAPe: vizinhos(USO_PESSOA),
            ruasDoBairro: deCarro.filter((e) => e.largura < LARGURA_DA_ESTRADA),
            deAPe,
            totalAPe: deAPe.reduce((s, e) => s + e.comprimento, 0)
        };
    }

    // O caminho mais curto entre dois nós (Dijkstra; a rede é pequena).
    function maisCurto(viz, de, para, proibida) {
        const n = viz.length;
        const dist = new Float64Array(n).fill(Infinity);
        const veio = new Array(n).fill(null);
        const feito = new Uint8Array(n);
        dist[de] = 0;
        for (;;) {
            let u = -1;
            let melhor = Infinity;
            for (let k = 0; k < n; k++) if (!feito[k] && dist[k] < melhor) { melhor = dist[k]; u = k; }
            if (u < 0 || u === para) break;
            feito[u] = 1;
            for (const p of viz[u]) {
                if (p.e === proibida) continue;
                const nd = dist[u] + p.e.comprimento;
                if (nd < dist[p.para]) { dist[p.para] = nd; veio[p.para] = p; }
            }
        }
        if (!isFinite(dist[para])) return null;
        const passos = [];
        for (let k = para; k !== de; k = veio[k].de) passos.unshift(veio[k]);
        return passos;
    }

    // ---- O caminho, já pronto a andar ----
    /**
     * Junta os troços de um caminho numa linha só, posta de lado (`aoLado`
     * dá, para cada troço, quantos metros à direita do meio dele), alisada,
     * com um ponto a cada meio metro.
     */
    function linhaDoCaminho(passos, aoLado, alisarXZ, alisarY) {
        const xs = [];
        const ys = [];
        const zs = [];
        const lado = [];
        for (const p of passos) {
            const { xyz, n } = p.e;
            const desvio = aoLado(p.e);
            const ordem = p.de === p.e.a ? [...Array(n).keys()] : [...Array(n).keys()].reverse();
            ordem.forEach((k, j) => {
                if (xs.length && j === 0) return; // o nó já lá está
                xs.push(xyz[3 * k]);
                ys.push(xyz[3 * k + 1]);
                zs.push(xyz[3 * k + 2]);
                lado.push(desvio);
            });
        }
        // De lado: à direita de quem vai.
        const m = xs.length;
        const px = new Float64Array(m);
        const pz = new Float64Array(m);
        for (let k = 0; k < m; k++) {
            const a = Math.max(0, k - 2);
            const b = Math.min(m - 1, k + 2);
            let dx = xs[b] - xs[a];
            let dz = zs[b] - zs[a];
            const l = Math.hypot(dx, dz) || 1;
            dx /= l;
            dz /= l;
            px[k] = xs[k] - dz * lado[k];
            pz[k] = zs[k] + dx * lado[k];
        }
        // Meio em meio metro, e alisado.
        const acum = [0];
        for (let k = 1; k < m; k++) acum.push(acum[k - 1] + Math.hypot(px[k] - px[k - 1], pz[k] - pz[k - 1]));
        const total = acum[m - 1];
        const passo = 0.5;
        const n = Math.max(2, Math.round(total / passo) + 1);
        const rx = new Float64Array(n);
        const ry = new Float64Array(n);
        const rz = new Float64Array(n);
        for (let j = 0, k = 1; j < n; j++) {
            const s = total * j / (n - 1);
            while (k < m - 1 && acum[k] < s) k++;
            const L = acum[k] - acum[k - 1];
            const u = L ? (s - acum[k - 1]) / L : 0;
            rx[j] = px[k - 1] + (px[k] - px[k - 1]) * u;
            ry[j] = ys[k - 1] + (ys[k] - ys[k - 1]) * u;
            rz[j] = pz[k - 1] + (pz[k] - pz[k - 1]) * u;
        }
        const x = alisar(rx, alisarXZ / passo);
        const z = alisar(rz, alisarXZ / passo);
        const y = alisar(ry, alisarY / passo);
        const s = new Float64Array(n);
        for (let j = 1; j < n; j++) s[j] = s[j - 1] + Math.hypot(x[j] - x[j - 1], z[j] - z[j - 1]);
        return { x, y, z, s, n, total: s[n - 1] };
    }

    // Um ponto da linha a `d` metros do princípio: posição e rumo.
    function naLinha(l, d, out) {
        d = Math.min(Math.max(d, 0), l.total);
        let k = Math.min(l.n - 2, Math.floor(d / l.total * (l.n - 1)));
        while (k > 0 && l.s[k] > d) k--;
        while (k < l.n - 2 && l.s[k + 1] < d) k++;
        const L = l.s[k + 1] - l.s[k];
        const u = L ? (d - l.s[k]) / L : 0;
        out.x = l.x[k] + (l.x[k + 1] - l.x[k]) * u;
        out.y = l.y[k] + (l.y[k + 1] - l.y[k]) * u;
        out.z = l.z[k] + (l.z[k + 1] - l.z[k]) * u;
        out.k = k;
        return out;
    }

    // ---- Os carros ----
    /**
     * A garagem: os carros todos, já com as manchas no motor, à espera
     * debaixo do bairro e invisíveis. Ficam lá sempre, e o que entra na rua é
     * um deles a ser mudado de sítio: acrescentar ou tirar umas manchas ao
     * motor obriga-o a refazer a lista de todas as do bairro (um soluço), e
     * assim isso acontece uma vez só, quando chegam todos juntos.
     */
    const garagem = new Map();
    const NA_GARAGEM = new Vec3(0, -80, 0);
    function encherAGaragem() {
        const pedidos = dados.carros.map((info) => new Promise((resolve) => {
            const asset = new Asset('vida-carro-' + info.nome, 'gsplat', { url: '/' + info.pasta + 'meta.json' });
            asset.once('load', () => resolve([info, asset]));
            asset.once('error', (e) => { console.warn('Carro que não chegou:', info.nome, e); resolve(null); });
            app.assets.add(asset);
            app.assets.load(asset);
        }));
        // Cópias de cada um: as que forem precisas para, com o máximo na rua,
        // ainda haver uns quantos na garagem por onde escolher.
        const copias = Math.max(1, Math.ceil(maxCarros * FOLGA_NA_GARAGEM / dados.carros.length));
        Promise.all(pedidos).then((chegados) => {
            for (const par of chegados) for (let copia = 0; copia < copias; copia++) {
                if (!par) continue;
                const [info, asset] = par;
                const lugar = new Entity('carro-' + info.nome);
                const corpo = new Entity('manchas');
                corpo.addComponent('gsplat', { asset });
                // O carro no ficheiro: x, −y, −z da cena, com o comprido no rumo
                // de onde estava estacionado e no chão de lá, inclinado. Vira-se
                // de pé, endireita-se pelo chão de origem, e põe-se de frente
                // para +x.
                const deFrente = info.rumo + (info.frente < 0 ? 180 : 0);
                const [A, B] = info.plano;
                const normal = new Vec3(-A, 1, -B).normalize();
                const eixo = new Vec3().cross(normal, Vec3.UP);
                const direito = new Quat();
                if (eixo.length() > 1e-6) {
                    direito.setFromAxisAngle(eixo.normalize(), Math.acos(Math.min(1, normal.dot(Vec3.UP))) * 180 / Math.PI);
                }
                const q = new Quat().setFromAxisAngle(Vec3.UP, deFrente);
                q.mul(direito);
                q.mul(new Quat().setFromEulerAngles(180, 0, 0));
                corpo.setLocalRotation(q);
                aOpacidade(corpo.gsplat, opcoes.marca || null);
                corpo.gsplat.setParameter('uVidaOpacidade', 0);
                lugar.addChild(corpo);
                lugar.setLocalPosition(NA_GARAGEM);
                raiz.addChild(lugar);
                garagem.set(info.nome + '/' + copia, { info, raiz: lugar, corpo, emUso: false });
            }
            // Ao abrir, a rua já tem carros, a meio dos seus caminhos.
            const quantos = Math.round(maxCarros * LOGO_DE_INICIO);
            for (let k = 0; k < 80 && carros.length < quantos; k++) novoCarro('inicio');
        });
    }
    // Um carro que acabou o caminho volta, invisível, para a garagem.
    function arrumar(c) {
        for (const t of c.trechos) if (t.tem) largar(t, c);
        c.corpo.gsplat.setParameter('uVidaOpacidade', 0);
        c.raiz.setLocalPosition(NA_GARAGEM);
        c.lugar.emUso = false;
    }

    function caminhoDeCarro(aMeio) {
        const { portas, viaCarro, ruasDoBairro } = dados;
        if (portas.length < 2) return null;
        for (let tentativa = 0; tentativa < 12; tentativa++) {
            const entrada = escolher(portas);
            const [ex, ez] = dados.nos[entrada];
            if (!aMeio && carros.some((k) => k.pos && Math.hypot(k.pos.x - ex, k.pos.z - ez) < ENTRADA_LIVRE)) continue;
            let saida = escolher(portas);
            if (saida === entrada) continue;
            let passos;
            if (Math.random() < PELO_BAIRRO && ruasDoBairro.length) {
                // Passa por uma rua do bairro escolhida à sorte (as compridas
                // mais vezes), no sentido que der o caminho mais curto.
                let r = Math.random() * ruasDoBairro.reduce((s, e) => s + e.comprimento, 0);
                const rua = ruasDoBairro.find((e) => (r -= e.comprimento) <= 0) || ruasDoBairro[0];
                const opcoes = [[rua.a, rua.b], [rua.b, rua.a]].map(([i, f]) => {
                    const ida = maisCurto(viaCarro, entrada, i, rua);
                    const volta = maisCurto(viaCarro, f, saida, rua);
                    if (!ida || !volta) return null;
                    const meio = viaCarro[i].find((p) => p.e === rua && p.para === f);
                    if (!meio) return null; // (rua de sentido único, ao contrário)
                    return ida.concat([meio], volta);
                }).filter(Boolean);
                if (!opcoes.length) continue;
                const comp = (c) => c.reduce((s, p) => s + p.e.comprimento, 0);
                opcoes.sort((a, b) => comp(a) - comp(b));
                passos = opcoes[0];
            } else {
                passos = maisCurto(viaCarro, entrada, saida, null);
            }
            if (!passos || !passos.length) continue;
            // Sem dar meia-volta (um troço feito duas vezes seguidas).
            let volta = false;
            for (let k = 1; k < passos.length; k++) if (passos[k].e === passos[k - 1].e) volta = true;
            if (volta) continue;
            return passos;
        }
        return null;
    }

    let contaCarros = 0;
    // (para os testes: quantas vezes se quis um carro, e porque não veio)
    const contas = { pedidos: 0, semGaragem: 0, semCaminho: 0, semSitio: 0, vieram: 0 };
    /**
     * Um carro novo, a entrar por uma das portas; ou já a meio do caminho,
     * num sítio sem outro carro perto: `aMeio` 'inicio' (ao abrir, aparece
     * esbatendo-se) ou 'escondido' (num sítio que a câmara não vê).
     */
    function novoCarro(aMeio) {
        contas.pedidos++;
        const naGaragem = [...garagem.values()].filter((g) => !g.emUso);
        if (!naGaragem.length) { contas.semGaragem++; return; }
        const passos = caminhoDeCarro(aMeio);
        if (!passos) { contas.semCaminho++; return; }
        // Um modelo que não esteja na rua nem tenha passado há pouco; se não
        // houver, um que não esteja na rua; se não, qualquer um.
        const naRua = new Set(carros.map((k) => k.info.nome));
        const foraDaRua = naGaragem.filter((g) => !naRua.has(g.info.nome));
        const novos = foraDaRua.filter((g) => !ultimosCarros.includes(g.info.nome));
        const lugar = escolher(novos.length ? novos : foraDaRua.length ? foraDaRua : naGaragem);
        const info = lugar.info;
        lugar.emUso = true;
        ultimosCarros.push(info.nome);
        while (ultimosCarros.length > SEM_REPETIR) ultimosCarros.shift();

        // Pela direita na estrada, um nada à direita numa rua; na rotunda, e
        // nas ruas onde só cabe um, pelo meio.
        const linha = linhaDoCaminho(passos, (e) => (e.sentido || e.umaSo ? 0
            : e.largura >= LARGURA_DA_ESTRADA ? NA_ESTRADA_DIREITA
                : Math.min(RUA_DIREITA_MAX, Math.max(0, e.largura / 2 - 1))), ALISAR_CAMINHO, 2.5);
        const ritmo = sorte(...RITMO);
        // A velocidade em cada ponto: a da estrada ou da rua, menos nas curvas,
        // e o que der para acelerar e travar até lá.
        const v = new Float64Array(linha.n);
        const tipoEm = [];
        for (const p of passos) {
            const vel = p.e.largura >= LARGURA_DA_ESTRADA ? NA_ESTRADA : p.e.largura >= LARGURA_DA_RUA ? NA_RUA : NA_VIELA;
            tipoEm.push([p.e.comprimento, vel * ritmo]);
        }
        const somaTipos = tipoEm.reduce((s, t) => s + t[0], 0);
        // Os trechos de ruas onde só cabe um (estreitas seguidas), com o
        // princípio e o fim em metros da linha; e a prioridade da via em
        // cada bocado ([fim, prioridade]).
        const trechos = [];
        const prioridades = [];
        {
            let feitos = 0;
            let atual = null;
            for (const p of passos) {
                const ini = feitos / somaTipos * linha.total;
                feitos += p.e.comprimento;
                const fim = feitos / somaTipos * linha.total;
                prioridades.push([fim, p.e.sentido ? 3 : p.e.largura >= LARGURA_DA_ESTRADA ? 2 : p.e.umaSo ? 0 : 1]);
                if (!p.e.umaSo) { atual = null; continue; }
                if (!atual) { atual = { ini, fim, partes: [], tem: false, feito: false }; trechos.push(atual); }
                atual.fim = fim;
                atual.partes.push([p.e.i, p.de === p.e.a ? 1 : -1]);
            }
        }
        for (let j = 0; j < linha.n; j++) {
            // O tipo de via neste ponto (pela fracção do caminho).
            let f = linha.s[j] / linha.total * somaTipos;
            let vt = tipoEm[tipoEm.length - 1][1];
            for (const t of tipoEm) { if (f <= t[0]) { vt = t[1]; break; } f -= t[0]; }
            const a = Math.max(0, j - 4);
            const b = Math.min(linha.n - 1, j + 4);
            const r1 = Math.atan2(linha.z[j] - linha.z[a], linha.x[j] - linha.x[a]);
            const r2 = Math.atan2(linha.z[b] - linha.z[j], linha.x[b] - linha.x[j]);
            let dr = Math.abs(r2 - r1);
            if (dr > Math.PI) dr = 2 * Math.PI - dr;
            const curva = dr / Math.max(0.5, linha.s[b] - linha.s[a]);
            v[j] = Math.min(vt, Math.sqrt(DE_LADO * ritmo / Math.max(curva, 1e-4)));
        }
        for (let j = linha.n - 2; j >= 0; j--) {
            const ds = linha.s[j + 1] - linha.s[j];
            v[j] = Math.min(v[j], Math.sqrt(v[j + 1] * v[j + 1] + 2 * TRAVA * ds));
        }
        for (let j = 1; j < linha.n; j++) {
            const ds = linha.s[j] - linha.s[j - 1];
            v[j] = Math.min(v[j], Math.sqrt(v[j - 1] * v[j - 1] + 2 * ACELERA * ds));
        }

        let d = 0;
        // (um trecho estreito em que já se está, a nascer)
        const dentroDe = (dd) => trechos.filter((t) => dd > t.ini - VEZ_PARA_ANTES && dd < t.fim + VEZ_LARGA_DEPOIS);
        if (aMeio) {
            // Um sítio do caminho sem outro carro a menos de 15 m, nem numa
            // rua estreita que outro tenha ao contrário.
            let achou = false;
            for (let tentativa = 0; tentativa < 8 && !achou; tentativa++) {
                d = sorte(0.1, 0.75) * linha.total;
                naLinha(linha, d, tmp);
                achou = !carros.some((k) => k.pos && Math.hypot(k.pos.x - tmp.x, k.pos.z - tmp.z) < 15) &&
                    (aMeio !== 'escondido' || !aVer(tmp)) && dentroDe(d).every((t) => livre(t, null));
            }
            if (!achou) { lugar.emUso = false; contas.semSitio++; return; }
        }
        const carro = {
            info, linha, v, d, pronto: true, opacidade: 0, id: ++contaCarros,
            vel: v[naLinha(linha, d, tmp).k], limite: Infinity, esperou: 0, semOlhar: 0,
            naFila: false, trechos, prioridades, aEsperarVez: 0, saindo: 1,
            aparece: aMeio ? 0 : Infinity, lugar, raiz: lugar.raiz, corpo: lugar.corpo
        };
        for (const t of trechos) {
            if (t.fim + VEZ_LARGA_DEPOIS <= d) t.feito = true;
            else if (d > t.ini - VEZ_PARA_ANTES) tomar(t, carro);
        }
        // (já com o sítio, para o seguinte não nascer em cima deste)
        carro.pos = { x: tmp.x, z: tmp.z };
        carro.rumo = { x: 1, z: 0 };
        carros.push(carro);
        contas.vieram++;
    }

    const tmp = { x: 0, y: 0, z: 0, k: 0 };
    const tmpA = { x: 0, y: 0, z: 0, k: 0 };
    const tmpB = { x: 0, y: 0, z: 0, k: 0 };
    const qRumo = new Quat();
    // O nariz do carro sobe numa subida: roda-se à volta do z dele.
    const EIXO_Z = new Vec3(0, 0, 1);
    const qInclina = new Quat();

    function andarCarro(c, dt) {
        if (!c.pronto) return true;
        const l = c.linha;
        naLinha(l, c.d, tmp);
        // A velocidade do caminho ali, ou menos se houver um carro à frente;
        // chega-se a ela acelerando ou travando.
        const alvo = Math.min(c.v[tmp.k], c.limite);
        c.vel = alvo > c.vel ? Math.min(alvo, c.vel + ACELERA * dt)
            : Math.max(alvo, c.vel - (c.limite < c.v[tmp.k] ? TRAVA_A_FUNDO : TRAVA) * dt);
        // (numa fila atrás de outro, ou à espera da vez, não conta: esses
        // esperam o tempo que for preciso)
        c.esperou = c.vel < 0.3 && c.limite < 0.5 && !c.naFila && !c.aEsperarVez ? c.esperou + dt : 0;
        c.d += c.vel * dt;
        if (c.d >= l.total) return false;
        // Cansado de esperar a vez: vai-se embora.
        if (c.saindo < 1 || c.aEsperarVez > VEZ_DESISTE_A_VISTA ||
            (c.aEsperarVez > VEZ_DESISTE && !aVer(naLinha(l, c.d, tmpB)))) c.saindo -= dt / 1.5;
        if (c.saindo <= 0) return false;
        naLinha(l, c.d, tmp);
        naLinha(l, c.d + 1.3, tmpA);
        naLinha(l, c.d - 1.3, tmpB);
        const dx = tmpA.x - tmpB.x;
        const dz = tmpA.z - tmpB.z;
        const plano = Math.hypot(dx, dz) || 1;
        qRumo.setFromAxisAngle(Vec3.UP, Math.atan2(-dz, dx) * 180 / Math.PI);
        qInclina.setFromAxisAngle(EIXO_Z, Math.atan2(tmpA.y - tmpB.y, plano) * 180 / Math.PI);
        qRumo.mul(qInclina);
        c.raiz.setLocalPosition(tmp.x, tmp.y, tmp.z);
        c.raiz.setLocalRotation(qRumo);
        c.pos = c.pos || { x: 0, z: 0 };
        c.pos.x = tmp.x;
        c.pos.z = tmp.z;
        c.rumo = c.rumo || { x: 0, z: 0 };
        c.rumo.x = dx / plano;
        c.rumo.z = dz / plano;
        // Aparece esbatendo-se: pelos metros andados desde a porta, ou, se
        // nasceu a meio do caminho, pelo tempo.
        c.aparece += dt;
        const o = Math.max(0, Math.min(1, Math.min(c.aparece < Infinity ? c.aparece / 1.5 : c.d / CARRO_DESVANECE,
            (l.total - c.d) / CARRO_DESVANECE, c.saindo)));
        if (Math.abs(o - c.opacidade) > 0.004 || (o === 1 && c.opacidade !== 1)) {
            c.opacidade = o;
            c.corpo.gsplat.setParameter('uVidaOpacidade', o);
        }
        return true;
    }

    /**
     * Um carro com outro à frente na mesma faixa não passa a menos de
     * PARA_ATRAS dele: `limite` é a velocidade a que pode ir. (Os que se
     * cruzam, ou entram na estrada de lado, vêem-se em `cruzamentos`.)
     */
    function olharEmFrente(c, dt) {
        c.limite = Infinity;
        c.naFila = false;
        esperarAVez(c, dt);
        if (c.esperou > ESPERA_MAXIMA) { c.esperou = 0; c.semOlhar = 3; }
        if (c.semOlhar > 0) c.semOlhar -= dt;
        if (!c.pos) return;
        const alcance = OLHAR_EM_FRENTE + PARA_ATRAS + c.vel * 1.4;
        for (const o of carros) {
            if (o === c || !o.pos) continue;
            const rx = o.pos.x - c.pos.x;
            const rz = o.pos.z - c.pos.z;
            const frente = rx * c.rumo.x + rz * c.rumo.z;
            if (frente <= 0 || frente > alcance) continue;
            const lado = Math.abs(rx * c.rumo.z - rz * c.rumo.x);
            if (lado > 1.6 || o.rumo.x * c.rumo.x + o.rumo.z * c.rumo.z <= 0.5) continue;
            const folga = Math.max(0, frente - PARA_ATRAS);
            const v = Math.min(o.vel + folga * 0.8, Math.sqrt(2 * TRAVA_A_FUNDO * folga));
            if (v < c.limite) { c.limite = v; c.naFila = true; }
        }
    }

    /**
     * Onde dois caminhos se vão encontrar nos próximos PREVER segundos (um
     * a cortar o outro, ou a entrar na estrada ao lado dele), passa o que lá
     * chega primeiro (empatados, o mais antigo) e o outro pára antes,
     * CEDE_ANTES metros. Os que se cruzam em sentidos opostos, cada um na
     * sua faixa (a mais de 2,2 m), não contam.
     */
    function prever(c) {
        const f = c.futuro || (c.futuro = { x: new Float32Array(40), z: new Float32Array(40), n: 0 });
        f.n = Math.min(40, Math.ceil(Math.min(45, 6 + c.vel * PREVER) / PASSO_PREVER) + 1);
        for (let k = 0; k < f.n; k++) {
            naLinha(c.linha, c.d + k * PASSO_PREVER, tmpA);
            f.x[k] = tmpA.x;
            f.z[k] = tmpA.z;
        }
    }
    function rumoEm(f, k, out) {
        const a = Math.min(k, f.n - 2);
        const dx = f.x[a + 1] - f.x[a];
        const dz = f.z[a + 1] - f.z[a];
        const l = Math.hypot(dx, dz);
        out.x = l ? dx / l : 0;
        out.z = l ? dz / l : 0;
    }
    function prioridadeEm(c, s) {
        for (const [fim, p] of c.prioridades) if (s <= fim) return p;
        return c.prioridades[c.prioridades.length - 1][1];
    }
    const rumoA = { x: 0, z: 0 };
    const rumoB = { x: 0, z: 0 };
    function cruzamentos() {
        for (let i = 0; i < carros.length; i++) {
            const a = carros[i];
            if (!a.futuro || !a.pos) continue;
            const fa = a.futuro;
            for (let j = i + 1; j < carros.length; j++) {
                const b = carros[j];
                if (!b.futuro || !b.pos) continue;
                const fb = b.futuro;
                if (Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z) > (fa.n + fb.n) * PASSO_PREVER + 4) continue;
                // (um atrás do outro na mesma faixa já se vê em olharEmFrente)
                let melhor = Infinity;
                let ia = -1;
                let ib = -1;
                let fila = false;
                for (let p = 0; p < fa.n && !fila; p++) {
                    for (let q = 0; q < fb.n; q++) {
                        const dx = fa.x[p] - fb.x[q];
                        const dz = fa.z[p] - fb.z[q];
                        const d2 = dx * dx + dz * dz;
                        if (d2 > 9) continue;
                        rumoEm(fa, p, rumoA);
                        rumoEm(fb, q, rumoB);
                        const alinhados = rumoA.x * rumoB.x + rumoA.z * rumoB.z;
                        // (de frente, cada um na sua faixa, passam; só se as faixas
                        // se juntarem de mais é que um espera)
                        if (alinhados < -0.7 && d2 > 2.2 * 2.2) continue;
                        // um já está no caminho do outro, no mesmo sentido: é fila
                        if (alinhados > 0.7 && (p === 0 || q === 0) && d2 <= 2.2 * 2.2) { fila = true; ia = p; ib = q; break; }
                        if (p + q >= melhor) continue;
                        melhor = p + q;
                        ia = p;
                        ib = q;
                    }
                }
                if (fila) {
                    // Atrás do outro (mesmo que ainda a entrar de lado): fica a
                    // PARA_ATRAS dele, como numa fila.
                    const atras = ia === 0 && ib === 0 ? (a.id > b.id ? a : b) : ia === 0 ? b : a;
                    const frente = (atras === a ? ia : ib) * PASSO_PREVER;
                    const outro = atras === a ? b : a;
                    const folga = Math.max(0, frente - PARA_ATRAS);
                    const v = Math.min(outro.vel + folga * 0.8, Math.sqrt(2 * TRAVA_A_FUNDO * folga));
                    if (v < atras.limite) { atras.limite = v; atras.naFila = true; }
                    continue;
                }
                if (ia < 0) continue;
                const sa = ia * PASSO_PREVER;
                const sb = ib * PASSO_PREVER;
                const ta = sa / Math.max(a.vel, 2);
                const tb = sb / Math.max(b.vel, 2);
                // (a via de cada um é a de onde vem agora: quem entra na
                // rotunda ainda está na estrada, quem sai da rua ainda está na rua)
                const pa = prioridadeEm(a, a.d);
                const pb = prioridadeEm(b, b.d);
                // (quem vem da menor e já lá está, já não pára: passa; e quem
                // esperou de mais tem a vez, se o outro ainda lá não está)
                const ja = a.semOlhar > 0;
                const jb = b.semOlhar > 0;
                const cede = ja !== jb && (ja ? sb : sa) > 1.5 ? (ja ? b : a)
                    : pa !== pb && sa > 1.5 && sb > 1.5 ? (pa < pb ? a : b)
                        : ta > tb + 0.3 || (Math.abs(ta - tb) <= 0.3 && a.id > b.id) ? a : b;
                const folga = Math.max(0, (cede === a ? sa : sb) - CEDE_ANTES);
                const v = Math.min(folga * 0.8, Math.sqrt(2 * TRAVA_A_FUNDO * folga));
                if (v < cede.limite) { cede.limite = v; cede.naFila = false; }
            }
        }
    }

    /**
     * A vez nas ruas onde só cabe um carro: `vez` diz, de cada uma, para que
     * lado vão os carros que lá estão (e quais). Um trecho (as estreitas
     * seguidas de um caminho) toma-se de uma vez, todo, só se nenhum dos
     * bocados tiver carros a vir ao contrário; senão espera-se à entrada.
     */
    // (quem chega atrás dos que já lá vão só entra se ninguém estiver à
    // espera do outro lado: senão a fila não acabava nunca)
    const vez = new Map();
    let agora = 0;
    function livre(t, c) {
        return t.partes.every(([i, lado]) => {
            const r = vez.get(i);
            if (!r || !r.quem.size || (r.quem.size === 1 && r.quem.has(c))) return true;
            return r.lado === lado && (r.quem.has(c) || !(r.outroLado > agora - 0.3));
        });
    }
    function tomar(t, c) {
        for (const [i, lado] of t.partes) {
            let r = vez.get(i);
            if (!r) vez.set(i, (r = { lado, quem: new Set() }));
            r.lado = lado;
            r.quem.add(c);
        }
        t.tem = true;
    }
    function largar(t, c) {
        for (const [i] of t.partes) vez.get(i)?.quem.delete(c);
        t.tem = false;
        t.feito = true;
    }
    function esperarAVez(c, dt) {
        let espera = false;
        for (const t of c.trechos) {
            if (t.feito) continue;
            if (t.tem) {
                if (c.d > t.fim + VEZ_LARGA_DEPOIS) largar(t, c);
                continue;
            }
            if (c.d < t.ini - VEZ_PEDE_A) break;
            if (livre(t, c)) { tomar(t, c); continue; }
            for (const [i, lado] of t.partes) {
                const r = vez.get(i);
                if (r && r.quem.size && r.lado !== lado) r.outroLado = agora;
            }
            const folga = Math.max(0, t.ini - VEZ_PARA_ANTES - c.d);
            c.limite = Math.min(c.limite, Math.sqrt(2 * TRAVA_A_FUNDO * folga) * 0.9);
            espera = true;
            break;
        }
        c.aEsperarVez = espera ? c.aEsperarVez + dt : 0;
    }

    // ---- As pessoas ----
    function ondeSeOlha() {
        const p = camara.getPosition();
        const f = camara.forward;
        // Onde o olhar bate no chão (à altura do meio do bairro), ou à frente.
        let t = f.y < -0.05 ? (p.y - 0) / -f.y : 80;
        t = Math.min(Math.max(t, 10), 400);
        return { x: p.x + f.x * t, z: p.z + f.z * t, cx: p.x, cy: p.y, cz: p.z };
    }

    function arestaAoAcaso(olhar) {
        const { deAPe, totalAPe } = dados;
        if (Math.random() < NASCEM_PERTO) {
            const perto = deAPe.filter((e) => {
                const k = (e.n >> 1) * 3;
                return Math.hypot(e.xyz[k] - olhar.x, e.xyz[k + 2] - olhar.z) < PERTO_DO_OLHAR;
            });
            if (perto.length) {
                let r = Math.random() * perto.reduce((s, e) => s + e.comprimento, 0);
                return perto.find((e) => (r -= e.comprimento) <= 0) || perto[0];
            }
        }
        let r = Math.random() * totalAPe;
        return deAPe.find((e) => (r -= e.comprimento) <= 0) || deAPe[0];
    }

    function caminhoAPe(olhar) {
        const { viaAPe } = dados;
        const e = arestaAoAcaso(olhar);
        const ida = Math.random() < 0.5;
        const passos = [{ e, de: ida ? e.a : e.b, para: ida ? e.b : e.a }];
        let andado = e.comprimento;
        const quer = sorte(...CAMINHO_A_PE);
        while (andado < quer) {
            const ultimo = passos[passos.length - 1];
            const seguintes = viaAPe[ultimo.para].filter((p) => p.e !== ultimo.e);
            if (!seguintes.length) break; // fim de um beco: fica-se por ali
            const p = escolher(seguintes);
            passos.push(p);
            andado += p.e.comprimento;
        }
        return passos;
    }

    function novaPessoa(olhar, aoComecar) {
        const crianca = Math.random() < 0.15;
        const p = {
            figura: boneco.nova({
                pele: escolher(PELES), camisola: escolher(CAMISOLAS), calcas: escolher(CALCAS),
                tamanho: crianca ? sorte(0.6, 0.72) : sorte(0.93, 1.06)
            }),
            ladoNaRua: sorte(-0.85, 0.85),
            velocidade: crianca ? sorte(1.1, 1.5) : sorte(0.95, 1.4),
            linha: null, d: 0, fase: Math.random() * 6.28, opacidade: 0,
            paragem: -1, parada: 0, espera: aoComecar ? sorte(0, 4) : sorte(...PAUSA_A_PE)
        };
        p.figura.raiz.enabled = false;
        raiz.addChild(p.figura.raiz);
        return p;
    }

    function partir(p, olhar) {
        const passos = caminhoAPe(olhar);
        p.linha = linhaDoCaminho(passos, (e) => p.ladoNaRua * Math.max(0, Math.min(2.5, e.largura / 2 - 0.45)), 1.2, 1);
        p.d = 0;
        p.paragem = Math.random() < 0.3 ? sorte(0.2, 0.8) * p.linha.total : -1;
        p.parada = sorte(3, 9);
    }

    function andarPessoa(p, dt, olhar) {
        const f = p.figura;
        if (!p.linha) {
            p.espera -= dt;
            if (p.espera > 0) return;
            partir(p, olhar);
            p.opacidade = 0;
        }
        const l = p.linha;
        let anda = true;
        if (p.paragem >= 0 && p.d >= p.paragem && p.parada > 0) {
            p.parada -= dt;
            anda = false;
        }
        if (anda) p.d += p.velocidade * dt;
        // A fim do caminho: desvanece-se, e nasce outra noutro sítio.
        const aSair = p.d >= l.total;
        if (aSair) p.d = l.total;
        p.opacidade = Math.max(0, Math.min(1, p.opacidade + (aSair ? -1 : 1) * dt / PESSOA_DESVANECE));
        if (aSair && p.opacidade <= 0) {
            p.linha = null;
            p.espera = sorte(...PAUSA_A_PE);
            f.raiz.enabled = false;
            return;
        }
        naLinha(l, p.d, tmp);
        naLinha(l, Math.min(l.total, p.d + 0.8), tmpA);
        naLinha(l, Math.max(0, p.d - 0.8), tmpB);
        const longe = Math.hypot(tmp.x - olhar.cx, tmp.y - olhar.cy, tmp.z - olhar.cz) > LONGE_DE_MAIS;
        f.raiz.enabled = !longe;
        if (longe) return;
        // O passo: pernas e braços para a frente e para trás, e um nada
        // de sobe e desce.
        const andar = anda && !aSair ? 1 : 0;
        p.balanco = (p.balanco ?? 0) + (andar - (p.balanco ?? 0)) * Math.min(1, dt * 6);
        if (andar) p.fase += dt * p.velocidade / (0.72 * f.tamanho) * Math.PI;
        const s = Math.sin(p.fase) * p.balanco;
        f.pose(s, Math.abs(Math.cos(p.fase)) * p.balanco);
        f.raiz.setLocalPosition(tmp.x, tmp.y, tmp.z);
        const dx = tmpA.x - tmpB.x;
        const dz = tmpA.z - tmpB.z;
        if (dx || dz) f.raiz.setLocalEulerAngles(0, Math.atan2(-dx, -dz) * 180 / Math.PI, 0);
        f.opacidade(p.opacidade);
    }

    // ---- O que se vê ----
    const ponto = new Vec3();
    const ecra = new Vec3();
    /** Se um sítio do chão está à vista da câmara (com folga à volta). */
    function aVer(p) {
        if (!camara || !camara.camera) return false;
        const c = camara.getPosition();
        const f = camara.forward;
        const dx = p.x - c.x;
        const dy = p.y - c.y;
        const dz = p.z - c.z;
        if (dx * f.x + dy * f.y + dz * f.z < -5) return false;
        if (Math.hypot(dx, dy, dz) > 600) return false;
        ponto.set(p.x, p.y + 1, p.z);
        camara.camera.worldToScreen(ponto, ecra);
        const tela = app.graphicsDevice.clientRect;
        return ecra.x > -150 && ecra.y > -150 && ecra.x < tela.width + 150 && ecra.y < tela.height + 150;
    }
    /** O tamanho no ecrã (pontos) da maior coisa viva à vista, 0 se nenhuma. */
    function aVista() {
        if (!ligado || !dados || !camara || !camara.camera) return 0;
        const tela = app.graphicsDevice.clientRect;
        const p = camara.getPosition();
        const fr = camara.forward;
        const escala = tela.height / (2 * Math.tan(camara.camera.fov * Math.PI / 360));
        let maior = 0;
        const medir = (e, altura) => {
            if (!e.enabled) return;
            const q = e.getPosition();
            ponto.set(q.x, q.y + altura / 2, q.z);
            const dx = ponto.x - p.x;
            const dy = ponto.y - p.y;
            const dz = ponto.z - p.z;
            const frente = dx * fr.x + dy * fr.y + dz * fr.z;
            if (frente < 1) return;
            camara.camera.worldToScreen(ponto, ecra);
            if (ecra.x < -20 || ecra.y < -20 || ecra.x > tela.width + 20 || ecra.y > tela.height + 20) return;
            maior = Math.max(maior, altura * escala / frente);
        };
        for (const c of carros) if (c.pronto) medir(c.raiz, 4.2);
        for (const q of pessoas) if (q.linha) medir(q.figura.raiz, 1.7 * q.figura.tamanho);
        return maior;
    }

    return {
        ligado(sim) {
            ligado = !!sim;
            raiz.enabled = ligado;
            if (ligado) trazer();
        },
        aVista,
        // Para os testes (scripts/testar-vida.mjs): o que anda, e um carro já.
        paraTestes: {
            carros, pessoas, contas, vez,
            pronta: () => !!dados && garagem.size > 0,
            carroJa() { if (dados && carros.length < maxCarros) novoCarro(); return carros.length; }
        }
    };
}

/** Alisa uma lista de números (gaussiana, `sigma` em pontos); as pontas ficam. */
function alisar(v, sigma) {
    const n = v.length;
    if (n < 3 || sigma < 0.5) return Float64Array.from(v);
    const raio = Math.ceil(2.5 * sigma);
    const pesos = [];
    for (let d = -raio; d <= raio; d++) pesos.push(Math.exp(-0.5 * (d / sigma) ** 2));
    const out = new Float64Array(n);
    for (let j = 0; j < n; j++) {
        let s = 0;
        let w = 0;
        for (let d = -raio; d <= raio; d++) {
            const k = j + d;
            if (k < 0 || k >= n) continue;
            s += v[k] * pesos[d + raio];
            w += pesos[d + raio];
        }
        out[j] = s / w;
    }
    out[0] = v[0];
    out[n - 1] = v[n - 1];
    return out;
}

/**
 * As manchas de um carro passam ao motor com a opacidade `uVidaOpacidade`
 * (para aparecer e sumir) e, se for preciso, com a marca no azul que o
 * bairro misto e as árvores do Baixo leem (ver bairro-malha.mjs): marca 3,
 * "sempre inteiro".
 */
function aOpacidade(componente, marca) {
    const glsl = `
uniform float uVidaOpacidade;
void modifySplatCenter(inout vec3 center) {}
void modifySplatRotationScale(vec3 originalCenter, vec3 modifiedCenter, inout vec4 rotation, inout vec3 scale) {}
void modifySplatColor(vec3 center, inout vec4 color) {
    color.a *= uVidaOpacidade;
${marca ? '    color.b = 3.02 + clamp(color.b, 0.0, 1.0) * 0.96;' : ''}
${marca === 'misto' ? '    writeBairroPedaco(uvec4(0u, 0u, 0u, 0u));' : ''}
}`;
    const wgsl = `
uniform uVidaOpacidade: f32;
fn modifySplatCenter(center: ptr<function, vec3f>) {}
fn modifySplatRotationScale(originalCenter: vec3f, modifiedCenter: vec3f, rotation: ptr<function, vec4f>, scale: ptr<function, vec3f>) {}
fn modifySplatColor(center: vec3f, color: ptr<function, vec4f>) {
    (*color).a = (*color).a * uniform.uVidaOpacidade;
${marca ? '    (*color).b = 3.02 + clamp((*color).b, 0.0, 1.0) * 0.96;' : ''}
${marca === 'misto' ? '    writeBairroPedaco(vec4u(0u, 0u, 0u, 0u));' : ''}
}`;
    componente.setWorkBufferModifier({ glsl, wgsl });
}

/**
 * A camada das pessoas: logo a seguir ao céu (e à malha do bairro, se a
 * houver), como em bairro-malha.mjs.
 */
function criarCamada(app) {
    const camadas = app.scene.layers;
    let camada = camadas.getLayerByName('Vida');
    if (camada) return camada;
    camada = new Layer({ name: 'Vida' });
    const antes = camadas.getLayerByName('BairroMalha') || camadas.getLayerByName('Skybox');
    camadas.insertOpaque(camada, antes ? camadas.getOpaqueIndex(antes) + 1 : camadas.layerList.length);
    const mundo = camadas.getLayerByName('World');
    app.on('prerender', () => {
        const camaras = app.systems.camera && app.systems.camera.cameras;
        if (!camaras) return;
        for (const c of camaras) {
            const lista = c.layers;
            if (mundo && lista.indexOf(mundo.id) === -1) continue;
            if (lista.indexOf(camada.id) === -1) c.layers = lista.concat([camada.id]);
        }
    });
    return camada;
}

/**
 * Os bonecos: as peças (cabeça, tronco, braço, perna) são as mesmas para
 * todos, com a sombra já na cor de cada vértice (luz de cima e da frente);
 * a cor de cada um vem do material, um por cor.
 */
function criarBoneco(app, camada) {
    const dispositivo = app.graphicsDevice;
    const luz = new Vec3(0.35, 0.85, 0.4).normalize();
    function peca(geometria, desceY, escala = [1, 1, 1]) {
        const p = geometria.positions;
        const n = geometria.normals;
        const cores = [];
        for (let i = 0; i < p.length; i += 3) {
            p[i] *= escala[0];
            p[i + 1] = p[i + 1] * escala[1] - desceY;
            p[i + 2] *= escala[2];
            const luzAqui = Math.max(0, n[i] * luz.x + n[i + 1] * luz.y + n[i + 2] * luz.z);
            const g = Math.round(255 * Math.min(1, 0.58 + 0.42 * luzAqui));
            cores.push(g, g, g, 255);
        }
        geometria.colors = cores;
        return Mesh.fromGeometry(dispositivo, geometria);
    }
    const pecas = {
        cabeca: peca(new SphereGeometry({ radius: 0.115, latitudeBands: 8, longitudeBands: 10 }), 0),
        tronco: peca(new CapsuleGeometry({ radius: 0.17, height: 0.66, sides: 10 }), 0, [1, 1, 0.68]),
        braco: peca(new CapsuleGeometry({ radius: 0.055, height: 0.64, sides: 6 }), 0.29),
        perna: peca(new CapsuleGeometry({ radius: 0.075, height: 0.88, sides: 6 }), 0.41)
    };
    const materiais = new Map();
    function material(cor) {
        if (materiais.has(cor)) return materiais.get(cor);
        const m = new StandardMaterial();
        m.name = 'vida-' + cor;
        m.useLighting = false;
        m.useSkybox = false;
        m.useFog = false;
        m.useTonemap = false;
        m.diffuse = new Color(0, 0, 0);
        m.emissive = new Color().fromString(cor);
        m.emissiveVertexColor = true;
        m.vertexColorGamma = true;
        m.opacityDither = DITHER_BAYER8;
        m.opacity = 0.999;
        m.update();
        materiais.set(cor, m);
        return m;
    }
    function parte(pai, malha, cor, x, y, z) {
        const e = new Entity();
        const mi = new MeshInstance(malha, material(cor));
        e.addComponent('render', { meshInstances: [mi], castShadows: false, receiveShadows: false, layers: [camada.id] });
        e.setLocalPosition(x, y, z);
        pai.addChild(e);
        return { e, mi };
    }
    return {
        nova({ pele, camisola, calcas, tamanho }) {
            const raiz = new Entity('pessoa');
            const corpo = new Entity();
            corpo.setLocalScale(tamanho, tamanho, tamanho);
            raiz.addChild(corpo);
            const pe = [parte(corpo, pecas.perna, calcas, -0.09, 0.9, 0), parte(corpo, pecas.perna, calcas, 0.09, 0.9, 0)];
            const tronco = parte(corpo, pecas.tronco, camisola, 0, 1.2, 0);
            const br = [parte(corpo, pecas.braco, camisola, -0.235, 1.43, 0), parte(corpo, pecas.braco, camisola, 0.235, 1.43, 0)];
            const cabeca = parte(corpo, pecas.cabeca, pele, 0, 1.63, 0);
            const todas = [...pe, tronco, ...br, cabeca].map((p) => p.mi);
            let opacidadeActual = -1;
            return {
                raiz,
                tamanho,
                pose(passo, sobe) {
                    // Frente é −z: uma perna para a frente roda à volta de x.
                    pe[0].e.setLocalEulerAngles(passo * 26, 0, 0);
                    pe[1].e.setLocalEulerAngles(-passo * 26, 0, 0);
                    br[0].e.setLocalEulerAngles(-passo * 22, 0, -4);
                    br[1].e.setLocalEulerAngles(passo * 22, 0, 4);
                    corpo.setLocalPosition(0, sobe * 0.03 * tamanho, 0);
                },
                opacidade(o) {
                    if (Math.abs(o - opacidadeActual) < 0.01) return;
                    opacidadeActual = o;
                    const v = Math.min(o, 0.999);
                    for (const mi of todas) mi.setParameter('material_opacity', v);
                }
            };
        }
    };
}
