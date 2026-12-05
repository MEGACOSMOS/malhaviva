"""Por onde andam os carros e as pessoas do bairro (public/vida.mjs).

Parte da rede da navegação (public/navegacao/rede.json — as ruas desenhadas
à mão sobre o ortofotomapa, e as estradas do OpenStreetMap à volta) e faz
duas redes, juntas num só ficheiro:

  - a dos carros: as ruas do bairro com 3,4 m ou mais de largura, e as
    estradas de fora só onde há bairro em 3D debaixo delas (a 3 m da
    beira das manchas, para o carro aparecer e sumir ainda sobre o chão).
    Não entra o passeio desenhado ao longo da estrada (uma rua que corre a
    menos de 7 m de uma estrada quase toda): ali os carros vão pela estrada.
    As pontas das estradas — cortadas à beira do bairro, ou onde o
    OpenStreetMap acaba — são as portas por onde os carros entram e saem;
  - a das pessoas: as ruas, os becos e as ligações (não as estradas).

Os carros também entram nas ruas estreitas e nos becos de dentro do bairro
onde cabe um carro (LARGURA_DE_UM_CARRO), devagar: cada troço leva a sua
largura, e o site escolhe a velocidade por ela. As rotundas (um anel de
estrada pequeno e redondo) só têm um sentido, o contrário ao dos ponteiros
do relógio visto de cima, como em Portugal: o troço leva `sentido` +1 (só
de a para b), −1 (só de b para a) ou 0 (os dois).

Cada troço vai com os pontos a cada metro e a altura do chão em cada um —
a do chão da navegação (navegacao/chao.bin, de 2 em 2 m), já no bairro
direito (ver public/endireitar.mjs).

Uso: python -P scripts/vida/caminhos.py   (depois de carros.py)
Escreve public/vida/vida.json.
"""
import collections, glob, json, math, os
import numpy as np, cv2
from scipy.spatial import cKDTree
from PIL import Image

AQUI = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.normpath(os.path.join(AQUI, "..", ".."))
PUB = os.path.join(SITE, "public")

LARGURA_PARA_CARROS = 3.4
LARGURA_DE_UM_CARRO = 1.6
ROTUNDA_MAX_M = 120
JUNTAR_PONTOS_M = 0.8  # pontos do desenho mais perto que isto são o mesmo
UMA_SO_FAIXA = 4.5  # (igual em public/vida.mjs) rua onde não se cruzam dois carros
PASSEIO_M = 7.0
BEIRA_M = 3.0
PASSO = 1.0
RAIO_DA_TERRA = 6378137

rede = json.load(open(os.path.join(PUB, "navegacao", "rede.json"), encoding="utf-8"))
reg = rede["cena"]["registo"]; s, R, t = reg["s"], reg["R"], reg["t"]
ch = rede["cena"]["chao"]
alturas = np.fromfile(os.path.join(PUB, ch["ficheiro"].lstrip("/")), dtype="<i2").reshape(ch["linhas"], ch["colunas"])

# A inclinação do modelo, como em public/endireitar.mjs.
B, C = -0.007846269444947096, -0.0048741756195039565
_n = math.hypot(-B, 1, -C); cx, cy, cz = -B / _n, 1 / _n, -C / _n
_ang = math.acos(cy); _e = math.hypot(cz, cx); _m = math.sin(_ang / 2) / _e
qx, qy, qz, qw = -cz * _m, 0.0, cx * _m, math.cos(_ang / 2)
M = [1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qz * qw), 2 * (qx * qz + qy * qw),
     2 * (qx * qy + qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qx * qw),
     2 * (qx * qz - qy * qw), 2 * (qy * qz + qx * qw), 1 - 2 * (qx * qx + qy * qy)]


def na_cena(lat, lon):
    E = RAIO_DA_TERRA * lon * math.pi / 180
    N = RAIO_DA_TERRA * math.log(math.tan(math.pi / 4 + lat * math.pi / 360))
    a, b = (E - t[0]) / s, (N - t[1]) / s
    return R[0][0] * a + R[1][0] * b, -(R[0][1] * a + R[1][1] * b)


