# Tira o efeito das árvores no chão da navegação (public/navegacao/chao.bin).
#
# O chão usado para pousar o traço do caminho até uma casa é calculado em
# reconhecer.py a partir da superfície vista de cima pelo drone. Onde há
# árvores grandes por cima ou à beira de uma rua, a copa pode entrar como
# semente de chão e puxar a altura vários metros para cima — fazendo a fita
# do percurso trepar pelas árvores.
#
# Este passo identifica as árvores no modelo 3D do próprio site (as manchas
# das árvores da malha e as manchas verdes altas do splat, sem apanhar erva
# rasteira), aproveita eventuais manchas de chão não-verde visíveis por baixo
# da copa, e resolve a equação de Laplace (ΔH = 0) nas zonas de copa — que
# liga de forma lisa o chão de um lado ao do outro sem nunca criar picos nem
# levantar vales reais (o resultado nunca fica acima do chão original).
#
#     python -P scripts/navegacao/chao-sem-arvores.py
#
import glob, json, math, os, sys
import cv2
import numpy as np
from PIL import Image
from scipy import sparse
from scipy.sparse.linalg import spsolve

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from comum import PUBLICO, SAIDA

RAIO_DA_TERRA = 6378137.0


def ler_sog(pasta, com_cor=False):
    """Lê as posições (na cena: x, -y, -z) — e opcionalmente cor e alfa — de uma pasta SOG."""
    m = json.load(open(os.path.join(pasta, "meta.json"), encoding="utf8"))
    n = m["count"]
    img = lambda f: np.asarray(Image.open(os.path.join(pasta, f)).convert("RGBA")).reshape(-1, 4)[:n]
    lo = img("means_l.webp")[:, :3].astype(np.uint32)
    up = img("means_u.webp")[:, :3].astype(np.uint32)
    q = ((up << 8) | lo).astype(np.float64) / 65535.0
    mn, mx = np.array(m["means"]["mins"]), np.array(m["means"]["maxs"])
    v = mn + (mx - mn) * q
    p = (np.sign(v) * (np.exp(np.abs(v)) - 1)).astype(np.float32)
    pos = np.stack([p[:, 0], -p[:, 1], -p[:, 2]], axis=1)
    if not com_cor:
        return pos
    s0 = img("sh0.webp")
    cor = np.clip(0.5 + 0.2820948 * np.array(m["sh0"]["codebook"], np.float32)[s0[:, :3]], 0, 1)
    return pos, cor, s0[:, 3]


def pasta_arvores():
    """A pasta das manchas das árvores da versão activa da malha, se existir."""
    malha_json = os.path.join(PUBLICO, "malha", "malha.json")
    if os.path.exists(malha_json):
        info = json.load(open(malha_json, encoding="utf8"))
        arv = info.get("arvores")
        if isinstance(arv, dict) and arv.get("ficheiro"):
            p = os.path.dirname(os.path.join(PUBLICO, "malha", arv["ficheiro"]))
            if os.path.exists(os.path.join(p, "meta.json")):
                return p
    return None


def laplace_inpaint(H, mascara):
    """Resolve ΔH = 0 nas células marcadas, ligando lisamente o contorno."""
    nz, nx = H.shape
    ys, xs = np.where(mascara)
    n_u = len(ys)
    if n_u == 0:
        return H.copy()
    ids = np.full((nz, nx), -1, np.int32)
    ids[ys, xs] = np.arange(n_u)
    rows, cols, vals = [], [], []
    rhs = np.zeros(n_u, np.float64)
    for idx in range(n_u):
        j, i = ys[idx], xs[idx]
        deg = 0
        for dj, di in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            jj, ii = j + dj, i + di
            if 0 <= jj < nz and 0 <= ii < nx:
                deg += 1
                nid = ids[jj, ii]
                if nid >= 0:
                    rows.append(idx)
                    cols.append(nid)
                    vals.append(-1.0)
                else:
                    rhs[idx] += H[jj, ii]
        rows.append(idx)
        cols.append(idx)
        vals.append(float(deg))
    A = sparse.csc_matrix((vals, (rows, cols)), shape=(n_u, n_u))
    out = H.copy()
    out[ys, xs] = spsolve(A, rhs)
    return out


