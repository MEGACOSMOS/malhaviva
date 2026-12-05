"""Os carros que andam pelo bairro, tirados do próprio bairro.

O voo do drone apanhou dezenas de carros estacionados. Os que ficaram mais
bem feitos em 3D — inteiros de todos os lados, sem bocados de chão nem de
parede agarrados — saem daqui como manchas soltas, cada um na sua pasta, e
o site põe-nos a andar pelas ruas (public/vida.mjs).

Como foram escolhidos (2026-12-05): procuraram-se no nível fino do bairro
(public/splat_v2/0_*) as saliências com forma de carro — 1 a 2,3 m acima
do chão, 3,3 a 5,4 m de comprido, 1,4 a 2,3 m de largo —, viram-se de
cima no ortofotomapa (138 sítios, uns 80 carros) e de lado, um a um,
recortados. Ficaram estes nove: cores e feitios diferentes, e os mais
nítidos de lado; e depois mais dezanove, para haver muitos mais.

Para cada um:
  - o chão à volta: um plano ajustado ao ponto mais baixo de cada meio
    metro num anel de 1,8 m à volta do carro;
  - o eixo e o tamanho do carro: das manchas do corpo (0,4 m acima do chão
    para cima, só a peça inteira que está no meio — um carro encostado não
    conta), pelos eixos principais e pelos quantis 2,5–97,5 %;
  - ficam as manchas dentro da caixa (mais 20 cm), entre 5 cm do chão e o
    tejadilho, sem as que são chão: as deitadas abaixo de 45 cm, as da cor
    do chão à volta abaixo de 70 cm, as verdes abaixo de 1 m (erva), as
    maiores do que 60 cm e as soltas no ar (menos de 3 vizinhas a 30 cm).
O carro fica com o meio da caixa, ao nível do chão, na origem; a rotação
das manchas não muda (os ficheiros guardam-nas como vieram), por isso o
site roda-o pelo `rumo` e endireita-o pelo `plano` do chão de onde veio.

Uso: python -P scripts/vida/carros.py
Escreve public/vida/carros/<nome>/ (SOG) e a lista em
scripts/vida/carros.json (lida por caminhos.py, que faz public/vida/vida.json).
"""
import glob, json, os, sys
import numpy as np, cv2
from scipy.spatial import cKDTree
from PIL import Image

AQUI = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.normpath(os.path.join(AQUI, "..", ".."))
sys.path.insert(0, os.path.join(SITE, "scripts", "malha"))
from sog import escrever_sog  # noqa: E402

SPLAT = os.path.join(SITE, "public", "splat_v2")
SAIDA = os.path.join(SITE, "public", "vida", "carros")

# Os escolhidos: o sítio (x, z da cena, o meio do carro visto de cima), o
# rumo aproximado do comprido (graus, de x para z) e para que lado do
# comprido fica a frente (+1: para o lado do rumo; −1: para o lado oposto),
# vista nas fotografias de lado.
CARROS = [
    # nome,              x,        z,      rumo,   frente
    ("monovolume-cinza",  7.875,    87.0,    0.0,    -1),
    ("utilitario-cinza",  189.715,  84.62,  -36.87,  -1),
    ("carrinha-prata",    193.674,  81.244, -40.601, -1),
    ("berlina-branca",    147.625,  109.875, 45.0,   -1),
    ("utilitario-azul",   -84.195,  171.865, -36.87, -1),
    ("jipe-preto",        -28.897,  -12.463, 75.964, -1),
    ("furgao-branco",     -31.962,  -30.532, 83.66,  -1),
    ("utilitario-prata",  -76.301,  179.321, -9.462, -1),
    ("utilitario-vermelho", -60.789, 218.659, -23.199, -1),
    # (mais 2026-12-05, a pedido de "muitos mais carros"; a frente destes
    # vista pelo perfil: o capô é mais baixo e mais comprido do que a traseira,
    # o que acertou nos nove de cima)
    ("jipe-verde",              -10.625, -126.0,    0.0,    +1),
    ("utilitario-branco",        48.025, -103.075, 63.435,  +1),
    ("carrinha-branca",        -132.625,  -93.5,  -90.0,    +1),
    ("utilitario-azul-escuro",  -40.75,   -66.375,  0.0,    -1),
    ("utilitario-cereja",      -152.671,  -49.588, 51.34,   -1),
    ("utilitario-preto",         56.183,  -10.413, 56.31,   +1),
    ("utilitario-bordeus",      -28.087,   -8.012, 71.565,  -1),
    ("berlina-azul-escura",    -149.522,    1.639, 57.995,  -1),
    ("furgoneta-branca",       -138.435,   12.545, -81.87,  +1),
    ("utilitario-cinza-claro",  -31.83,    16.185, -36.87,  +1),
    ("compacto-branco",        -149.83,    18.531, 60.945,  +1),
    ("berlina-cinza-azulada",  -136.288,   22.317, 56.31,   -1),
    ("berlina-perola",         -147.0,     23.25,  63.435,  +1),
    ("compacto-vermelho",        88.225,   31.575, 63.435,  -1),
    ("monovolume-prata",       -108.475,   34.3,   63.435,  -1),
    ("compacto-azul",          -121.925,   47.15,  63.435,  -1),
    ("jipe-preto-pequeno",      216.145,   60.985, -36.87,  -1),
    ("carro-da-capa-azul",       66.545,   84.685, 53.13,   -1),
    ("citadino-branco",         -62.425,  213.6,  -18.435,  -1),
]


