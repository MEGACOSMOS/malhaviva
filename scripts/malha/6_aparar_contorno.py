"""Passo 6 — boolean de contorno fluido na malha poligonal (e nas árvores).

O contorno original (passo 1) segue a orla irregular das manchas do splat, com
dentes, reentrâncias e franjas à volta do bairro. Este passo calcula uma linha
de contorno contínua, orgânica e de curvas fluidas estritamente inscrita na
malha original (sem sair dela em ponto nenhum e comendo cerca de 4 % da área,
preservando todas as casas, estradas e a rotunda), e faz o corte booleano 3D
(interseção com o prisma vertical desse contorno) em cada peça `.glb` e nas
manchas das árvores.

O contorno fluido constrói-se em quatro passos:
  1. Abertura morfológica (`r_open = 13,5 m`) sobre `M − 0,55 m`: arredonda
     cantos salientes com raio uniforme (mantendo a rotunda intacta) e elimina
     línguas estreitas junto a reentrâncias.
  2. Fecho morfológico (`r_close = 28 m`): liga reentrâncias côncavas (como as
     da encosta verde e do canto noroeste) numa curva contínua.
  3. Filtragem gaussiana periódica ao longo do perímetro (`σ = 12 m`) para
     obter curvas C∞ fluidas e linhas contínuas sem quebras.
  4. Onda de empurrão escalar suave ao longo da própria normal interior da
     curva onde ela saia da barreira `M − 0,55 m`, garantindo 100 % de inclusão
     na malha sem criar vincos nem recortes duros.

As texturas KTX2 embutidas nas peças passam intactas (sem recomprimir nem
perder nitidez); apenas a geometria Draco (posições, UV e triângulos) e as
caixas do índice são refeitas.

Uso:
  python scripts/malha/6_aparar_contorno.py <versão_origem> <versão_destino>
  python scripts/malha/6_aparar_contorno.py git:HEAD:v6 v8
"""
import glob
import io
import json
import os
import struct
import subprocess
import sys

import cv2
import DracoPy
import numpy as np
import shapely
from PIL import Image
from scipy.ndimage import gaussian_filter1d
from shapely.geometry import (
    GeometryCollection,
    LineString,
    MultiLineString,
    MultiPolygon,
    Polygon,
)

from comum import PUBLICO, SITE
from sog import escrever_sog

ORIGEM = sys.argv[1] if len(sys.argv) > 1 else "git:HEAD:v6"
DESTINO = sys.argv[2] if len(sys.argv) > 2 else "v8"

PASTA_MALHA = os.path.join(PUBLICO, "malha")
PASTA_DESTINO = os.path.join(PASTA_MALHA, DESTINO)


def ler_glb_bytes(b):
    """Devolve (json_gltf, bytes_draco, bytes_imagem, P, F, UV) de um buffer .glb."""
    _, _, comp = struct.unpack("<4sII", b[:12])
    o = 12
    js = bin_ = None
    while o + 8 <= comp:
        cl, ct = struct.unpack("<II", b[o:o + 8])
        chunk = b[o + 8:o + 8 + cl]
        if ct == 0x4E4F534A:
            js = json.loads(chunk)
        elif ct == 0x004E4942:
            bin_ = chunk
        o += 8 + cl
    bv0 = js["bufferViews"][0]
    bv1 = js["bufferViews"][1]
    draco = bin_[bv0.get("byteOffset", 0):bv0.get("byteOffset", 0) + bv0["byteLength"]]
    img = bin_[bv1.get("byteOffset", 0):bv1.get("byteOffset", 0) + bv1["byteLength"]]
    d = DracoPy.decode(draco)
    P = np.asarray(d.points, np.float64)
    F = np.asarray(d.faces, np.int64).reshape(-1, 3)
    UV = np.asarray(d.tex_coord, np.float64)
    return js, draco, img, P, F, UV


def ler_git(ref, caminho_rel):
    return subprocess.check_output(["git", "show", f"{ref}:{caminho_rel}"], cwd=SITE)


