/**
 * Clicar para ir, nas cenas: que sítio da rua está debaixo do rato, e a
 * pirâmide branca que o mostra.
 *
 * É o mesmo gesto do bairro nos computadores (ver "Apontar e ir" em
 * camera-controls-classico.mjs), com a mesma pirâmide de bico para baixo
 * sobre um quadrado deitado no chão. Duas coisas são diferentes:
 *
 *  - lá pergunta-se à placa gráfica o que está debaixo do rato; aqui há uma
 *    malha da rua inteira, e a conta faz-se com ela, sem parar o desenho;
 *  - lá, quanto mais longe o sítio, mais depressa se vai; aqui anda-se
 *    sempre a passo (ver `irAte`, em cena.mjs).
 */
import * as pc from '/motor/playcanvas-2.21.4.min.mjs';

/** A altura da pirâmide no ecrã, em pontos: é do mesmo tamanho perto ou longe. */
const PIRAMIDE_PONTOS = 26;
/** Com a vista muito para baixo, a pirâmide deita-se, para parecer sempre vista a esta altura, em graus. */
const PIRAMIDE_ELEVACAO = 25;
/** O lado do quadrado, em relação à altura da pirâmide, e a grossura do contorno, em relação ao lado. */
const QUADRADO_LADO = 1.3;
const QUADRADO_TRACO = 0.08;
/** Para o quadrado se deitar como o chão, vê-se também o que está a estes pontos do rato, para a direita e para baixo. */
const VIZINHOS = 24;
/** Mais inclinado do que isto, em graus, é uma parede: o quadrado fica a direito. */
const INCLINACAO_MAXIMA = 40;
/** Mais perto do que isto, em metros, não se aponta para nada. */
const PERTO_DE_MAIS = 0.3;
/** A malha arruma-se em blocos destes triângulos seguidos, e um raio só vê por dentro os blocos em que toca. */
const TRIANGULOS_POR_BLOCO = 64;

/**
 * Prepara uma malha para se lhe perguntar onde bate um raio.
 *
 * @param {pc.Entity} entidade - A malha, já no sítio.
 * @returns {function(pc.Vec3, pc.Vec3): number} Dá, para um raio (de onde sai, e para onde vai, com um metro de comprido), a quantos metros bate; `Infinity` se não bater em nada.
 */
export function prepararMalha(entidade) {
    const pecas = [];
    const ponto = new pc.Vec3();
    entidade.findComponents('render').forEach((r) => r.meshInstances.forEach((m) => {
        const crus = [];
        const indices = [];
        m.mesh.getPositions(crus);
        m.mesh.getIndices(indices);
        const lugar = m.node.getWorldTransform();
        const sitios = new Float32Array(crus.length);
        for (let i = 0; i < crus.length; i += 3) {
            lugar.transformPoint(ponto.set(crus[i], crus[i + 1], crus[i + 2]), ponto);
            sitios[i] = ponto.x;
            sitios[i + 1] = ponto.y;
            sitios[i + 2] = ponto.z;
        }
        // De cada triângulo, um canto e os dois lados que dele saem.
        const t = new Float32Array(indices.length * 3);
        for (let i = 0, k = 0; i < indices.length; i += 3) {
            const a = indices[i] * 3;
            const b = indices[i + 1] * 3;
            const c = indices[i + 2] * 3;
            for (let e = 0; e < 3; e++) t[k++] = sitios[a + e];
            for (let e = 0; e < 3; e++) t[k++] = sitios[b + e] - sitios[a + e];
            for (let e = 0; e < 3; e++) t[k++] = sitios[c + e] - sitios[a + e];
        }
        // A caixa de cada bloco: os três mínimos e os três máximos.
        const porBloco = TRIANGULOS_POR_BLOCO * 9;
        const caixas = new Float32Array(Math.ceil(t.length / porBloco) * 6);
        for (let b = 0; b * 6 < caixas.length; b++) {
            for (let e = 0; e < 3; e++) {
                let menor = Infinity;
                let maior = -Infinity;
                for (let k = b * porBloco; k < Math.min(t.length, (b + 1) * porBloco); k += 9) {
                    const canto = t[k + e];
                    menor = Math.min(menor, canto, canto + t[k + 3 + e], canto + t[k + 6 + e]);
                    maior = Math.max(maior, canto, canto + t[k + 3 + e], canto + t[k + 6 + e]);
                }
                caixas[b * 6 + e] = menor - 0.001;
                caixas[b * 6 + 3 + e] = maior + 0.001;
            }
        }
        pecas.push({ t, caixas, porBloco });
    }));

    return (de, para) => {
        const { x: ox, y: oy, z: oz } = de;
        const { x: dx, y: dy, z: dz } = para;
        let perto = Infinity;
        const umBloco = (t, inicio, fim) => {
            for (let k = inicio; k < fim; k += 9) {
                const e1x = t[k + 3], e1y = t[k + 4], e1z = t[k + 5];
                const e2x = t[k + 6], e2y = t[k + 7], e2z = t[k + 8];
                const px = dy * e2z - dz * e2y;
                const py = dz * e2x - dx * e2z;
                const pz = dx * e2y - dy * e2x;
                const det = e1x * px + e1y * py + e1z * pz;
                if (det > -1e-9 && det < 1e-9) continue;
                const sx = ox - t[k], sy = oy - t[k + 1], sz = oz - t[k + 2];
                const u = (sx * px + sy * py + sz * pz) / det;
                if (u < 0 || u > 1) continue;
                const qx = sy * e1z - sz * e1y;
                const qy = sz * e1x - sx * e1z;
                const qz = sx * e1y - sy * e1x;
                const v = (dx * qx + dy * qy + dz * qz) / det;
                if (v < 0 || u + v > 1) continue;
                const longe = (e2x * qx + e2y * qy + e2z * qz) / det;
                if (longe > PERTO_DE_MAIS && longe < perto) perto = longe;
            }
        };
        for (const { t, caixas, porBloco } of pecas) {
            for (let c = 0, inicio = 0; c < caixas.length; c += 6, inicio += porBloco) {
                const x0 = (caixas[c] - ox) / dx, x1 = (caixas[c + 3] - ox) / dx;
                const y0 = (caixas[c + 1] - oy) / dy, y1 = (caixas[c + 4] - oy) / dy;
                const z0 = (caixas[c + 2] - oz) / dz, z1 = (caixas[c + 5] - oz) / dz;
                const entra = Math.max(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1), 0);
                const sai = Math.min(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1), perto);
                if (entra <= sai) umBloco(t, inicio, Math.min(t.length, inicio + porBloco));
            }
        }
        return perto;
    };
}