def chao(x, z):
    """Como chaoDoBairro em public/navegacao-3d.mjs."""
    i = min(ch["colunas"] - 1.001, max(0, (x - ch["x0"]) / ch["passo"]))
    j = min(ch["linhas"] - 1.001, max(0, (z - ch["z0"]) / ch["passo"]))
    i0, j0 = int(i), int(j); fi, fj = i - i0, j - j0
    h = lambda jj, ii: alturas[jj, ii] * ch["escala"] + ch["base"]
    torto = (h(j0, i0) * (1 - fi) + h(j0, i0 + 1) * fi) * (1 - fj) + (h(j0 + 1, i0) * (1 - fi) + h(j0 + 1, i0 + 1) * fi) * fj
    return M[3] * x + M[4] * torto + M[5] * z


def reamostrar(p, passo=PASSO):
    p = np.asarray(p, float)
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    if d[-1] < 1e-6:
        return p[:1]
    n = max(2, int(round(d[-1] / passo)) + 1)
    u = np.linspace(0, d[-1], n)
    return np.c_[np.interp(u, d, p[:, 0]), np.interp(u, d, p[:, 1])]


def onde_ha_bairro():
    """Grelha de 2 m: onde há manchas do bairro (nível do meio, opacas),
    fechada a 6 m e encolhida BEIRA_M para dentro."""
    X0, Z0, P, W, H = -400.0, -500.0, 2.0, 500, 600
    G = np.zeros((H, W), np.int32)
    for d in sorted(glob.glob(os.path.join(PUB, "splat_v2", "1_*"))):
        m = json.load(open(os.path.join(d, "meta.json"))); n = m["count"]
        img = lambda f: np.asarray(Image.open(os.path.join(d, f)).convert("RGBA")).reshape(-1, 4)[:n]
        lo, up = img("means_l.webp")[:, :3].astype(np.uint32), img("means_u.webp")[:, :3].astype(np.uint32)
        v = np.array(m["means"]["mins"]) + (np.array(m["means"]["maxs"]) - np.array(m["means"]["mins"])) * (((up << 8) | lo) / 65535)
        pos = np.sign(v) * (np.exp(np.abs(v)) - 1)
        a = img("sh0.webp")[:, 3]
        x, z = pos[:, 0], -pos[:, 2]
        i, j = ((x - X0) / P).astype(int), ((z - Z0) / P).astype(int)
        ok = (a > 128) & (i >= 0) & (i < W) & (j >= 0) & (j < H)
        np.add.at(G, (j[ok], i[ok]), 1)
    mask = (G >= 3).astype(np.uint8)
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
    nc, rot, st, _ = cv2.connectedComponentsWithStats(mask)
    mask = (rot == 1 + np.argmax(st[1:, 4])).astype(np.uint8)
    r = int(round(BEIRA_M / P))
    mask = cv2.erode(mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1)))
    return lambda x, z: bool(0 <= int((x - X0) / P) < W and 0 <= int((z - Z0) / P) < H and mask[int((z - Z0) / P), int((x - X0) / P)])


