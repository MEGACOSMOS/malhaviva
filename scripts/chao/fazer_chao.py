# O chão à volta do bairro, em malha poligonal.
#
# Gera public/edificios/chao.bin (+ .json), no mesmo formato dos prédios
# (scripts/edificios/construir.py), que o site desenha com o mesmo véu
# (public/edificios.mjs).
#
# Alturas: terreno (MDT, 50 cm) do voo LiDAR da DGT de julho de 2024,
# levado para o "cima" torto do modelo do drone com o mesmo altura.json
# dos prédios (o site endireita os dois juntos, ver endireitar.mjs).
# Dentro do bairro em manchas não há chão: ele já lá está. Na orla onde as
# manchas se esbatem, o chão entra por baixo delas, um pouco mais fundo,
# para não as tapar.
#
#   python scripts/chao/fazer_chao.py
#
# Variáveis de ambiente: MALHAVIVA_LIDAR (pasta com os MDT-50cm-*.tif;
# todas as quadrículas que lá estiverem são usadas), RAIO_MAX (720),
# TRIANGULOS (alvo depois de simplificar).
import glob, json, math, os, sys
import numpy as np
import rasterio
from rasterio.merge import merge
from rasterio.warp import transform as tr
from scipy import ndimage as ndi
from scipy.ndimage import map_coordinates, binary_fill_holes, distance_transform_edt
import pyfqmr

AQUI = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(AQUI, "..", ".."))
LIDAR = os.environ.get("MALHAVIVA_LIDAR",
                       os.path.join(REPO, "..", "..", "..", "Dados", "LiDAR DGT 2024"))
REG = os.path.join(REPO, "scripts", "comparacao", "registo", "registo.json")
ALT = os.path.join(REPO, "scripts", "edificios", "altura.json")
META = os.path.join(REPO, "public", "splat", "lod-meta.json")
SAIDA = os.path.join(REPO, "public", "edificios")

RAIO_MAX = float(os.environ.get("RAIO_MAX", 720))
ALVO = int(os.environ.get("TRIANGULOS", 90000))
E = 760.0     # metros para cada lado da origem
P = 1.0       # passo da grelha antes de simplificar

# --------------------------------------------------------------- cena <-> geo
reg = json.load(open(REG, encoding="utf8"))
s = reg["s"]; R = np.array(reg["R"]); t = np.array(reg["t"]); RT = 6378137.0
alt = json.load(open(ALT))["a1"]

n = int(2 * E / P) + 1
c = np.arange(n) * P - E                 # vértices da grelha
xx, zz = np.meshgrid(c, c)               # linhas = z, colunas = x
# os prédios usam a grelha da DGT meio metro para sul (altura.json,
# "deslocamento_linhas": -1 na grelha de 0,5 m): o mesmo aqui.
zs = zz + 0.5
X = np.stack([xx.ravel(), -zs.ravel()])
m = s * (R @ X) + t[:, None]
lon = np.degrees(m[0] / RT)
lat = np.degrees(2 * np.arctan(np.exp(m[1] / RT)) - math.pi / 2)
ex, ny = tr("EPSG:4326", "EPSG:3763", lon, lat)
ex = np.asarray(ex).reshape(xx.shape); ny = np.asarray(ny).reshape(xx.shape)

tifs = sorted(glob.glob(os.path.join(LIDAR, "MDT-50cm-*.tif")))
if not tifs:
    sys.exit("Sem MDT em " + LIDAR)
print("quadrículas:", [os.path.basename(f) for f in tifs])
fs = [rasterio.open(f) for f in tifs]
a, aff = merge(fs, nodata=-999)
a = a[0].astype(np.float32)
falta = a <= -998
# alisa meio metro de ruído (o chão do LiDAR tem grão de carros, muros
# baixos) antes de descer para 1 m
a2 = np.where(falta, 0, a)
w = ndi.gaussian_filter((~falta).astype(np.float32), 1.0)
a2 = ndi.gaussian_filter(a2, 1.0) / np.maximum(w, 1e-6)
col = (ex - aff.c) / aff.a - 0.5
lin = (ny - aff.f) / aff.e - 0.5
mdt = map_coordinates(a2, [lin, col], order=1, cval=np.nan, mode="constant")
fa = map_coordinates(falta.astype(np.float32), [lin, col], order=1, cval=1, mode="constant")
mdt[fa > 0.01] = np.nan

