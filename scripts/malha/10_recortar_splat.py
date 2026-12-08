"""Passo 10 — o mesmo boolean de contorno do passo 6, agora no gaussian splat.

A malha poligonal (public/malha/<versão>) já está cortada pelo contorno fluido
do passo 6. A pegada dela, vista de cima, é esse contorno: desenha-se numa
grelha fina (GRELHA metros) e cada mancha do splat (public/splat_v2, todos os
níveis de detalhe) fica só se cair dentro dela. As manchas que ficam passam
tal como vieram — os mesmos livros de escala e cor, os mesmos índices, a
mesma quantização das posições —, só desaparecem as de fora. O lod-meta.json
é refeito com as novas contagens e deslocamentos de cada pedaço.

Uso:
  python scripts/malha/10_recortar_splat.py <origem> <destino> [versão da malha]
  python scripts/malha/10_recortar_splat.py public/splat_v2 public/splat_v3 v10
"""
import glob
import json
import os
import shutil
import sys

import cv2
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(__file__))
import importlib.util
_spec = importlib.util.spec_from_file_location("p6", os.path.join(os.path.dirname(__file__), "6_aparar_contorno.py"))

ORIGEM, DESTINO = sys.argv[1], sys.argv[2]
VERSAO = sys.argv[3] if len(sys.argv) > 3 else "v10"
GRELHA = 0.1

# ler_glb_bytes do passo 6 (sem lhe correr o main)
sys.argv = sys.argv[:1]
p6 = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(p6)


def pegada(pasta):
    tri = []
    for f in sorted(glob.glob(os.path.join(pasta, "bairro_*.glb"))):
        _, _, _, P, F, _ = p6.ler_glb_bytes(open(f, "rb").read())
        tri.append(P[F][:, :, [0, 2]])
    T = np.concatenate(tri)
    mn = T.reshape(-1, 2).min(0) - 1
    mx = T.reshape(-1, 2).max(0) + 1
    W, H = (np.ceil((mx - mn) / GRELHA)).astype(int) + 1
    img = np.zeros((H, W), np.uint8)
    pix = np.round((T - mn) / GRELHA * 16).astype(np.int32)  # 4 bits de sub-pixel
    cv2.fillPoly(img, list(pix), 255, lineType=cv2.LINE_8, shift=4)
    # As paredes vistas de cima não têm área: fecha-se uma fresta de um pixel.
    img = cv2.morphologyEx(img, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
    return img, mn


def main():
    img, mn = pegada(os.path.join("public", "malha", VERSAO))
    H, W = img.shape
    meta = json.load(open(os.path.join(ORIGEM, "lod-meta.json")))
    os.makedirs(DESTINO, exist_ok=True)
    manter = []
    total = ficou = 0
    for i, nome in enumerate(meta["filenames"]):
        pasta = os.path.dirname(nome)
        m = json.load(open(os.path.join(ORIGEM, nome)))
        n = m["count"]
        ler = lambda f: np.asarray(Image.open(os.path.join(ORIGEM, pasta, f)).convert("RGBA")).reshape(-1, 4)
        lo = ler("means_l.webp")[:n, :3].astype(np.uint32)
        up = ler("means_u.webp")[:n, :3].astype(np.uint32)
        q = ((up << 8) | lo).astype(np.float64) / 65535.0
        a, b = np.array(m["means"]["mins"]), np.array(m["means"]["maxs"])
        v = a + (b - a) * q
        pos = np.sign(v) * (np.exp(np.abs(v)) - 1)
        c = np.round((pos[:, 0] - mn[0]) / GRELHA).astype(int)
        r = np.round((pos[:, 2] - mn[1]) / GRELHA).astype(int)
        ok = (c >= 0) & (c < W) & (r >= 0) & (r < H)
        k = np.zeros(n, bool)
        k[ok] = img[r[ok], c[ok]] > 0
        manter.append(k)
        total += n
        ficou += int(k.sum())
        # Imagens novas: os mesmos píxeis, só os que ficam, em grelha de 4.
        nk = int(k.sum())
        Wn = int(np.ceil(np.sqrt(max(nk, 1)) / 4) * 4)
        Hn = int(np.ceil(max(nk, 1) / Wn / 4) * 4)
        os.makedirs(os.path.join(DESTINO, pasta), exist_ok=True)
        for f in sorted(set(sum([e["files"] for e in m.values() if isinstance(e, dict) and "files" in e], []))):
            px = ler(f)[:n][k]
            o = np.zeros((Wn * Hn, 4), np.uint8)
            o[:, 3] = 255
            o[:nk] = px
            Image.fromarray(o.reshape(Hn, Wn, 4), "RGBA").save(
                os.path.join(DESTINO, pasta, f), lossless=True, quality=100, method=6, exact=True)
        m["count"] = nk
        json.dump(m, open(os.path.join(DESTINO, nome), "w"), separators=(",", ":"))
        print(f"{nome}: {nk} / {n}")

    # Novos deslocamentos: quantos ficam antes de cada um.
    antes = [np.concatenate([[0], np.cumsum(k)]) for k in manter]

    def refazer(no):
        if "lods" in no:
            for lod in no["lods"].values():
                f, o, cnt = lod["file"], lod["offset"], lod["count"]
                lod["offset"] = int(antes[f][o])
                lod["count"] = int(antes[f][o + cnt] - antes[f][o])
        for filho in no.get("children", []):
            refazer(filho)

    refazer(meta["tree"])
    porNivel = [0] * meta["lodLevels"]
    for i, nome in enumerate(meta["filenames"]):
        nivel = int(os.path.dirname(nome).split("_")[0])
        porNivel[nivel] += int(manter[i].sum())
    meta["counts"] = porNivel
    meta["count"] = int(sum(porNivel))
    json.dump(meta, open(os.path.join(DESTINO, "lod-meta.json"), "w"), separators=(",", ":"))
    print(f"Ficaram {ficou} de {total} manchas ({100 * ficou / total:.1f} %)")


if __name__ == "__main__":
    main()
