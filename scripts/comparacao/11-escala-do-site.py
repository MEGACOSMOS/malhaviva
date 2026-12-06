# A escala do mapa do site (public/escala.mjs), medida contra o LiDAR.
#
# Faz duas coisas, e escreve-as em public/escala/:
#
#  1. A superfície do LiDAR (o MDS de 50 cm: o chão, os telhados e as copas
#     das árvores) posta na cena do site: uma grelha regular em x, z da cena,
#     com o y da superfície em cada nó. É nela que a escala procura o que
#     está no meio do ecrã. (Com o MDT, o chão nu, a escala de uma vista com
#     um telhado ou uma árvore no meio saía 5 a 20 % ao lado do que se vê:
#     medido no site contra o ponto do bairro desenhado no meio do ecrã.)
#  2. Quanto mede, em metros verdadeiros no terreno, um metro da cena, de
#     lado e de frente (uma matriz 2×2, porque o modelo do drone não tem de
#     ter exatamente a mesma escala nas duas direções).
#
# A cadeia, de uma ponta à outra:
#   cena direita (o que o site mostra)
#     → cena torta (desfaz-se a rotação de public/endireitar.mjs)
#     → modelo (X = x, Y = −z, Z = y − DESNIVEL_DO_SITE)
#     → EPSG:3857 pelo registo (registo/registo.json)
#     → EPSG:3763 (PT-TM06, o sistema do LiDAR)
#     → posição no LiDAR: mais a deformação afim medida pelo 5-horizontal.py
#   e a altura: a do LiDAR passa a altura do modelo pelo ajuste do
#   3-vertical.py (o que usa todos os pontos fora das zonas que mudaram).
#
# Precisa de vertical.json e horizontal.json na pasta de trabalho (correr
# antes o 3-vertical.py e o 5-horizontal.py, como diz o README).
import numpy as np, json, os, rasterio
from rasterio.warp import transform
from scipy import ndimage
from caminhos import *

PRODUTO = 'MDS'      # a superfície vista de cima (o 'MDT' seria o chão nu)
PASSO = 4.0          # metros da cena entre nós da grelha
SUAVE = 4.0          # o modelo é alisado numa janela deste tamanho (m) antes de ser lido
ALCANCE = 1000.0     # a grelha cobre no máximo isto à volta do meio da cena
CENTIMETROS = 0.01   # cada passo da altura guardada
ONDULACAO_GEOIDE = 55.0   # m; a altura elipsoidal ≈ ortométrica + isto (Lisboa ~ 55 m)
RAIO_TERRA = 6371000.0
# O modelo que o site mostra (gs_optimizado.ply) não está no mesmo sítio, em
# altura, que o gs_full.ply com que se mediu tudo: as mesmas elipsoides, mas
# com a altura subida 52,99 m (e os eixos trocados: y = −Z − 52,99, z = Y,
# que os 180° em X da cena desfazem). Medido elipsoide a elipsoide: em 2000
# tiradas dos dois ficheiros, a diferença é sempre exatamente esta.
DESNIVEL_DO_SITE = 52.99

SAIDA = os.path.join(REPO, 'public', 'escala')
os.makedirs(SAIDA, exist_ok=True)

reg = json.load(open(REGISTO))
s_reg = reg['s']; R_reg = np.array(reg['R']); t_reg = np.array(reg['t'])
V = json.load(open('vertical.json'))['ajuste_total']
Hz = json.load(open('horizontal.json'))['afim']
a1 = json.load(open(ALTURA_SITE))['a1']

# ---- A rotação de public/endireitar.mjs (cena torta → cena direita) ----
B, C = a1['b'], a1['c']
comp = np.hypot(np.hypot(-B, 1), -C)
cx, cy, cz = -B / comp, 1 / comp, -C / comp
ang = np.arccos(cy); eixo = np.hypot(cz, cx); meio = np.sin(ang / 2) / eixo
qx, qy, qz, qw = -cz * meio, 0.0, cx * meio, np.cos(ang / 2)
ROT = np.array([
    [1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qz * qw), 2 * (qx * qz + qy * qw)],
    [2 * (qx * qy + qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qx * qw)],
    [2 * (qx * qz - qy * qw), 2 * (qy * qz + qx * qw), 1 - 2 * (qx * qx + qy * qy)]])
print('inclinação tirada pelo site (°)', np.degrees(ang))