# --------------------------------------------- onde o bairro em manchas se vê
# (como scripts/edificios/mascara_site.py: grelha de 4 m, 90 m de esbatimento)
CEL = 4.0; LARG = 90.0
meta = json.load(open(META))
folhas = []
def rec(no):
    if not no.get("children"):
        if "bound" in no: folhas.append(no["bound"])
        return
    for f in no["children"]: rec(f)
rec(meta["tree"])
pl = np.array([(b["min"][0], b["max"][0], -b["max"][2], -b["min"][2]) for b in folhas])
minX, maxX = pl[:, 0].min(), pl[:, 1].max(); minZ, maxZ = pl[:, 2].min(), pl[:, 3].max()
folga = int(np.ceil(160 / CEL)) + 2
ncol = int(np.ceil((maxX - minX) / CEL)) + 2 * folga
nlin = int(np.ceil((maxZ - minZ) / CEL)) + 2 * folga
oX = minX - folga * CEL; oZ = minZ - folga * CEL
ter = np.zeros((nlin, ncol), bool)
for x0, x1, z0, z1 in pl:
    ia = int((x0 - oX) // CEL); ib = int((x1 - oX) // CEL)
    ic = int((z0 - oZ) // CEL); id_ = int((z1 - oZ) // CEL)
    ter[ic:id_ + 1, ia:ib + 1] = True
ter = binary_fill_holes(ter)
v = np.clip(distance_transform_edt(ter) * CEL / LARG, 0, 1)
v = v * v * (3 - 2 * v)
vis = map_coordinates(v.astype(np.float32), [(zz - oZ) / CEL - 0.5, (xx - oX) / CEL - 0.5], order=1, cval=0)


def cena_y(altitude, x, z):
    return altitude + alt["b"] * x + alt["c"] * z + alt["d"]


# ------------------------------------------------------------------- malha
r = np.hypot(xx, zz)
# Dentro do bairro, onde as manchas já estão inteiras, não há chão. Fica um
# pouco por dentro dessa linha, para não haver frincha.
ok = np.isfinite(mdt) & (r <= RAIO_MAX) & (vis < 0.97)
cel = ok[:-1, :-1] & ok[1:, :-1] & ok[:-1, 1:] & ok[1:, 1:]
# tira ilhotas e buracos pequenos
cel = ndi.binary_opening(cel, iterations=2)
lab, nl = ndi.label(cel)
if nl > 1:
    tam = ndi.sum(cel, lab, range(1, nl + 1))
    cel = np.isin(lab, 1 + np.flatnonzero(tam >= 2000))
usado = np.zeros_like(ok)
usado[:-1, :-1] |= cel; usado[1:, :-1] |= cel; usado[:-1, 1:] |= cel; usado[1:, 1:] |= cel
ids = -np.ones(ok.shape, np.int64)
ids[usado] = np.arange(usado.sum())
# Na orla, o chão desce até 0,6 m por baixo do das manchas
y = cena_y(mdt, xx, zz) - 0.05 - 0.6 * vis
V = np.stack([xx[usado], y[usado], zz[usado]], 1).astype(np.float64)
li, cj = np.nonzero(cel)
a00 = ids[li, cj]; a01 = ids[li, cj + 1]; a10 = ids[li + 1, cj]; a11 = ids[li + 1, cj + 1]
# virados para cima (y): com x para a direita e z para a frente (sul),
# (a00, a10, a01) tem normal +y
F = np.concatenate([np.stack([a00, a10, a01], 1), np.stack([a01, a10, a11], 1)]).astype(np.int32)
print("antes de simplificar:", len(V), "vértices", len(F), "triângulos")

simp = pyfqmr.Simplify()
simp.setMesh(V, F)
simp.simplify_mesh(target_count=ALVO, aggressiveness=5, preserve_border=True, verbose=False)
V, F, _ = simp.getMesh()
V = np.asarray(V, np.float64); F = np.asarray(F, np.int64)
print("depois:", len(V), "vértices", len(F), "triângulos")

# confere: erro de altura da malha simplificada contra a grelha
amostra = np.random.default_rng(3).choice(len(F), min(20000, len(F)), replace=False)
cent = V[F[amostra]].mean(1)
gi = (cent[:, 2] + E) / P; gj = (cent[:, 0] + E) / P
yg = map_coordinates(np.nan_to_num(y, nan=0), [gi, gj], order=1)
err = np.abs(cent[:, 1] - yg)
print("erro de altura nos centros: mediana %.3f m, p95 %.3f m, máx %.2f m" % (np.median(err), np.percentile(err, 95), err.max()))

# ------------------------------------------------------------------- cor
# Preto, puxado ao tom do fundo do site (5, 5, 10), mas visível (pedidos de
# 11/12/2026): um cinzento muito escuro com a luz de sudoeste dos prédios,
# para o relevo se ler por baixo do véu, e o mesmo esbatimento para o fundo
# ao longe.
FUNDO = np.array([5, 5, 10], np.float32)
SOL = np.array([-0.55, 0.62, 0.56]); SOL /= np.linalg.norm(SOL)
TOM = np.array([62, 62, 70], np.float32)
ysm = ndi.gaussian_filter(np.nan_to_num(y, nan=np.nanmean(y)), 3.0)
gz, gx = np.gradient(ysm, P)
nrm = np.stack([-gx, np.ones_like(gx), -gz], -1)
nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)
gi = (V[:, 2] + E) / P; gj = (V[:, 0] + E) / P
nv = np.stack([map_coordinates(nrm[..., k], [gi, gj], order=1) for k in range(3)], 1)
nv /= np.linalg.norm(nv, axis=1, keepdims=True)
# plano = 1; virado ao sol até ~1,6; de costas até ~0,3
luz = np.clip(0.3 + 1.6 * (np.clip(nv @ SOL, 0, 1) - 0.3) / 0.7, 0.3, 1.7)
cor = TOM[None, :] * luz[:, None]
d = np.hypot(V[:, 0], V[:, 2])
tt = np.clip((d - 380) / (RAIO_MAX - 380), 0, 1); tt = tt * tt * (3 - 2 * tt)
cor = cor * (1 - 0.6 * tt[:, None]) + FUNDO * 0.6 * tt[:, None]
cor = np.clip(cor, 0, 255).astype(np.uint8)

# ------------------------------------------------------------------ escrita
pos = V.astype(np.float32)
os.makedirs(SAIDA, exist_ok=True)
mn = pos.min(0); mx = pos.max(0)
esc = (mx - mn) / 65535.0
q = np.round((pos - mn) / esc).astype(np.uint16)
cores = np.concatenate([cor, np.full((len(cor), 1), 255, np.uint8)], 1)
i32 = len(pos) > 65535
with open(os.path.join(SAIDA, "chao.bin"), "wb") as f:
    f.write(q.tobytes()); f.write(cores.tobytes())
    f.write(F.astype(np.uint32 if i32 else np.uint16).tobytes())
json.dump({
    "versao": 1,
    "vertices": int(len(pos)), "triangulos": int(len(F)),
    "indices32": bool(i32),
    "minimo": [float(v) for v in mn], "escala": [float(v) for v in esc],
    "quadriculas": [os.path.basename(f) for f in tifs],
    "fontes": "Alturas: DGT, LiDAR 2024 (MDT 50 cm), CC BY 4.0.",
}, open(os.path.join(SAIDA, "chao.json"), "w", encoding="utf8"), ensure_ascii=False, indent=1)
print("bytes", os.path.getsize(os.path.join(SAIDA, "chao.bin")))