def ler_nivel_fino():
    """As manchas do nível fino do bairro, nas coordenadas do ficheiro."""
    out = {k: [] for k in ("pos", "esc", "sh0", "alfa", "quat")}
    for d in sorted(glob.glob(os.path.join(SPLAT, "0_*"))):
        m = json.load(open(os.path.join(d, "meta.json"))); n = m["count"]
        img = lambda f: np.asarray(Image.open(os.path.join(d, f)).convert("RGBA")).reshape(-1, 4)[:n]
        lo, up = img("means_l.webp")[:, :3].astype(np.uint32), img("means_u.webp")[:, :3].astype(np.uint32)
        q = ((up << 8) | lo).astype(np.float64) / 65535
        mn, mx = np.array(m["means"]["mins"]), np.array(m["means"]["maxs"])
        v = mn + (mx - mn) * q
        out["pos"].append((np.sign(v) * (np.exp(np.abs(v)) - 1)).astype(np.float32))
        out["esc"].append(np.array(m["scales"]["codebook"], np.float32)[img("scales.webp")[:, :3]])
        s0 = img("sh0.webp")
        out["sh0"].append(np.array(m["sh0"]["codebook"], np.float32)[s0[:, :3]]); out["alfa"].append(s0[:, 3].copy())
        out["quat"].append(img("quats.webp").copy())
    return {k: np.concatenate(v) for k, v in out.items()}


def eixo_y_do_menor(quat, esc):
    """A componente vertical (y do ficheiro) do eixo mais curto de cada mancha
    — a normal de uma mancha achatada. Os quaterniões do SOG vêm em três
    componentes de 8 bits e o índice da maior no alfa (como o motor os lê)."""
    q = quat.astype(np.float64); r2 = np.sqrt(2)
    a, b, c = [(q[:, t] / 255 - 0.5) * r2 for t in range(3)]
    d = np.sqrt(np.maximum(0, 1 - (a * a + b * b + c * c))); m = q[:, 3].astype(int) - 252
    qx = np.select([m == 0, m == 1, m == 2, m == 3], [a, d, b, b])
    qy = np.select([m == 0, m == 1, m == 2, m == 3], [b, b, d, c])
    qz = np.select([m == 0, m == 1, m == 2, m == 3], [c, c, c, d])
    qw = np.select([m == 0, m == 1, m == 2, m == 3], [d, a, a, a])
    e = np.argmin(esc, 1)
    return np.select([e == 0, e == 1, e == 2],
                     [2 * (qx * qy + qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qx * qw)])