def modelo_para_3763(X, Y):
    """Coordenadas do modelo (X, Y) → posição no LiDAR (E, N em EPSG:3763)."""
    M = (s_reg * (R_reg @ np.stack([X, Y]))).T + t_reg
    lon, lat = transform('EPSG:3857', 'EPSG:4326', M[:, 0].tolist(), M[:, 1].tolist())
    E, N = transform('EPSG:4326', 'EPSG:3763', lon, lat)
    E = np.array(E); N = np.array(N)
    A = np.array(Hz['matriz']); t = np.array(Hz['t'])
    d = A @ np.stack([E - Hz['E0'], N - Hz['N0']]) + t[:, None]
    return E + d[0], N + d[1], np.array(lat)


def cena_para_3763(x, y, z):
    """Cena direita → (E, N) no LiDAR, e as coordenadas da cena torta."""
    torta = ROT.T @ np.stack([x, y, z])
    E, N, lat = modelo_para_3763(torta[0], -torta[2])
    return E, N, torta, lat


# ---- O MDS das duas quadrículas, num mosaico só, alisado ----
fontes = [rasterio.open(lidar_raster(PRODUTO, n)) for n in QUADRICULAS]
esq = min(f.bounds.left for f in fontes); dir_ = max(f.bounds.right for f in fontes)
baixo = min(f.bounds.bottom for f in fontes); topo = max(f.bounds.top for f in fontes)
res = fontes[0].res[0]
W = int(round((dir_ - esq) / res)); H = int(round((topo - baixo) / res))
mdt = np.full((H, W), np.nan, np.float32)
for f in fontes:
    a = f.read(1).astype(np.float32)
    a[a == f.nodata] = np.nan
    i0 = int(round((topo - f.bounds.top) / res)); j0 = int(round((f.bounds.left - esq) / res))
    mdt[i0:i0 + a.shape[0], j0:j0 + a.shape[1]] = a
ok = np.isfinite(mdt)
k = int(round(SUAVE / res))
soma = ndimage.uniform_filter(np.where(ok, mdt, 0), k)
peso = ndimage.uniform_filter(ok.astype(np.float32), k)
liso = np.where(peso > 0.2, soma / np.maximum(peso, 1e-6), np.nan)
print(PRODUTO, W, 'x', H, 'células de', res, 'm; sem dados', 1 - ok.mean())


def ler_mdt(E, N):
    col = (E - esq) / res - 0.5; lin = (topo - N) / res - 0.5
    dentro = (col >= 0) & (col <= W - 1) & (lin >= 0) & (lin <= H - 1)
    h = ndimage.map_coordinates(liso, [lin, col], order=1, mode='nearest', cval=np.nan)
    h[~dentro] = np.nan
    return h


def altura_do_modelo(H_, E, N):
    """Altura do LiDAR → o y da cena torta, pelo ajuste do 3-vertical (feito no gs_full.ply)."""
    return (H_ - V['b'] * (E - V['E0']) - V['c'] * (N - V['N0']) - V['d']) / V['a'] + DESNIVEL_DO_SITE


# ---- A grelha, na cena direita ----
# Os cantos das quadrículas na cena, para saber até onde ir.
def p3763_para_modelo(E, N):
    lon, lat = transform('EPSG:3763', 'EPSG:4326', list(E), list(N))
    X3857, Y3857 = transform('EPSG:4326', 'EPSG:3857', lon, lat)
    M = np.stack([X3857, Y3857], 1) - t_reg
    XY = (M / s_reg) @ R_reg     # R⁻¹ = Rᵀ
    return XY[:, 0], XY[:, 1]


cE = np.array([esq, dir_, dir_, esq]); cN = np.array([baixo, baixo, topo, topo])
mX, mY = p3763_para_modelo(cE, cN)
xmin = max(-ALCANCE, np.floor(mX.min() / PASSO) * PASSO); xmax = min(ALCANCE, np.ceil(mX.max() / PASSO) * PASSO)
zmin = max(-ALCANCE, np.floor((-mY).min() / PASSO) * PASSO); zmax = min(ALCANCE, np.ceil((-mY).max() / PASSO) * PASSO)
xs = np.arange(xmin, xmax + PASSO / 2, PASSO); zs = np.arange(zmin, zmax + PASSO / 2, PASSO)
gx, gz = np.meshgrid(xs, zs)
x = gx.ravel(); z = gz.ravel()
print('grelha', len(xs), 'x', len(zs), 'nós, de', (xmin, zmin), 'a', (xmax, zmax))