def carregar_origem(origem):
    """Lê todas as peças .glb da origem (pasta em public/malha/ ou git:<ref>:<versao>)."""
    if origem.startswith("git:"):
        _, ref, ver = origem.split(":", 2)
        lista = subprocess.check_output(
            ["git", "ls-tree", "--name-only", ref, f"public/malha/{ver}/"], cwd=SITE
        ).decode().splitlines()
        glbs = sorted(c for c in lista if c.endswith(".glb"))
        lidos = [ler_glb_bytes(ler_git(ref, c)) for c in glbs]
        return lidos, ("git", ref, ver)
    pasta = os.path.join(PASTA_MALHA, origem)
    glbs = sorted(glob.glob(os.path.join(pasta, "bairro_*.glb")))
    lidos = [ler_glb_bytes(open(p, "rb").read()) for p in glbs]
    return lidos, ("dir", pasta)


def empacotar_glb(js, b):
    j = json.dumps(js, separators=(",", ":")).encode()
    j += b" " * (-len(j) % 4)
    b = bytes(b) + b"\0" * (-len(b) % 4)
    return (
        struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(j) + 8 + len(b))
        + struct.pack("<I4s", len(j), b"JSON")
        + j
        + struct.pack("<I4s", len(b), b"BIN\0")
        + b
    )


def reamostrar_fechada(pts, n):
    ls = LineString(np.vstack([pts, pts[0]]))
    L = ls.length
    return np.array([ls.interpolate(t * L / n).coords[0] for t in range(n)], dtype=np.float64), L


def area_com_sinal(q):
    return 0.5 * np.sum(q[:, 0] * np.roll(q[:, 1], -1) - np.roll(q[:, 0], -1) * q[:, 1])


def normais_interiores(q):
    t = np.roll(q, -1, axis=0) - np.roll(q, 1, axis=0)
    tn = np.hypot(t[:, 0], t[:, 1]) + 1e-9
    tx, tz = t[:, 0] / tn, t[:, 1] / tn
    sgn = 1.0 if area_com_sinal(q) > 0 else -1.0
    return np.column_stack([-sgn * tz, sgn * tx])


