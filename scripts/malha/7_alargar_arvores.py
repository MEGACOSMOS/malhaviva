"""Passo 7 — mais splat à volta das árvores.

As manchas das árvores (passos 4 e 6) acabam rente à copa: à volta fica a
malha, onde a copa foi baixada como um pano e a fotografia esticada se nota.
Este passo alarga a zona de manchas: à volta da zona das árvores que já está
no site, até D metros (argumento; por omissão 2), entram também todas as
manchas do bairro (não só as verdes) — o chão, os quintais, os beirais.

Não precisa do MipMap nem dos intermédios: parte só do que está no site.
  - a zona das árvores = onde estão as manchas das árvores da versão de origem
    (meia em meia célula de meio metro, fechada 1,5 m);
  - o cimo e o chão vêm da malha da versão de origem (o chão é o cimo aberto
    com um disco de 30 m, como no passo 4) e o contorno é o dela (encolhido
    meio metro), por isso nada sai do bairro;
  - as manchas são as do mesmo nível do splat (public/splat/1_*): do chão
    (−0,5 m) até 1,5 m acima do cimo, sem as soltas maiores do que 1,5 m.
As manchas das árvores que já lá estavam ficam todas.

A malha não muda: as peças continuam as da versão de origem; só as árvores
vão para a versão nova, e o índice (malha.json) passa a apontar para elas.

Uso: python scripts/malha/7_alargar_arvores.py <origem> <destino> [D] [nível]
     python scripts/malha/7_alargar_arvores.py v8 v9 2
"""
import glob, importlib.util, json, os, sys
import numpy as np, cv2
from PIL import Image
from scipy.spatial import cKDTree
from comum import PUBLICO, TRABALHO
from sog import escrever_sog

ORIGEM, DESTINO = sys.argv[1], sys.argv[2]
D = float(sys.argv[3]) if len(sys.argv) > 3 else 2.0
NIVEL = sys.argv[4] if len(sys.argv) > 4 else "1"
PASTA_MALHA = os.path.join(PUBLICO, "malha")
R = 0.5

# O leitor de peças .glb do passo 6 (sem lhe correr o principal).
_argv = sys.argv; sys.argv = sys.argv[:1]
_e = importlib.util.spec_from_file_location("passo6", os.path.join(os.path.dirname(__file__), "6_aparar_contorno.py"))
passo6 = importlib.util.module_from_spec(_e); _e.loader.exec_module(passo6); sys.argv = _argv


def ler_sog(pasta):
    """Um splat SOG v2: posições, escalas (log), cor, opacidade, rotação."""
    m = json.load(open(os.path.join(pasta, "meta.json"))); n = m["count"]
    img = lambda f: np.asarray(Image.open(os.path.join(pasta, f)).convert("RGBA")).reshape(-1, 4)[:n]
    lo, up = img("means_l.webp")[:, :3].astype(np.uint32), img("means_u.webp")[:, :3].astype(np.uint32)
    q = ((up << 8) | lo).astype(np.float64) / 65535
    mn, mx = np.array(m["means"]["mins"]), np.array(m["means"]["maxs"])
    v = mn + (mx - mn) * q
    s0 = img("sh0.webp")
    return {"pos": (np.sign(v) * (np.exp(np.abs(v)) - 1)).astype(np.float32),
            "esc": np.array(m["scales"]["codebook"], np.float32)[img("scales.webp")[:, :3]],
            "sh0": np.array(m["sh0"]["codebook"], np.float32)[s0[:, :3]],
            "alfa": s0[:, 3].copy(), "quat": img("quats.webp").copy()}


def juntar(partes):
    return {c: np.concatenate([p[c] for p in partes]) for c in partes[0]}


# --- a malha da origem (na cena: x, y cima, z) ---
pecas = [passo6.ler_glb_bytes(open(f, "rb").read())
         for f in sorted(glob.glob(os.path.join(PASTA_MALHA, ORIGEM, "bairro_*.glb")))]
P = np.concatenate([p[3] for p in pecas])
X0, Z0 = float(np.floor(P[:, 0].min())) - 5, float(np.floor(P[:, 2].min())) - 5
W = int((P[:, 0].max() + 5 - X0) / R); H = int((P[:, 2].max() + 5 - Z0) / R)
cel = lambda x, z: (((x - X0) / R).astype(int), ((z - Z0) / R).astype(int))