/**
 * Prepara a pergunta "que sítio da rua está neste ponto do ecrã?".
 *
 * @param {pc.CameraComponent} camara - Por onde se vê.
 * @param {function(pc.Vec3, pc.Vec3): number} bate - Onde bate um raio na malha (ver `prepararMalha`).
 * @returns {function(number, number, boolean): ({sitio: pc.Vec3, chao: pc.Vec3}|null)} Dá, para um ponto da tela, o sítio e para onde aponta o chão lá (só se pedido; senão é a direito). Nada, se ali só houver céu.
 */
export function prepararMira(camara, bate) {
    const olhar = (x, y) => {
        const de = camara.entity.getPosition();
        const para = camara.screenToWorld(x, y, camara.farClip).sub(de).normalize();
        const longe = bate(de, para);
        return longe < Infinity ? para.mulScalar(longe).add(de) : null;
    };
    return (x, y, comChao) => {
        const sitio = olhar(x, y);
        if (!sitio) return null;
        const chao = new pc.Vec3(0, 1, 0);
        if (comChao) {
            const direita = olhar(x + VIZINHOS, y);
            const baixo = olhar(x, y + VIZINHOS);
            if (direita && baixo) {
                const n = new pc.Vec3().cross(direita.sub(sitio), baixo.sub(sitio)).normalize();
                if (n.y < 0) n.mulScalar(-1);
                if (n.y >= Math.cos(INCLINACAO_MAXIMA * pc.math.DEG_TO_RAD)) chao.copy(n);
            }
        }
        return { sitio, chao };
    };
}

/**
 * A pirâmide e o quadrado. São os do bairro (ver `_fazerPiramide` em
 * camera-controls-classico.mjs): por cima de tudo, a esbater-se quando
 * aparecem e quando somem.
 */
export class Piramide {
    /**
     * @param {pc.Application} app - A aplicação 3D.
     * @param {pc.CameraComponent} camara - Por onde se vê.
     */
    constructor(app, camara) {
        this.camara = camara;
        this.opacidade = 0;
        this.tempo = 0;
        this.onde = new pc.Vec3();
        this.chao = new pc.Vec3(0, 1, 0);

        const material = new pc.StandardMaterial();
        material.useLighting = false;
        material.diffuse = new pc.Color(0, 0, 0);
        material.emissive = new pc.Color(1, 1, 1);
        material.emissiveVertexColor = true;
        material.cull = pc.CULLFACE_NONE;
        material.depthTest = false;
        material.depthWrite = false;
        material.blendType = pc.BLEND_NORMAL;
        material.opacity = 0;
        material.update();
        this.material = material;

        // Tem um metro de alto e o bico no ponto (0, 0, 0). A tampa é
        // branca, e as faces do lado alternam, para se ver que é uma
        // pirâmide e não um triângulo.
        const posicoes = [];
        const cores = [];
        const indices = [];
        const juntar = (p, c) => { posicoes.push(...p); cores.push(c, c, c, 255); return posicoes.length / 3 - 1; };
        const L = 0.42;
        const cantos = [[-L, 1, -L], [L, 1, -L], [L, 1, L], [-L, 1, L]];
        cantos.forEach((canto, i) => {
            const cor = i % 2 ? 160 : 225;
            indices.push(juntar([0, 0, 0], cor), juntar(cantos[(i + 1) % 4], cor), juntar(canto, cor));
        });
        const topo = cantos.map((canto) => juntar(canto, 255));
        indices.push(topo[0], topo[1], topo[2], topo[0], topo[2], topo[3]);
        this.bico = this._peca(app, 'destino-do-clique', posicoes, cores, indices);

        // O contorno do quadrado, com um metro de lado.
        const dentro = 0.5 - QUADRADO_TRACO;
        const volta = [0.5, dentro].flatMap((m) => [[-m, 0, -m], [m, 0, -m], [m, 0, m], [-m, 0, m]]);
        this.quadrado = this._peca(app, 'chao-do-clique', volta.flat(), volta.flatMap(() => [255, 255, 255, 255]),
            [0, 1, 2, 3].flatMap((i) => { const j = (i + 1) % 4; return [i, j, 4 + j, i, 4 + j, 4 + i]; }));
    }