def rotundas(trocos, dentro):
    """Os anéis de estrada pequenos e redondos, procurados nas estradas
    inteiras (antes do corte à beira do bairro, que pode levar meio anel).
    Devolve, para cada troço de uma rotunda, o sentido em que se anda nele:
    +1 de a para b, −1 de b para a — o contrário ao dos ponteiros do
    relógio, visto de cima com o norte para cima (na cena o z cresce para
    sul)."""
    import heapq
    estrada = [k for k, tr in enumerate(trocos) if tr["tipo"] == 0]
    viz = collections.defaultdict(list)
    for k in estrada:
        tr = trocos[k]
        comp = np.hypot(*np.diff(tr["pts"], axis=0).T).sum()
        viz[tr["a"]].append((tr["b"], k, comp)); viz[tr["b"]].append((tr["a"], k, comp))
    sentido = {}
    for k in estrada:
        if k in sentido:
            continue
        a, b = trocos[k]["a"], trocos[k]["b"]
        dist, veio, fila = {b: 0.0}, {}, [(0.0, b)]
        while fila:
            d, u = heapq.heappop(fila)
            if u == a or d > ROTUNDA_MAX_M:
                break
            if d > dist.get(u, 1e18):
                continue
            for w, kk, c in viz[u]:
                if kk != k and d + c < dist.get(w, 1e18):
                    dist[w] = d + c; veio[w] = (u, kk); heapq.heappush(fila, (d + c, w))
        if a not in veio:
            continue
        # A volta: a -> b pelo troço k, e de b até a pelo caminho achado.
        volta = [(a, b, k)]
        cauda, u = [], a
        while u != b:
            v, kk = veio[u]
            cauda.append((v, u, kk)); u = v
        volta += cauda[::-1]
        P = np.concatenate([trocos[kk]["pts"] if trocos[kk]["a"] == de else trocos[kk]["pts"][::-1]
                            for de, para, kk in volta])
        perimetro = np.hypot(*np.diff(np.r_[P, P[:1]], axis=0).T).sum()
        x, y = P[:, 0], -P[:, 1]
        area = 0.5 * np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y)
        # (redonda a sério: um quadrado dá 0,79, um círculo 1)
        if perimetro > ROTUNDA_MAX_M or 4 * math.pi * abs(area) / perimetro ** 2 < 0.85:
            continue
        if not any(dentro(px, pz) for px, pz in P[::5]):
            continue  # fora do bairro em 3D
        for de, para, kk in volta:
            sentido[kk] = (1 if trocos[kk]["a"] == de else -1) * (1 if area > 0 else -1)
        print(f"rotunda: {len(volta)} troços, {perimetro:.0f} m, à volta de x {x.mean():.0f}, z {-y.mean():.0f}")
    return sentido