# O y de cada nó: a rotação mexe um nada o ponto de lado conforme a altura,
# por isso repete-se até a altura não mudar.
y = np.full(len(x), -3.0)
for volta in range(6):
    E, N, torta, _ = cena_para_3763(x, y, z)
    h = ler_mdt(E, N)
    zm = altura_do_modelo(h, E, N)
    direita = ROT @ np.stack([torta[0], zm, torta[2]])
    novo = direita[1]
    mud = np.nanmax(np.abs(novo - y)) if np.isfinite(novo).any() else 0
    y = np.where(np.isfinite(novo), novo, y)
    print('volta', volta, 'maior mudança (m)', round(float(mud), 5))
valido = np.isfinite(h)
print('nós com LiDAR', valido.mean())
# Fora das quadrículas, o nó leva a altura do nó com LiDAR mais perto.
grelha = y.reshape(gx.shape).copy(); v2 = valido.reshape(gx.shape)
_, (ii, jj) = ndimage.distance_transform_edt(~v2, return_indices=True)
grelha = grelha[ii, jj]

base = float(np.floor(grelha.min()))
q = np.round((grelha - base) / CENTIMETROS)
assert q.max() < 65535
q.astype('<u2').tofile(os.path.join(SAIDA, 'terreno.bin'))

# ---- Quanto mede um metro da cena ----
# Na altura do chão no meio da cena: pequenos passos de lado (x) e de frente
# (z) levados pela cadeia toda até ao LiDAR. Os metros da quadrícula PT-TM06
# não são os do terreno: divide-se pelo fator de escala da projeção ali
# (medido pela distância no elipsóide) e passa-se do elipsóide para a altura
# do chão.
y0 = float(grelha[np.argmin(np.abs(zs)), np.argmin(np.abs(xs))])
L = 50.0
pts = np.array([[-L, y0, 0], [L, y0, 0], [0, y0, -L], [0, y0, L]], float).T
E, N, _, lat = cena_para_3763(*pts)
lonlat = transform('EPSG:3763', 'EPSG:4326', list(E), list(N))
lon_, lat_ = np.radians(lonlat[0]), np.radians(lonlat[1])
a_el = 6378137.0; f_el = 1 / 298.257222101; e2 = f_el * (2 - f_el)


def elipsoide(i, j):
    phi = (lat_[i] + lat_[j]) / 2; w = np.sqrt(1 - e2 * np.sin(phi) ** 2)
    Mr = a_el * (1 - e2) / w ** 3; Nr = a_el / w
    return np.hypot(Mr * (lat_[j] - lat_[i]), Nr * np.cos(phi) * (lon_[j] - lon_[i]))


k_tm = np.hypot(E[1] - E[0], N[1] - N[0]) / elipsoide(0, 1)
H0 = float(ler_mdt(np.array([E.mean()]), np.array([N.mean()]))[0])
altura = 1 + (H0 + ONDULACAO_GEOIDE) / RAIO_TERRA
fator = altura / k_tm
# Matriz: (dx, dz) da cena → (leste, norte) em metros do terreno.
G = np.array([[(E[1] - E[0]) / (2 * L), (E[3] - E[2]) / (2 * L)],
              [(N[1] - N[0]) / (2 * L), (N[3] - N[2]) / (2 * L)]]) * fator
de_lado = np.hypot(*G[:, 0]); de_frente = np.hypot(*G[:, 1])
print('fator de escala PT-TM06 ali', k_tm, '; altura', H0, 'm →', altura)
print('um metro da cena: de lado (x)', de_lado, 'm; de frente (z)', de_frente, 'm')

meta = dict(
    ficheiro='terreno.bin',
    fonte='LiDAR DGT julho de 2024, ' + PRODUTO + ' 50 cm, quadrículas ' + ', '.join(map(str, QUADRICULAS)) + ' (CC BY 4.0)',
    feito_por='scripts/comparacao/11-escala-do-site.py',
    x0=float(xs[0]), z0=float(zs[0]), passo=PASSO, colunas=len(xs), linhas=len(zs),
    base=base, escala=CENTIMETROS,
    metros=[[round(float(v), 7) for v in linha] for linha in G],
    metrosPorUnidade=round(float((de_lado + de_frente) / 2), 7),
    chaoNoMeio=round(y0, 3)
)
json.dump(meta, open(os.path.join(SAIDA, 'terreno.json'), 'w'), indent=1)
print('escrito', SAIDA, os.path.getsize(os.path.join(SAIDA, 'terreno.bin')), 'bytes')
print({k_: v for k_, v in meta.items() if k_ not in ('fonte',)})