coberto = np.zeros((H, W), np.uint8)
cimo = np.full(W * H, -np.inf, np.float32)
rng = np.random.default_rng(0)
for _, _, _, Pp, F, _ in pecas:
    T = Pp[F]
    for t in ((np.stack(cel(T[:, :, 0].ravel(), T[:, :, 2].ravel()), 1).reshape(-1, 3, 2))):
        cv2.fillConvexPoly(coberto, t.astype(np.int32), 1)
    amostras = [T.reshape(-1, 3)]
    for _ in range(6):
        r = rng.random((len(T), 2)); m = r.sum(1) > 1; r[m] = 1 - r[m]
        amostras.append(T[:, 0] + r[:, :1] * (T[:, 1] - T[:, 0]) + r[:, 1:] * (T[:, 2] - T[:, 0]))
    A = np.concatenate(amostras); i, j = cel(A[:, 0], A[:, 2])
    np.maximum.at(cimo, j * W + i, A[:, 1].astype(np.float32))
cimo = cimo.reshape(H, W)
tem = np.isfinite(cimo)
cimo = np.where(tem, cimo, cv2.dilate(np.where(tem, cimo, -1e4).astype(np.float32), np.ones((5, 5), np.uint8)))
dentro = cv2.erode(coberto, np.ones((3, 3), np.uint8)).astype(bool)
base = np.where(tem, cimo, 200).astype(np.float32)
k30 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (61, 61))
chao = cv2.GaussianBlur(cv2.dilate(cv2.erode(base, k30), k30), (0, 0), 6)

# --- a zona das árvores que já está no site ---
velhas = ler_sog(os.path.join(PASTA_MALHA, ORIGEM, "arvores"))
vx, vz = velhas["pos"][:, 0], -velhas["pos"][:, 2]
vi, vj = cel(vx, vz)
zona = np.zeros((H, W), np.uint8); zona[vj, vi] = 1
zona = cv2.morphologyEx(zona, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
# O cimo das copas: a mancha opaca mais alta das árvores, por célula.
op = velhas["alfa"] > 64
topo = np.full(W * H, -np.inf, np.float32)
np.maximum.at(topo, vj[op] * W + vi[op], (-velhas["pos"][op, 1]).astype(np.float32))
topo = cv2.dilate(topo.reshape(H, W), np.ones((3, 3), np.uint8))
teto = np.maximum(cimo, topo) + 1.5

lado = int(round(D / R)) * 2 + 1
larga = cv2.dilate(zona, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (lado, lado))).astype(bool) & dentro
print("zona das árvores: %.0f m² -> com %g m à volta: %.0f m²" % (zona.sum() * R * R, D, larga.sum() * R * R))

# --- as manchas do bairro nessa zona ---
s = juntar([ler_sog(d) for d in sorted(glob.glob(os.path.join(PUBLICO, "splat", NIVEL + "_*")))])
x, y, z = s["pos"][:, 0], -s["pos"][:, 1], -s["pos"][:, 2]
i, j = cel(x, z); ok = (i >= 0) & (i < W) & (j >= 0) & (j < H)
i, j = np.clip(i, 0, W - 1), np.clip(j, 0, H - 1)
sel = (ok & larga[j, i] & (y > chao[j, i] - 0.5) & (y < teto[j, i])
       & (np.exp(s["esc"].max(1)) < 1.5))

# As que já lá estavam: as mesmas manchas do splat (ao centímetro); as que
# não se encontrarem entram tal como estão.
dist, qual = cKDTree(s["pos"]).query(velhas["pos"], distance_upper_bound=0.02)
achadas = np.isfinite(dist)
sel[qual[achadas]] = True
k = np.where(sel)[0]
sobra = np.where(~achadas)[0]
print("manchas: %d antes, %d agora (%d das antigas não encontradas, juntas à parte)"
      % (len(velhas["pos"]), len(k) + len(sobra), len(sobra)))
novas = juntar([{c: s[c][k] for c in s}, {c: velhas[c][sobra] for c in velhas}])

pasta = os.path.join(PASTA_MALHA, DESTINO, "arvores")
bytes_ = escrever_sog(pasta, novas["pos"], novas["esc"], novas["sh0"], novas["alfa"], novas["quat"])
print("escrito %s — %.2f MB" % (pasta, bytes_ / 1e6))
caminho = os.path.join(PASTA_MALHA, "malha.json")
indice = json.load(open(caminho))
indice["arvores"] = {"ficheiro": DESTINO + "/arvores/meta.json", "bytes": int(bytes_), "manchas": int(len(novas["pos"]))}
json.dump(indice, open(caminho, "w"), indent=1)

vis = np.zeros((H, W, 3), np.uint8); vis[dentro] = 60; vis[larga] = (0, 140, 255); vis[zona.astype(bool)] = (0, 200, 0)
cv2.imwrite(os.path.join(TRABALHO, "zona_arvores_%s.png" % DESTINO), vis)  # verde: árvores; laranja: o alargamento