    /** @private */
    _peca(app, nome, posicoes, cores, indices) {
        const malha = new pc.Mesh(app.graphicsDevice);
        malha.setPositions(posicoes);
        malha.setColors32(cores);
        malha.setIndices(indices);
        malha.update();
        const peca = new pc.Entity(nome);
        // Na última camada, a das coisas de ecrã: numa anterior, as manchas
        // da rua pintavam-se por cima.
        peca.addComponent('render', {
            meshInstances: [new pc.MeshInstance(malha, this.material)],
            layers: [pc.LAYERID_UI],
            castShadows: false,
            receiveShadows: false
        });
        peca.enabled = false;
        app.root.addChild(peca);
        return peca;
    }

    /**
     * Uma imagem: onde está, quanto se vê, e o balanço.
     *
     * @param {number} dt - Segundos desde a imagem anterior.
     * @param {{sitio: pc.Vec3, chao: pc.Vec3}|null} alvo - O sítio a mostrar, ou nada.
     * @param {number} alturaDaTela - Em pontos.
     * @returns {boolean} Se ainda está a mudar, e é preciso continuar a desenhar.
     */
    mostrar(dt, alvo, alturaDaTela) {
        const escondida = !this.bico.enabled;
        if (!alvo && escondida) return false;
        const antes = this.opacidade;
        this.opacidade += ((alvo ? 1 : 0) - antes) * (1 - Math.exp(-12 * dt));
        if (alvo && this.opacidade > 0.995) this.opacidade = 1;
        if (!alvo && this.opacidade < 0.02) this.opacidade = 0;
        if (this.opacidade !== antes) {
            this.material.opacity = this.opacidade;
            this.material.update();
        }
        this.bico.enabled = this.quadrado.enabled = this.opacidade > 0;
        if (!this.opacidade) return true;

        const camara = this.camara.entity;
        const olho = camara.getPosition();
        if (alvo && escondida) {
            this.onde.copy(alvo.sitio);
            this.chao.copy(alvo.chao);
        } else if (alvo) {
            // Fica sempre debaixo do rato; o que se amacia é só a distância,
            // nos saltos entre a rua e as paredes.
            const para = new pc.Vec3().sub2(alvo.sitio, olho);
            const certa = para.length();
            const longe = pc.math.lerp(this.onde.distance(olho), certa, 1 - Math.exp(-28 * dt));
            this.onde.copy(para).mulScalar(longe / certa).add(olho);
            this.chao.lerp(this.chao, alvo.chao, 1 - Math.exp(-16 * dt)).normalize();
        }

        const tamanho = this.onde.distance(olho) * 2 * Math.tan(this.camara.fov * 0.5 * pc.math.DEG_TO_RAD) *
            PIRAMIDE_PONTOS / Math.max(1, alturaDaTela);
        this.tempo += dt;
        const balanco = tamanho * (0.2 + 0.12 * Math.sin(this.tempo * 4));
        const frente = camara.forward;
        const volta = Math.atan2(-frente.x, -frente.z) * pc.math.RAD_TO_DEG;
        const descida = Math.asin(pc.math.clamp(-frente.y, -1, 1)) * pc.math.RAD_TO_DEG;
        const virada = new pc.Quat().setFromAxisAngle(pc.Vec3.UP, volta);
        this.bico.setPosition(this.onde.x, this.onde.y + balanco, this.onde.z);
        this.bico.setLocalScale(tamanho, tamanho, tamanho);
        this.bico.setRotation(virada.clone()
            .mul(new pc.Quat().setFromAxisAngle(pc.Vec3.RIGHT, -Math.max(0, descida - PIRAMIDE_ELEVACAO)))
            .mul(new pc.Quat().setFromAxisAngle(pc.Vec3.UP, this.tempo * 45)));
        const lado = tamanho * QUADRADO_LADO;
        this.quadrado.setPosition(new pc.Vec3().copy(this.chao).mulScalar(tamanho * 0.03).add(this.onde));
        this.quadrado.setLocalScale(lado, lado, lado);
        this.quadrado.setRotation(new pc.Quat().setFromDirections(pc.Vec3.UP, this.chao).mul(virada));
        return !alvo || this.opacidade < 1;
    }
}
