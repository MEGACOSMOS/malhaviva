# Exatidão horizontal: em quadrados de 32 m, quanto é preciso deslocar a superfície do modelo
# para coincidir com a do LiDAR (correlação de fase das arestas, com precisão abaixo do píxel).
import numpy as np, cv2, json
from scipy import ndimage
from caminhos import *
z = np.load('mudanca.npz'); DL, DM, mud, cs = z['DL'], z['DM'], z['mud'], float(z['cs'])
x0, y0 = float(z['x0']), float(z['y0'])
def arestas(D):
    a = np.where(np.isfinite(D), D, np.nan)
    m = np.isfinite(a); fill = ndimage.distance_transform_edt(~m, return_distances=False, return_indices=True)
    a = a[tuple(fill)]
    gx = ndimage.sobel(a, 1); gy = ndimage.sobel(a, 0)
    return np.hypot(gx, gy)
GL, GM = arestas(DL), arestas(DM)
valido = np.isfinite(DL) & np.isfinite(DM) & ~ndimage.binary_dilation(mud, iterations=2)
T = 64  # 32 m
win = cv2.createHanningWindow((T, T), cv2.CV_64F)
res = []
H, W = DL.shape
for i in range(0, H - T, T // 2):
    for j in range(0, W - T, T // 2):
        v = valido[i:i + T, j:j + T]
        if v.mean() < 0.6: continue
        a = np.clip(GL[i:i + T, j:j + T], 0, 20) * v; b = np.clip(GM[i:i + T, j:j + T], 0, 20) * v
        if a.std() < 1: continue
        (dx, dy), resp = cv2.phaseCorrelate(b.astype(np.float64), a.astype(np.float64), win)
        if resp < 0.15 or abs(dx) > 6 or abs(dy) > 6: continue
        res.append((x0 + (j + T / 2) * cs, y0 + (i + T / 2) * cs, dx * cs, dy * cs, resp))
r = np.array(res)
print('quadrados', len(r))
# convenção: (dx, dy) = quanto o modelo tem de andar para coincidir com o LiDAR (leste, norte)
dE = r[:, 2]; dN = r[:, 3]   # linhas crescem para norte porque y0 é o mínimo
def ic(f, n=2000):
    rng = np.random.default_rng(3); return np.percentile([f(rng.integers(0, len(r), len(r))) for _ in range(n)], [2.5, 97.5]).tolist()
out = dict(n=len(r), media_E=dE.mean(), media_N=dN.mean(), mediana_E=np.median(dE), mediana_N=np.median(dN),
           dp_E=dE.std(ddof=1), dp_N=dN.std(ddof=1),
           rmse_E=np.sqrt(np.mean(dE**2)), rmse_N=np.sqrt(np.mean(dN**2)),
           rmse_r=np.sqrt(np.mean(dE**2 + dN**2)), rmse_r_ic=ic(lambda k: np.sqrt(np.mean(dE[k]**2 + dN[k]**2))),
           desvio_medio=float(np.hypot(dE.mean(), dN.mean())),
           p95_r=np.percentile(np.hypot(dE, dN), 95), mediana_r=np.median(np.hypot(dE, dN)))
# Além do deslocamento fixo, uma deformação afim: se as diferenças crescem com
# a distância ao meio, o modelo tem outra escala (ou roda) em relação ao LiDAR.
#   dE = exx·(E−E0) + exy·(N−N0) + tE ;  dN = enx·(E−E0) + eny·(N−N0) + tN
E0, N0 = r[:, 0].mean(), r[:, 1].mean()
A = np.stack([r[:, 0] - E0, r[:, 1] - N0, np.ones(len(r))], 1)
def robusto(d):
    w = np.ones(len(d))
    for _ in range(10):
        sol = np.linalg.lstsq(A * w[:, None], d * w, rcond=None)[0]
        res = d - A @ sol; s_ = 1.4826 * np.median(np.abs(res)); w = (np.abs(res) < 3 * s_).astype(float)
    cov = np.linalg.inv((A * w[:, None]).T @ (A * w[:, None])) * np.sum((res * w) ** 2) / (w.sum() - 3)
    return sol, np.sqrt(np.diag(cov)), res
sE, eE, rE = robusto(dE); sN, eN, rN = robusto(dN)
afim = dict(E0=E0, N0=N0, matriz=[[sE[0], sE[1]], [sN[0], sN[1]]], t=[sE[2], sN[2]],
                   erro_matriz=[[eE[0], eE[1]], [eN[0], eN[1]]], rmse_r_depois=float(np.sqrt(np.mean(rE ** 2 + rN ** 2))))
print('afim', np.round(afim['matriz'], 5).tolist(), '±', np.round(afim['erro_matriz'], 5).tolist())
print({k: (np.round(v, 3) if not isinstance(v, list) else np.round(v, 3).tolist()) for k, v in out.items()})
out['afim'] = afim
json.dump(out, open('horizontal.json', 'w'), indent=1, default=float)
np.save('horizontal_quadrados.npy', r)