def main():
    rede_path = os.path.join(SAIDA, "rede.json")
    chao_path = os.path.join(SAIDA, "chao.bin")
    rede = json.load(open(rede_path, encoding="utf8"))
    reg = rede["cena"]["registo"]
    chao = rede["cena"]["chao"]
    nx, nz = chao["colunas"], chao["linhas"]
    x0, z0, passo = chao["x0"], chao["z0"], chao["passo"]
    base, escala = chao["base"], chao["escala"]
    H_orig = np.fromfile(chao_path, dtype="<i2").reshape(nz, nx) * escala + base

    def to_grid(p):
        i = np.floor((p[:, 0] - x0) / passo + 0.5).astype(int)
        j = np.floor((p[:, 2] - z0) / passo + 0.5).astype(int)
        m = (i >= 0) & (i < nx) & (j >= 0) & (j < nz)
        return i[m], j[m], m

    # 1. Manchas das árvores da malha (já filtradas por altura > 1,5 m e verde).
    arv_cnt = np.zeros((nz, nx), np.int32)
    p_arv = pasta_arvores()
    if p_arv:
        arv = ler_sog(p_arv, com_cor=False)
        ai, aj, _ = to_grid(arv)
        np.add.at(arv_cnt, (aj, ai), 1)
        print("árvores da malha: %d manchas (%s)" % (len(arv), p_arv), flush=True)

    # 2. Manchas do nível 1 do splat do bairro (cor e alturas por célula).
    pastas = sorted(glob.glob(os.path.join(PUBLICO, "splat", "1_*")))
    if not pastas:
        pastas = sorted(glob.glob(os.path.join(PUBLICO, "splat_v2", "1_*")))
    pos_l, cor_l, alfa_l = [], [], []
    for d in pastas:
        p, c, a = ler_sog(d, com_cor=True)
        pos_l.append(p)
        cor_l.append(c)
        alfa_l.append(a)
    pos = np.concatenate(pos_l)
    cor = np.concatenate(cor_l)
    alfa = np.concatenate(alfa_l)
    ok = alfa > 100
    pos, cor = pos[ok], cor[ok]
    exg = (2 * cor[:, 1] - cor[:, 0] - cor[:, 2]) / (cor.sum(1) + 1e-6)
    print("splat nível 1: %d manchas opacas" % len(pos), flush=True)

    si, sj, sm = to_grid(pos)
    flat_idx = sj * nx + si
    order = np.argsort(flat_idx, kind="mergesort")
    s_idx = flat_idx[order]
    s_y = pos[sm, 1][order]
    s_g = (exg[sm] > 0.03)[order]
    uniq, start, counts = np.unique(s_idx, return_index=True, return_counts=True)

    y_p10 = np.full(nz * nx, np.nan, np.float32)
    y_p90 = np.full(nz * nx, np.nan, np.float32)
    ng_cnt = np.zeros(nz * nx, np.int32)
    ng_p25 = np.full(nz * nx, np.nan, np.float32)
    ng_p50 = np.full(nz * nx, np.nan, np.float32)
    g_all = np.zeros(nz * nx, np.float32)
    g_top = np.zeros(nz * nx, np.float32)
    sp_cnt = np.zeros(nz * nx, np.int32)

    for u, st, cnt in zip(uniq, start, counts):
        sp_cnt[u] = cnt
        if cnt < 3:
            continue
        ys = s_y[st:st + cnt]
        gs = s_g[st:st + cnt]
        p10, p50, p90 = np.percentile(ys, [10, 50, 90])
        y_p10[u] = p10
        y_p90[u] = p90
        g_all[u] = gs.mean()
        top = ys >= p50
        g_top[u] = gs[top].mean() if top.any() else 0.0
        ng_ys = ys[~gs]
        ng_cnt[u] = len(ng_ys)
        if len(ng_ys) >= 3:
            ng_p25[u], ng_p50[u] = np.percentile(ng_ys, [25, 50])

    y_p10 = y_p10.reshape(nz, nx)
    y_p90 = y_p90.reshape(nz, nx)
    ng_cnt = ng_cnt.reshape(nz, nx)
    ng_p25 = ng_p25.reshape(nz, nx)
    ng_p50 = ng_p50.reshape(nz, nx)
    g_all = g_all.reshape(nz, nx)
    g_top = g_top.reshape(nz, nx)
    sp_cnt = sp_cnt.reshape(nz, nx)

    # 3. Calibrar a diferença entre chao.bin e o 25.º percentil das manchas
    #    não-verdes em estradas limpas e planas (para as âncoras por baixo de
    #    copas assentarem exatamente à mesma cota do chão de chao.bin).
    s, R, t = reg["s"], reg["R"], reg["t"]

    def na_cena(lat, lon):
        E = RAIO_DA_TERRA * lon * math.pi / 180.0
        N = RAIO_DA_TERRA * math.log(math.tan(math.pi / 4.0 + lat * math.pi / 360.0))
        a = (E - t[0]) / s
        b = (N - t[1]) / s
        return R[0][0] * a + R[1][0] * b, -(R[0][1] * a + R[1][1] * b)

    road_mask = np.zeros((nz, nx), bool)
    nos = rede["nos"]
    for tr in rede["trocos"]:
        pts = [na_cena(*nos[tr[0]])] + [na_cena(*p) for p in tr[5]] + [na_cena(*nos[tr[1]])]
        for k in range(len(pts) - 1):
            xa, za = pts[k]
            xb, zb = pts[k + 1]
            d = math.hypot(xb - xa, zb - za)
            steps = max(1, int(math.ceil(d)))
            for st in range(steps + 1):
                u = st / steps
                x, z = xa + (xb - xa) * u, za + (zb - za) * u
                i = int(round((x - x0) / passo))
                j = int(round((z - z0) / passo))
                if 0 <= i < nx and 0 <= j < nz:
                    road_mask[j, i] = True

    bare_road = road_mask & (sp_cnt >= 10) & (g_all < 0.05) & ((y_p90 - y_p10) < 0.6)
    bias25 = float(np.nanmedian(H_orig[bare_road] - ng_p25[bare_road])) if bare_road.any() else 0.35
    print("diferença nas ruas limpas (chao - ng_p25): %+.3f m (%d células)" % (bias25, int(bare_road.sum())), flush=True)

    # 4. Máscara de árvores altas (exclui erva rasteira!).
    k30 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15))
    H_open = cv2.dilate(cv2.erode(H_orig.astype(np.float32), k30), k30)

    tall_green = (sp_cnt >= 3) & ((g_top > 0.25) | (g_all > 0.25)) & (
        ((y_p90 - y_p10) > 1.5) |
        (y_p90 > H_open + 1.8) |
        (H_orig > y_p10 + 0.8)
    )
    trees = (arv_cnt >= 2) | tall_green
    trees_closed = cv2.morphologyEx(trees.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8)) > 0
    # Dilata 4 m (2 células) para apanhar a rampa que o alisamento de reconhecer.py deixou à volta das copas.
    mask = cv2.dilate(trees_closed.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))) > 0
    near_tree = cv2.dilate(trees_closed.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))) > 0
    mask |= near_tree & (H_orig > H_open + 1.2)
    print("células de árvores: %d, máscara dilatada: %d" % (int(trees.sum()), int(mask.sum())), flush=True)

    # 5. Primeiro passo de Laplace (prior suave das zonas de árvores).
    H_prior = laplace_inpaint(H_orig, mask)

    # 6. Âncoras de chão não-verde visíveis por baixo das copas (ex.: caminhos em vales arborizados).
    ng_est = ng_p25 + bias25
    under_ground = (
        mask &
        (ng_cnt >= 3) &
        np.isfinite(ng_est) &
        ((ng_p50 - ng_p25) < 1.2) &
        (ng_est < y_p90 - 1.5) &
        (ng_est < H_prior - 0.15) &
        (ng_est > H_prior - 4.0)
    )
    print("âncoras de chão por baixo das copas: %d" % int(under_ground.sum()), flush=True)

    # 7. Segundo passo de Laplace com as âncoras, nunca acima do chão original,
    #    e alisamento leve só na zona alterada para tirar vincos no contorno.
    H_seed = np.where(under_ground, ng_est, H_orig)
    H_lap2 = laplace_inpaint(H_seed, mask & ~under_ground)
    H_new = np.minimum(H_orig, H_lap2)
    H_smooth = cv2.GaussianBlur(H_new.astype(np.float32), (0, 0), 0.8)
    blend = cv2.GaussianBlur(mask.astype(np.float32), (0, 0), 1.0)
    H_final = H_new * (1.0 - blend) + np.minimum(H_orig, H_smooth) * blend

    diff = H_final - H_orig
    alteradas = np.abs(diff) > 0.05
    print("células alteradas (>5 cm): %d, descida máxima: %.2f m, subida máxima: %.2f m" % (
        int(alteradas.sum()), float(-diff.min()), float(diff.max())), flush=True)

    cm = np.round((H_final - base) / escala).astype("<i2")
    cm.tofile(chao_path)
    print("gravado %s" % chao_path, flush=True)


if __name__ == "__main__":
    main()