def recortar(d, X, Y, Z, x, z, rumo):
    perto = np.flatnonzero((np.abs(X - x) < 7) & (np.abs(Z - z) < 7))
    dx, dz, y = X[perto] - x, Z[perto] - z, Y[perto]
    cor, alfa, esc = d["sh0"][perto], d["alfa"][perto], d["esc"][perto]

    def eixos(r):
        u = np.array([np.cos(r), np.sin(r)])
        return u, np.array([-u[1], u[0]])

    def chao_em(L, W, u, v):
        pu, pv = dx * u[0] + dz * u[1], dx * v[0] + dz * v[1]
        dentro = (np.abs(pu) < L / 2 + 0.3) & (np.abs(pv) < W / 2 + 0.3)
        anel = ~dentro & (np.abs(pu) < L / 2 + 2.1) & (np.abs(pv) < W / 2 + 2.1) & (alfa > 100)
        ax, az, ay = dx[anel], dz[anel], y[anel]
        cel = (np.floor(ax / 0.5) * 1000 + np.floor(az / 0.5)).astype(np.int64)
        o = np.lexsort((ay, cel)); cs = cel[o]; prim = np.r_[True, cs[1:] != cs[:-1]]
        gx, gz, gy = ax[o][prim], az[o][prim], ay[o][prim]
        A = np.c_[gx, gz, np.ones_like(gx)]; fica = np.ones(len(gx), bool)
        for _ in range(6):
            coef, *_ = np.linalg.lstsq(A[fica], gy[fica], rcond=None)
            res = gy - A @ coef
            fica = np.abs(res) < max(0.08, 2.5 * np.median(np.abs(res[fica])))
        return coef, anel, pu, pv

    # 1.ª volta: caixa larga, para achar o corpo; 2.ª: a caixa à medida dele.
    r = np.deg2rad(rumo); L, W = 5.6, 2.6
    for volta in range(2):
        u, v = eixos(r)
        coef, anel, pu, pv = chao_em(L, W, u, v)
        hy = y - (coef[0] * dx + coef[1] * dz + coef[2])
        corpo = (np.abs(pu) < L / 2) & (np.abs(pv) < W / 2) & (hy > 0.4) & (hy < 2.6) & (alfa > 128)
        p = np.c_[dx[corpo], dz[corpo]]
        # Só a peça inteira que está no meio: um carro encostado ao lado, ou
        # um muro, fica de fora (uma frincha de 30 cm separa-os).
        g = np.floor((p + 7) / 0.15).astype(int); G = np.zeros((94, 94), np.uint8)
        G[g[:, 1], g[:, 0]] = 1
        G = cv2.morphologyEx(G, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
        # (e o que só se agarra por um fio — um poste, um retrovisor do
        # vizinho — também: abre-se antes de separar, e volta-se a alargar.)
        G = cv2.morphologyEx(G, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
        _, rot = cv2.connectedComponents(G)
        rot = cv2.dilate(rot.astype(np.uint16), np.ones((5, 5), np.uint8)).astype(np.int32)
        alvo = rot[g[:, 1], g[:, 0]]
        conta = np.bincount(alvo[np.hypot(p[:, 0], p[:, 1]) < 1.2], minlength=rot.max() + 1); conta[0] = 0
        p = p[alvo == np.argmax(conta)]
        c0 = np.median(p, 0)
        _, _, vt = np.linalg.svd(p - c0, full_matrices=False)
        eixo = vt[0] if np.dot(vt[0], u) >= 0 else -vt[0]
        r = np.arctan2(eixo[1], eixo[0]); u, v = eixos(r)
        qu = (p - c0) @ u; qv = (p - c0) @ v
        u0, u1 = np.percentile(qu, [2.5, 97.5]); v0, v1 = np.percentile(qv, [2.5, 97.5])
        meio = c0 + u * (u0 + u1) / 2 + v * (v0 + v1) / 2
        x, z = x + meio[0], z + meio[1]
        dx, dz = dx - meio[0], dz - meio[1]
        L, W = u1 - u0, v1 - v0
    coef, anel, pu, pv = chao_em(L, W, u, v)
    chao = coef[0] * dx + coef[1] * dz + coef[2]
    hy = y - chao
    M = 0.2
    dentro = (np.abs(pu) < L / 2 + M) & (np.abs(pv) < W / 2 + M)
    nucleo = (np.abs(pu) < L / 2 - 0.3) & (np.abs(pv) < W / 2 - 0.2) & (hy > 0.3)
    tecto = np.percentile(hy[nucleo], 97)
    fica = dentro & (hy > 0.05) & (hy < tecto + 0.15) & (esc.max(1) < np.log(0.6))
    # O chão: manchas deitadas cá em baixo,
    deitada = (np.exp(esc.min(1)) < 0.5 * np.exp(np.median(esc, 1))) & \
        (np.abs(eixo_y_do_menor(d["quat"][perto], esc)) > 0.8)
    fica &= ~(deitada & (hy < 0.45))
    # e as da cor do chão à volta (terra, erva, sombra), mais perto dele.
    amostra = cor[anel & (np.abs(hy) < 0.2)]
    if len(amostra) > 400:
        amostra = amostra[np.random.default_rng(0).choice(len(amostra), 400, replace=False)]
    baixas = np.flatnonzero(fica & (hy < 0.7))
    if len(amostra) and len(baixas):
        dist = np.min(np.linalg.norm(cor[baixas][:, None, :] - amostra[None, :, :], axis=2), axis=1)
        fica[baixas[dist < np.where(hy[baixas] < 0.35, 0.22, 0.12)]] = False
    # A erva agarrada às rodas (nenhum destes carros é verde),
    rgb = 0.5 + 0.28209479 * cor
    fica &= ~((hy < 1.0) & (rgb[:, 1] > rgb[:, 0] + 0.04) & (rgb[:, 1] > rgb[:, 2] + 0.04))
    # e as manchas soltas no ar, longe das outras.
    k = np.flatnonzero(fica)
    pts = np.c_[dx[k], y[k], dz[k]]
    vizinhas = cKDTree(pts).query_ball_point(pts, 0.3, return_length=True)
    fica[k[vizinhas < 4]] = False
    # E o que fica à parte do carro (um caixote, uma pessoa ao lado): só os
    # grupos com pelo menos um décimo das manchas do maior, ligados a 35 cm.
    k = np.flatnonzero(fica)
    pts = np.c_[dx[k], y[k], dz[k]]
    pares = cKDTree(pts).query_pairs(0.35, output_type="ndarray")
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    _, grupo = connected_components(coo_matrix((np.ones(len(pares)), (pares[:, 0], pares[:, 1])), shape=(len(k), len(k))), directed=False)
    tam = np.bincount(grupo)
    fica[k[tam[grupo] < 0.1 * tam.max()]] = False
    i = perto[fica]
    centro = np.array([x, coef[2], z])
    # Ficheiro: x, −y, −z da cena (ver a entidade gsplat-scene em index.html).
    cena = np.c_[X[i] - x, Y[i] - centro[1], Z[i] - z]
    pos = np.c_[cena[:, 0], -cena[:, 1], -cena[:, 2]].astype(np.float32)
    return i, pos, dict(rumo=float(np.rad2deg(r)), plano=[float(coef[0]), float(coef[1])],
                        comprimento=round(float(L), 2), largura=round(float(W), 2),
                        altura=round(float(tecto), 2), de=[round(x, 2), round(float(centro[1]), 2), round(z, 2)])


def main():
    d = ler_nivel_fino()
    P = d["pos"]; X, Y, Z = P[:, 0], -P[:, 1], -P[:, 2]
    lista = []
    for nome, x, z, rumo, frente in CARROS:
        i, pos, info = recortar(d, X, Y, Z, x, z, rumo)
        pasta = os.path.join(SAIDA, nome)
        for f in glob.glob(os.path.join(pasta, "*")):
            os.remove(f)
        b = escrever_sog(pasta, pos, d["esc"][i], d["sh0"][i], d["alfa"][i], d["quat"][i])
        info.update(nome=nome, frente=frente, manchas=int(len(i)), bytes=int(b))
        lista.append(info)
        print(f"{nome:22s} {len(i):5d} manchas {b // 1024:3d} KB  {info['comprimento']} × {info['largura']} × {info['altura']} m")
    json.dump(lista, open(os.path.join(AQUI, "carros.json"), "w", encoding="utf-8"), indent=1, ensure_ascii=False)


if __name__ == "__main__":
    main()
