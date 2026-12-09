"""Passo 11 — a linha do boolean da malha, para esconder o gaussian por fora.

Desenha a pegada da malha cortada (public/malha/<versão>) vista de cima, tapa
os buracos (onde as árvores são manchas), fica só com o contorno de fora e
guarda-o, simplificado, em public/contorno-do-bairro-pontos.mjs, no referencial
das próprias manchas (x, z). O site esconde as manchas que caem fora dele
(public/contorno-do-bairro.mjs). As manchas não são cortadas: estão todas lá.

  python scripts/malha/11_linha_do_splat.py [v10] [tolerância em metros]
"""
import glob, importlib.util, json, os, sys
import cv2, numpy as np
VERSAO = sys.argv[1] if len(sys.argv) > 1 else "v10"
TOL = float(sys.argv[2]) if len(sys.argv) > 2 else 0.4
sys.argv = sys.argv[:1]
aqui = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, aqui)
spec = importlib.util.spec_from_file_location("p6", os.path.join(aqui, "6_aparar_contorno.py"))
p6 = importlib.util.module_from_spec(spec); spec.loader.exec_module(p6)
G = 0.1
tri = []
for f in sorted(glob.glob(os.path.join("public", "malha", VERSAO, "bairro_*.glb"))):
    _, _, _, P, F, _ = p6.ler_glb_bytes(open(f, "rb").read())
    tri.append(P[F][:, :, [0, 2]])
T = np.concatenate(tri)
mn = T.reshape(-1, 2).min(0) - 2
W, H = (np.ceil((T.reshape(-1, 2).max(0) + 2 - mn) / G)).astype(int) + 1
img = np.zeros((H, W), np.uint8)
cv2.fillPoly(img, list(np.round((T - mn) / G * 16).astype(np.int32)), 255, shift=4)
img = cv2.morphologyEx(img, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
cs, _ = cv2.findContours(img, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
c = max(cs, key=cv2.contourArea)
c = cv2.approxPolyDP(c, TOL / G, True)[:, 0, :].astype(np.float64) * G + mn
open(os.path.join("public", "contorno-do-bairro-pontos.mjs"), "w", encoding="utf-8").write(
    "// Feito por scripts/malha/11_linha_do_splat.py a partir da malha %s: não mexer à mão.\n"
    "// O contorno do bairro, visto de cima, no referencial das manchas (x, z).\n"
    "export const PONTOS = %s;\n" % (VERSAO, json.dumps(np.round(c, 2).tolist(), separators=(",", ":"))))
print(len(c), "pontos; área", round(cv2.contourArea(c.astype(np.float32))), "m²")