def calcular_contorno_fluido(
    pecas_geometria,
    margem=0.55,
    r_open=13.5,
    r_close=28.0,
    smooth_sigma_m=12.0,
    push_sigma_m=20.0,
    n_pts=1200,
):
    """Calcula um polígono C∞ fluido e estritamente inscrito na mancha da malha (plano XZ)."""
    all_P, all_F = [], []
    base = 0
    for P, F in pecas_geometria:
        all_P.append(P)
        all_F.append(F + base)
        base += len(P)
    P = np.concatenate(all_P)
    F = np.concatenate(all_F)

    R = 0.25
    x0 = float(np.floor(P[:, 0].min()) - 12.0)
    z0 = float(np.floor(P[:, 2].min()) - 12.0)
    x1 = float(np.ceil(P[:, 0].max()) + 12.0)
    z1 = float(np.ceil(P[:, 2].max()) + 12.0)
    W = int((x1 - x0) / R)
    H = int((z1 - z0) / R)

    mascara = np.zeros((H, W), np.uint8)
    tx = np.round((P[F, 0] - x0) / R).astype(np.int32)
    tz = np.round((P[F, 2] - z0) / R).astype(np.int32)
    pts = np.stack([tx, tz], axis=-1)
    for i in range(0, len(pts), 5000):
        cv2.fillPoly(mascara, list(pts[i:i + 5000]), 255)

    cs, _ = cv2.findContours(mascara, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    cnt = max(cs, key=cv2.contourArea)[:, 0, :].astype(np.float64)
    M_poly = Polygon(np.stack([x0 + cnt[:, 0] * R, z0 + cnt[:, 1] * R], 1)).buffer(0)
    if isinstance(M_poly, MultiPolygon):
        M_poly = max(M_poly.geoms, key=lambda g: g.area)

    O = M_poly.buffer(-margem)
    if isinstance(O, MultiPolygon):
        O = max(O.geoms, key=lambda g: g.area)

    O_mask = np.zeros((H, W), np.uint8)
    oxy = np.array(O.exterior.coords)
    opx = np.round(np.stack([(oxy[:, 0] - x0) / R, (oxy[:, 1] - z0) / R], 1)).astype(np.int32)
    cv2.fillPoly(O_mask, [opx], 255)

    dist_in = cv2.distanceTransform(O_mask, cv2.DIST_L2, 5) * R
    dist_out = cv2.distanceTransform(255 - O_mask, cv2.DIST_L2, 5) * R
    sdf = dist_in - dist_out

    def amostrar(xs, zs):
        fx = np.clip((xs - x0) / R, 0, W - 1.001)
        fz = np.clip((zs - z0) / R, 0, H - 1.001)
        ix = fx.astype(int)
        iz = fz.astype(int)
        dx = fx - ix
        dz = fz - iz
        return (
            sdf[iz, ix] * (1 - dx) * (1 - dz)
            + sdf[iz, ix + 1] * dx * (1 - dz)
            + sdf[iz + 1, ix] * (1 - dx) * dz
            + sdf[iz + 1, ix + 1] * dx * dz
        )

    # 1) Abertura morfológica: arredonda cantos e tira línguas estreitas
    p1 = O.buffer(-r_open, quad_segs=32).buffer(r_open, quad_segs=32)
    if isinstance(p1, MultiPolygon):
        p1 = max(p1.geoms, key=lambda g: g.area)

    # 2) Fecho morfológico: liga reentrâncias côncavas numa curva contínua
    p2 = p1.buffer(r_close, quad_segs=32).buffer(-r_close, quad_segs=32)
    if isinstance(p2, MultiPolygon):
        p2 = max(p2.geoms, key=lambda g: g.area)

    # 3) Suavização gaussiana periódica (curvas C∞ fluidas)
    q, L = reamostrar_fechada(np.array(p2.exterior.coords)[:-1], n_pts)
    if area_com_sinal(q) < 0:
        q = q[::-1].copy()
    ds = L / n_pts
    q = np.column_stack([
        gaussian_filter1d(q[:, 0], sigma=smooth_sigma_m / ds, mode="wrap"),
        gaussian_filter1d(q[:, 1], sigma=smooth_sigma_m / ds, mode="wrap"),
    ])
    q, L = reamostrar_fechada(q, n_pts)
    ds = L / n_pts

    # 4) Onda de empurrão escalar suave ao longo da própria normal interior da curva
    psig = push_sigma_m / ds
    for k in range(600):
        s = amostrar(q[:, 0], q[:, 1])
        viol = np.maximum(0.0, 0.15 - s)
        vmax = float(viol.max())
        if vmax < 1e-3:
            break
        onda = gaussian_filter1d(viol, sigma=psig, mode="wrap")
        wmax = float(onda.max()) + 1e-9
        passo = min(0.75, 0.55 * vmax)
        d = (passo / wmax) * onda
        q = q + d[:, None] * normais_interiores(q)

        if (k + 1) % 12 == 0:
            q, L = reamostrar_fechada(q, n_pts)
            ds = L / n_pts
            psig = push_sigma_m / ds
            qs = np.column_stack([
                gaussian_filter1d(q[:, 0], sigma=(0.45 * smooth_sigma_m) / ds, mode="wrap"),
                gaussian_filter1d(q[:, 1], sigma=(0.45 * smooth_sigma_m) / ds, mode="wrap"),
            ])
            q = 0.80 * q + 0.20 * qs

    # Polimento final suave mantendo inclusão estrita em O
    for _ in range(3):
        q, L = reamostrar_fechada(q, n_pts)
        ds = L / n_pts
        q = np.column_stack([
            gaussian_filter1d(q[:, 0], sigma=4.5 / ds, mode="wrap"),
            gaussian_filter1d(q[:, 1], sigma=4.5 / ds, mode="wrap"),
        ])
        for _ in range(150):
            s = amostrar(q[:, 0], q[:, 1])
            viol = np.maximum(0.0, 0.10 - s)
            vmax = float(viol.max())
            if vmax < 1e-3:
                break
            onda = gaussian_filter1d(viol, sigma=push_sigma_m / ds, mode="wrap")
            wmax = float(onda.max()) + 1e-9
            d = (min(0.5, 0.5 * vmax) / wmax) * onda
            q = q + d[:, None] * normais_interiores(q)

    q, _ = reamostrar_fechada(q, n_pts)
    poly = Polygon(q).buffer(0)
    if isinstance(poly, MultiPolygon):
        poly = max(poly.geoms, key=lambda g: g.area)
    poly = poly.simplify(0.02, preserve_topology=True)

    fora_M = poly.difference(M_poly).area
    perdida = M_poly.area - poly.area
    print(
        f"Contorno fluido: área {poly.area:.0f} m² (original {M_poly.area:.0f} m², "
        f"recortados {perdida:.0f} m² = {100 * perdida / M_poly.area:.2f}%), "
        f"perímetro {poly.length:.1f} m (era {M_poly.length:.1f} m), "
        f"{len(poly.exterior.coords) - 1} vértices, fora={fora_M:.5f} m²"
    )
    return poly


def extrair_poligonos(geom):
    if geom.is_empty:
        return []
    if isinstance(geom, Polygon):
        return [geom]
    if isinstance(geom, (MultiPolygon, GeometryCollection)):
        out = []
        for g in geom.geoms:
            out.extend(extrair_poligonos(g))
        return out
    return []


def extrair_linhas(geom):
    if geom.is_empty:
        return []
    if isinstance(geom, LineString):
        return [geom]
    if isinstance(geom, (MultiLineString, GeometryCollection)):
        out = []
        for g in geom.geoms:
            out.extend(extrair_linhas(g))
        return out
    return []


def cortar_poligono_3d_por_plano(verts_p, verts_uv, origem_xz, normal_xz):
    """Sutherland-Hodgman de um polígono 3D+UV pelo semi-espaço dot(p_xz - origem_xz, normal_xz) >= 0."""
    if len(verts_p) < 3:
        return [], []
    out_p, out_uv = [], []
    n = len(verts_p)
    for i in range(n):
        p1, uv1 = verts_p[i], verts_uv[i]
        p2, uv2 = verts_p[(i + 1) % n], verts_uv[(i + 1) % n]
        d1 = (p1[0] - origem_xz[0]) * normal_xz[0] + (p1[2] - origem_xz[1]) * normal_xz[1]
        d2 = (p2[0] - origem_xz[0]) * normal_xz[0] + (p2[2] - origem_xz[1]) * normal_xz[1]
        in1 = d1 >= -1e-9
        in2 = d2 >= -1e-9
        if in1:
            out_p.append(p1)
            out_uv.append(uv1)
        if in1 != in2:
            t = max(0.0, min(1.0, d1 / (d1 - d2)))
            out_p.append(p1 + t * (p2 - p1))
            out_uv.append(uv1 + t * (uv2 - uv1))
    return out_p, out_uv


def cortar_malha_por_poligono(P, F, UV, poly):
    """Interseção booleana exacta de (P, F, UV) com o prisma vertical de `poly` no plano XZ."""
    shapely.prepare(poly)
    v0 = P[F[:, 0]]
    v1 = P[F[:, 1]]
    v2 = P[F[:, 2]]
    e01 = np.hypot(v1[:, 0] - v0[:, 0], v1[:, 2] - v0[:, 2])
    e12 = np.hypot(v2[:, 0] - v1[:, 0], v2[:, 2] - v1[:, 2])
    e20 = np.hypot(v0[:, 0] - v2[:, 0], v0[:, 2] - v2[:, 2])
    max_e = np.maximum(np.maximum(e01, e12), e20)
    margem_segura = max(2.0, float(np.percentile(max_e, 99.5)) + 0.5)

    poly_in = poly.buffer(-margem_segura)
    poly_out = poly.buffer(margem_segura)
    shapely.prepare(poly_in)
    shapely.prepare(poly_out)

    in_seguro = shapely.contains_xy(poly_in, P[:, 0], P[:, 2])
    fora_longe = ~shapely.contains_xy(poly_out, P[:, 0], P[:, 2])
    curto = max_e <= margem_segura

    seguros_dentro = (in_seguro[F].sum(1) == 3) & curto
    seguros_fora = (fora_longe[F].sum(1) == 3) & curto

    keep = F[seguros_dentro]
    candidatos = F[~(seguros_dentro | seguros_fora)]

    ins_exato = shapely.contains_xy(poly, P[:, 0], P[:, 2])

    novosP = [P]
    novosUV = [UV]
    base = len(P)
    extra = []
    ncort = 0
    ndesc = int(seguros_fora.sum())

    for f in candidatos:
        a, bb, c = P[f]
        ax, az = a[0], a[2]
        bx, bz = bb[0], bb[2]
        cx, cz = c[0], c[2]
        k = int(ins_exato[f[0]]) + int(ins_exato[f[1]]) + int(ins_exato[f[2]])
        area2 = (bx - ax) * (cz - az) - (cx - ax) * (bz - az)

        if abs(area2) < 1e-6:
            if k == 3:
                extra.append([int(f[0]), int(f[1]), int(f[2])])
                continue
            pts_xz = np.array([[ax, az], [bx, bz], [cx, cz]])
            dists = [
                np.hypot(bx - ax, bz - az),
                np.hypot(cx - bx, cz - bz),
                np.hypot(ax - cx, az - cz),
            ]
            im = int(np.argmax(dists))
            if dists[im] < 1e-6:
                if k > 0:
                    extra.append([int(f[0]), int(f[1]), int(f[2])])
                continue
            p_start = pts_xz[im]
            p_end = pts_xz[(im + 1) % 3]
            u_vec = (p_end - p_start) / dists[im]
            linhas = extrair_linhas(LineString([p_start, p_end]).intersection(poly))
            if not linhas:
                ndesc += 1
                continue
            for ln in linhas:
                coords = np.array(ln.coords)
                if len(coords) < 2:
                    continue
                q0, q1 = coords[0], coords[-1]
                if np.dot(q1 - q0, u_vec) < 0:
                    q0, q1 = q1, q0
                vp = [P[f[0]], P[f[1]], P[f[2]]]
                vuv = [UV[f[0]], UV[f[1]], UV[f[2]]]
                vp, vuv = cortar_poligono_3d_por_plano(vp, vuv, q0, u_vec)
                vp, vuv = cortar_poligono_3d_por_plano(vp, vuv, q1, -u_vec)
                if len(vp) >= 3:
                    for t_i in range(1, len(vp) - 1):
                        novosP.append(np.array([vp[0], vp[t_i], vp[t_i + 1]]))
                        novosUV.append(np.array([vuv[0], vuv[t_i], vuv[t_i + 1]]))
                        extra.append([base, base + 1, base + 2])
                        base += 3
                        ncort += 1
            continue

        tri2d = Polygon([(ax, az), (bx, bz), (cx, cz)])
        if k == 3 and poly.contains(tri2d):
            extra.append([int(f[0]), int(f[1]), int(f[2])])
            continue
        if k == 0 and not poly.intersects(tri2d):
            ndesc += 1
            continue

        polys_inter = extrair_poligonos(tri2d.intersection(poly))
        if not polys_inter:
            ndesc += 1
            continue

        M = np.array([[bx - ax, cx - ax], [bz - az, cz - az]], dtype=np.float64)
        for pi in polys_inter:
            if pi.area < 1e-8:
                continue
            for t in shapely.constrained_delaunay_triangles(pi).geoms:
                if t.area < 1e-8:
                    continue
                q = np.array(t.exterior.coords, dtype=np.float64)[:3]
                st = np.linalg.solve(M, (q - np.array([ax, az])).T).T
                w = np.stack([1.0 - st[:, 0] - st[:, 1], st[:, 0], st[:, 1]], 1)
                w = np.clip(w, -1e-6, 1.0 + 1e-6)
                w /= w.sum(1, keepdims=True)
                p3 = w @ P[f]
                uv2 = w @ UV[f]
                area2_novo = (q[1, 0] - q[0, 0]) * (q[2, 1] - q[0, 1]) - (q[2, 0] - q[0, 0]) * (q[1, 1] - q[0, 1])
                novosP.append(p3)
                novosUV.append(uv2)
                if area2 * area2_novo < 0:
                    extra.append([base, base + 2, base + 1])
                else:
                    extra.append([base, base + 1, base + 2])
                base += 3
                ncort += 1

    if extra:
        keep = np.concatenate([keep, np.array(extra, np.int64)]) if len(keep) else np.array(extra, np.int64)
    if len(keep) == 0:
        return np.zeros((0, 3), np.float64), np.zeros((0, 3), np.int64), np.zeros((0, 2), np.float64), ncort, ndesc

    P2 = np.concatenate(novosP)
    UV2 = np.concatenate(novosUV)
    usados, inv = np.unique(keep, return_inverse=True)
    return P2[usados], inv.reshape(-1, 3), UV2[usados], ncort, ndesc


def recortar_arvores(fonte_origem, pasta_destino, poly):
    """Recorta as manchas das árvores (SOG) pelo mesmo polígono fluido."""
    if fonte_origem[0] == "git":
        _, ref, ver = fonte_origem
        base_rel = f"public/malha/{ver}/arvores"
        m = json.loads(ler_git(ref, f"{base_rel}/meta.json"))
        n = m["count"]
        ler_img = lambda f: np.asarray(
            Image.open(io.BytesIO(ler_git(ref, f"{base_rel}/{f}"))).convert("RGBA")
        ).reshape(-1, 4)[:n]
    else:
        pasta_origem = os.path.join(fonte_origem[1], "arvores")
        meta_path = os.path.join(pasta_origem, "meta.json")
        if not os.path.exists(meta_path):
            return None
        m = json.load(open(meta_path))
        n = m["count"]
        ler_img = lambda f: np.asarray(
            Image.open(os.path.join(pasta_origem, f)).convert("RGBA")
        ).reshape(-1, 4)[:n]

    lo = ler_img("means_l.webp")[:, :3].astype(np.uint32)
    up = ler_img("means_u.webp")[:, :3].astype(np.uint32)
    q = ((up << 8) | lo).astype(np.float64) / 65535.0
    mn, mx = np.array(m["means"]["mins"]), np.array(m["means"]["maxs"])
    v = mn + (mx - mn) * q
    pos = (np.sign(v) * (np.exp(np.abs(v)) - 1)).astype(np.float32)
    esc = np.array(m["scales"]["codebook"], np.float32)[ler_img("scales.webp")[:, :3]]
    s0 = ler_img("sh0.webp")
    sh0 = np.array(m["sh0"]["codebook"], np.float32)[s0[:, :3]]
    alfa = s0[:, 3].copy()
    quat = ler_img("quats.webp").copy()

    shapely.prepare(poly)
    dentro = shapely.contains_xy(poly, pos[:, 0], -pos[:, 2])
    k = np.where(dentro)[0]
    bytes_ = escrever_sog(pasta_destino, pos[k], esc[k], sh0[k], alfa[k], quat[k])
    print(f"Árvores: {len(k)} / {n} mantidas ({n - len(k)} fora do contorno), {bytes_ / 1e6:.2f} MB")
    return {
        "ficheiro": DESTINO + "/arvores/meta.json",
        "bytes": int(bytes_),
        "manchas": int(len(k)),
    }


def main():
    print(f"A ler peças de {ORIGEM}...")
    lidos, fonte_origem = carregar_origem(ORIGEM)
    if not lidos:
        raise SystemExit(f"Sem peças bairro_*.glb em {ORIGEM}")

    poly = calcular_contorno_fluido([(x[3], x[4]) for x in lidos])

    os.makedirs(PASTA_DESTINO, exist_ok=True)
    indice_antigo = json.load(open(os.path.join(PASTA_MALHA, "malha.json")))
    pecas_novas = []
    tot_antes = tot_depois = tot_cort = 0

    for idx, (js, _draco_old, img, P, F, UV) in enumerate(lidos):
        P2, F2, UV2, ncort, ndesc = cortar_malha_por_poligono(P, F, UV, poly)
        tot_antes += len(F)
        tot_depois += len(F2)
        tot_cort += ncort
        if len(F2) == 0:
            print(f"  bairro_{idx:02d}: vazia após corte, omitida")
            continue

        e = DracoPy.encode(
            P2.astype(np.float64),
            F2.astype(np.uint32),
            quantization_bits=16,
            compression_level=7,
            tex_coord=UV2.astype(np.float64),
            tex_coord_quantization_bits=14,
        )
        dd = DracoPy.decode(e)
        P_dec = np.asarray(dd.points, np.float64)
        F_dec = np.asarray(dd.faces, np.int64).reshape(-1, 3)
        ids = {x["attribute_type"]: x["unique_id"] for x in dd.attributes}

        b = bytearray(e)
        b += b"\0" * (-len(b) % 4)
        off = len(b)
        b += img

        js_novo = json.loads(json.dumps(js))
        js_novo["meshes"][0]["primitives"][0]["extensions"]["KHR_draco_mesh_compression"]["attributes"] = {
            "POSITION": ids[0],
            "TEXCOORD_0": ids[3],
        }
        js_novo["accessors"][0]["count"] = len(F_dec) * 3
        js_novo["accessors"][1]["count"] = len(P_dec)
        js_novo["accessors"][1]["min"] = P_dec.min(0).tolist()
        js_novo["accessors"][1]["max"] = P_dec.max(0).tolist()
        js_novo["accessors"][2]["count"] = len(P_dec)
        js_novo["bufferViews"][0] = {"buffer": 0, "byteOffset": 0, "byteLength": len(e)}
        js_novo["bufferViews"][1] = {"buffer": 0, "byteOffset": off, "byteLength": len(img)}
        js_novo["buffers"][0]["byteLength"] = len(b)

        nome = f"{DESTINO}/bairro_{idx:02d}.glb"
        dados = empacotar_glb(js_novo, b)
        open(os.path.join(PASTA_MALHA, nome), "wb").write(dados)

        pecas_novas.append({
            "ficheiro": nome,
            "bytes": len(dados),
            "min": js_novo["accessors"][1]["min"],
            "max": js_novo["accessors"][1]["max"],
            "triangulos": len(F_dec),
        })
        print(
            f"  {nome}: {len(F)} -> {len(F_dec)} triângulos "
            f"(cortados {ncort}, fora {ndesc}), {len(dados) // 1024} KB"
        )

    indice = {
        "versao": indice_antigo.get("versao", 1),
        "textura": indice_antigo.get("textura", 2048),
        "formato": indice_antigo.get("formato", "ktx2"),
        "pecas": pecas_novas,
    }

    arv_info = recortar_arvores(
        fonte_origem,
        os.path.join(PASTA_DESTINO, "arvores"),
        poly,
    )
    if arv_info:
        indice["arvores"] = arv_info

    json.dump(indice, open(os.path.join(PASTA_MALHA, "malha.json"), "w"), indent=1)
    print(
        f"Concluído: {tot_antes} -> {tot_depois} triângulos (cortados no contorno: {tot_cort}), "
        f"total {sum(p['bytes'] for p in pecas_novas) / 1e6:.2f} MB"
    )


if __name__ == "__main__":
    main()