def sentidos_unicos(arestas, portas, CARRO):
    """
    As ruas onde só cabe um carro ficam de sentido único, como nos bairros a
    sério: o sentido de cada uma vem de uma busca em profundidade pela rede
    (da raiz para as folhas, e de volta pelos atalhos), o que deixa sempre
    chegar de qualquer sítio a qualquer outro (Robbins). As que são a única
    ligação entre duas partes (pontes) ficam nos dois sentidos — nelas o
    site dá a vez a um de cada vez. No fim confirma-se que cada troço se
    alcança de uma porta e chega a uma porta; um que não, volta aos dois
    sentidos.
    """
    import sys
    sys.setrecursionlimit(20000)
    viz = collections.defaultdict(list)
    for k, e in enumerate(arestas):
        if e[2] & CARRO and e[0] != e[1]:
            viz[e[0]].append((e[1], k)); viz[e[1]].append((e[0], k))
    ordem, low, rumo, pontes = {}, {}, {}, set()

    def fundo(u, via):
        ordem[u] = low[u] = len(ordem)
        for w, k in viz[u]:
            if k == via:
                continue
            if w not in ordem:
                rumo[k] = (u, w); fundo(w, k)
                low[u] = min(low[u], low[w])
                if low[w] > ordem[u]:
                    pontes.add(k)
            elif ordem[w] < ordem[u]:
                rumo[k] = (u, w); low[u] = min(low[u], ordem[w])
    for n in list(portas) + list(viz):
        if n not in ordem:
            fundo(n, None)
    mudadas = []
    for k, e in enumerate(arestas):
        if e[2] & CARRO and not e[5] and e[3] < UMA_SO_FAIXA and k in rumo and k not in pontes:
            e[5] = 1 if rumo[k] == (e[0], e[1]) else -1
            mudadas.append(k)

    def alcance(para_tras):
        v = collections.defaultdict(list)
        for e in arestas:
            if not e[2] & CARRO:
                continue
            a, b = (e[1], e[0]) if para_tras else (e[0], e[1])
            if e[5] >= 0: v[a].append(b)
            if e[5] <= 0: v[b].append(a)
        vistos, fila = set(portas), list(portas)
        while fila:
            n = fila.pop()
            for m in v[n]:
                if m not in vistos:
                    vistos.add(m); fila.append(m)
        return vistos
    for _ in range(50):
        de, para = alcance(False), alcance(True)
        mal = [k for k in mudadas if arestas[k][5] and not (
            (arestas[k][0] if arestas[k][5] > 0 else arestas[k][1]) in de and
            (arestas[k][1] if arestas[k][5] > 0 else arestas[k][0]) in para)]
        if not mal:
            break
        for k in mal:
            arestas[k][5] = 0
    n_unico = sum(1 for k in mudadas if arestas[k][5])
    m_unico = sum(len(arestas[k][4]) // 3 for k in mudadas if arestas[k][5])
    estreitas = [k for k, e in enumerate(arestas) if e[2] & CARRO and not e[5] and e[3] < UMA_SO_FAIXA]
    print(f"sentido único: {n_unico} troços estreitos ({m_unico} m); "
          f"nos dois sentidos, um de cada vez: {len(estreitas)} ({sum(len(arestas[k][4]) // 3 for k in estreitas)} m)")


def main():
    dentro = onde_ha_bairro()
    nos = [na_cena(*p) for p in rede["nos"]]
    # O desenho das ruas tem muitos pares de pontos a poucos centímetros um
    # do outro que não ficaram ligados: juntam-se (senão a rede parte-se ao meio).
    mesmo = list(range(len(nos)))

    def raiz(n):
        while mesmo[n] != n:
            mesmo[n] = mesmo[mesmo[n]]; n = mesmo[n]
        return n
    xy = np.array(nos)
    for i, j in cKDTree(xy).query_pairs(JUNTAR_PONTOS_M):
        mesmo[raiz(i)] = raiz(j)
    print(f"pontos juntados: {sum(raiz(n) != n for n in range(len(nos)))}")
    trocos = []
    for a, b, comp, larg, tipo, meio, *_ in rede["trocos"]:
        a, b = raiz(a), raiz(b)
        if a == b and not meio:
            continue
        pts = [nos[a]] + [na_cena(*p) for p in meio] + [nos[b]]
        trocos.append(dict(a=a, b=b, larg=larg, tipo=tipo, pts=reamostrar(pts)))
    estradas = [tr["pts"] for tr in trocos if tr["tipo"] == 0]
    todos_da_estrada = np.concatenate(estradas)

    def passeio(p):
        d = np.min(np.hypot(p[:, None, 0] - todos_da_estrada[None, :, 0], p[:, None, 1] - todos_da_estrada[None, :, 1]), axis=1)
        return np.mean(d < PASSEIO_M) > 0.7

    # Os nós da saída: os da rede que se usam, e as pontas novas das estradas
    # cortadas à beira do bairro.
    saida_nos, ids, porta = [], {}, []

    def no(chave, x, z, e_porta=False):
        if chave not in ids:
            ids[chave] = len(saida_nos); saida_nos.append([round(x, 2), round(z, 2)]); porta.append(False)
        if e_porta:
            porta[ids[chave]] = True
        return ids[chave]

    arestas = []
    CARRO, PE = 1, 2

    def juntar(ka, kb, pts, uso, larg, sentido=0):
        if len(pts) < 2:
            return
        a = no(ka, *pts[0], e_porta=isinstance(ka, tuple)); b = no(kb, *pts[-1], e_porta=isinstance(kb, tuple))
        flat = []
        for x, z in pts:
            flat += [round(float(x), 2), round(chao(x, z), 2), round(float(z), 2)]
        arestas.append([a, b, uso, round(larg, 1), flat, sentido])

    cortes = 0
    rotunda = rotundas(trocos, dentro)
    for k, tr in enumerate(trocos):
        p = tr["pts"]
        if k in rotunda:
            # (uma rotunda fica sempre inteira, mesmo com um bocado fora)
            juntar(tr["a"], tr["b"], p, CARRO, 7.0, rotunda[k])
        elif tr["tipo"] == 0:
            # Só os bocados sobre o bairro; cada ponta cortada é uma porta.
            ok = np.array([dentro(x, z) for x, z in p])
            if not ok.any():
                continue
            i = 0
            while i < len(p):
                if not ok[i]:
                    i += 1; continue
                j = i
                while j + 1 < len(p) and ok[j + 1]:
                    j += 1
                # (um troço inteiro fica sempre; um bocado cortado, só se tiver 15 m)
                if (i == 0 and j == len(p) - 1) or (j - i) * PASSO >= 15:
                    ka = tr["a"] if i == 0 else ("porta", k, i)
                    kb = tr["b"] if j == len(p) - 1 else ("porta", k, j)
                    juntar(ka, kb, p[i:j + 1], CARRO, 7.0)
                    cortes += (i > 0) + (j < len(p) - 1)
                i = j + 1
        else:
            uso = PE
            if tr["tipo"] in (1, 2) and tr["larg"] >= LARGURA_DE_UM_CARRO and not passeio(p):
                uso |= CARRO
            if tr["tipo"] == 3:
                uso |= CARRO
            juntar(tr["a"], tr["b"], p, uso, tr["larg"])

    # As pontas soltas das estradas (onde o OpenStreetMap acaba, ou a estrada
    # some debaixo do bairro) também são portas.
    viz = collections.defaultdict(list)
    for e in arestas:
        if e[2] & CARRO:  # (uma porta, ou o alcance, contam-se sem sentido)
            viz[e[0]].append(e[1]); viz[e[1]].append(e[0])
    for e in arestas:
        if e[3] == 7.0:
            for n in (e[0], e[1]):
                if len(viz[n]) == 1:
                    porta[n] = True
    # Os carros só andam na parte da rede deles que chega a uma porta.
    alcance, fila = set(), [n for n in range(len(saida_nos)) if porta[n]]
    alcance.update(fila)
    while fila:
        n = fila.pop()
        for m in viz[n]:
            if m not in alcance:
                alcance.add(m); fila.append(m)
    for e in arestas:
        if e[2] & CARRO and not (e[0] in alcance and e[1] in alcance):
            e[2] &= ~CARRO
    arestas = [e for e in arestas if e[2]]
    usados = sorted({e[0] for e in arestas} | {e[1] for e in arestas})
    novo = {n: i for i, n in enumerate(usados)}
    for e in arestas:
        e[0], e[1] = novo[e[0]], novo[e[1]]
    sentidos_unicos(arestas, [novo[n] for n in usados if porta[n]], CARRO)
    saida = dict(
        versao=2,
        fonte="scripts/vida/caminhos.py e carros.py; ruas de public/navegacao/rede.json",
        usos={"carro": CARRO, "pessoa": PE},
        nos=[saida_nos[n] for n in usados],
        portas=[novo[n] for n in usados if porta[n]],
        arestas=arestas,
        carros=json.load(open(os.path.join(AQUI, "carros.json"), encoding="utf-8")),
    )
    for c in saida["carros"]:
        c["pasta"] = "vida/carros/" + c["nome"] + "/"
    caminho = os.path.join(PUB, "vida", "vida.json")
    json.dump(saida, open(caminho, "w", encoding="utf-8"), separators=(",", ":"), ensure_ascii=False)
    m_carro = sum(len(e[4]) // 3 for e in arestas if e[2] & CARRO) * PASSO
    m_pe = sum(len(e[4]) // 3 for e in arestas if e[2] & PE) * PASSO
    print(f"{len(saida['nos'])} nós, {len(arestas)} troços, {len(saida['portas'])} portas ({cortes} cortes); "
          f"carros {m_carro:.0f} m, pessoas {m_pe:.0f} m; {os.path.getsize(caminho) // 1024} KB")


if __name__ == "__main__":
    main()
