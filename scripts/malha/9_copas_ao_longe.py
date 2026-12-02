"""Passo 9 — as copas das árvores em malha, para as árvores ao longe.

No Baixo as árvores são manchas por cima da malha sem copas (passos 4, 5, 7).
Ao longe as manchas desvanecem-se (`arvoresSoAtePerto` em
public/bairro-malha.mjs) e as árvores passam a ser estas copas: a pele que a
malha original do MipMap tinha por cima delas (a v2, no git, antes de se
baixarem as copas), com a mesma fotografia.

Uma copa aqui é cada triângulo da v2 com algum ponto que na malha do site
desceu mais de `DESCEU` metros, e só os que caem na zona das árvores (onde há
manchas de árvore, alargada `FOLGA`): assim ficam de fora as bolhas que
pairavam por cima da estrada, longe de árvores, e o que saía do contorno do
bairro (as manchas das árvores já foram cortadas por ele).

As texturas das peças não mudaram desde a v2, por isso as copas não levam
textura: cada copa usa, no site, a da peça com o mesmo número.

Uso: python scripts/malha/9_copas_ao_longe.py <peças> <árvores> <destino> [commit da malha original]
     python scripts/malha/9_copas_ao_longe.py v10 v9/arvores v11 501e53b
"""
import glob, importlib.util, json, os, subprocess, sys
import numpy as np, DracoPy
from PIL import Image
from scipy.spatial import cKDTree
from scipy.ndimage import binary_dilation

os.environ.setdefault("MALHA_TRABALHO", os.path.join(os.environ.get("TEMP", "."), "malha-trabalho"))
from comum import PUBLICO, SITE

PECAS, ARVORES, DESTINO = sys.argv[1], sys.argv[2], sys.argv[3]
ORIGINAL = sys.argv[4] if len(sys.argv) > 4 else "501e53b"
PASTA_MALHA = os.path.join(PUBLICO, "malha")
DESCEU = 0.3        # m: ponto que desceu pelo menos isto na malha do site
MESMO_PONTO = 0.02  # m em planta (e 2 centésimos de textura): o mesmo ponto
CELULA = 0.5        # m: grelha da zona das árvores
FOLGA = 1.0         # m: o que a zona alarga

_argv = sys.argv; sys.argv = sys.argv[:1]
_e = importlib.util.spec_from_file_location("passo6", os.path.join(os.path.dirname(__file__), "6_aparar_contorno.py"))
passo6 = importlib.util.module_from_spec(_e); _e.loader.exec_module(passo6); sys.argv = _argv


def ler_posicoes_sog(pasta):
    meta = json.load(open(os.path.join(pasta, "meta.json")))
    n = meta["count"]
    lo = np.asarray(Image.open(os.path.join(pasta, meta["means"]["files"][0])).convert("RGBA")).reshape(-1, 4)[:n, :3]
    up = np.asarray(Image.open(os.path.join(pasta, meta["means"]["files"][1])).convert("RGBA")).reshape(-1, 4)[:n, :3]
    q = lo.astype(np.float64) + up.astype(np.float64) * 256
    mn, mx = np.array(meta["means"]["mins"]), np.array(meta["means"]["maxs"])
    l = mn + q / 65535 * (mx - mn)
    return np.sign(l) * (np.exp(np.abs(l)) - 1)


# --- as peças do site e as da malha original ---
nomes = sorted(glob.glob(os.path.join(PASTA_MALHA, PECAS, "bairro_*.glb")))
pecas = [passo6.ler_glb_bytes(open(f, "rb").read()) for f in nomes]
lista = sorted(c for c in subprocess.check_output(
    ["git", "ls-tree", "--name-only", ORIGINAL, "public/malha/v2/"], cwd=SITE).decode().split() if c.endswith(".glb"))
originais = [passo6.ler_glb_bytes(subprocess.check_output(["git", "show", ORIGINAL + ":" + c], cwd=SITE)) for c in lista]
assert len(pecas) == len(originais)

# --- a zona das árvores, vista de cima ---
# As manchas estão nas coordenadas do splat do bairro, que está virado (180°
# à volta do x): na malha são (x, -y, -z).
S = ler_posicoes_sog(os.path.join(PASTA_MALHA, ARVORES))
xz = np.c_[S[:, 0], -S[:, 2]]
o = xz.min(0) - 5
dim = np.ceil((xz.max(0) + 5 - o) / CELULA).astype(int)
zona = np.zeros(dim[::-1], bool)
c = np.floor((xz - o) / CELULA).astype(int)
zona[c[:, 1], c[:, 0]] = True
zona = binary_dilation(zona, iterations=int(round(FOLGA / CELULA)))


def na_zona(pts):
    c = np.floor((pts - o) / CELULA).astype(int)
    dentro = (c[:, 0] >= 0) & (c[:, 1] >= 0) & (c[:, 0] < dim[0]) & (c[:, 1] < dim[1])
    r = np.zeros(len(pts), bool)
    r[dentro] = zona[c[dentro, 1], c[dentro, 0]]
    return r


# --- as copas de cada peça ---
os.makedirs(os.path.join(PASTA_MALHA, DESTINO), exist_ok=True)
caminho = os.path.join(PASTA_MALHA, "malha.json")
indice = json.load(open(caminho))
copas = []
for k, (atual, orig) in enumerate(zip(pecas, originais)):
    assert atual[2] == orig[2], "a textura da peça %d mudou desde a v2" % k
    P, UV = atual[3], atual[5]
    P2, F2, UV2 = orig[3], orig[4], orig[5]
    d, i = cKDTree(np.c_[P[:, [0, 2]], UV * 100]).query(np.c_[P2[:, [0, 2]], UV2 * 100])
    desceu = (d < MESMO_PONTO) & (P2[:, 1] - P[i, 1] > DESCEU)
    tri = desceu[F2].any(1)
    centro = P2[F2].mean(1)[:, [0, 2]]
    tri &= na_zona(centro)
    F = F2[tri]
    usados, F = np.unique(F, return_inverse=True)
    F = F.reshape(-1, 3)
    Pc, UVc = P2[usados], UV2[usados]
    e = DracoPy.encode(Pc.astype(np.float64), F.astype(np.uint32), quantization_bits=16, compression_level=7,
                       tex_coord=UVc.astype(np.float64), tex_coord_quantization_bits=14)
    dd = DracoPy.decode(e)
    Pd = np.asarray(dd.points, np.float64); Fd = np.asarray(dd.faces, np.int64).reshape(-1, 3)
    ids = {x["attribute_type"]: x["unique_id"] for x in dd.attributes}
    b = bytearray(e)
    nome_peca = os.path.basename(nomes[k])
    js = {
        "asset": {"version": "2.0", "generator": "Malha Viva — scripts/malha"},
        "extensionsUsed": ["KHR_draco_mesh_compression"],
        "extensionsRequired": ["KHR_draco_mesh_compression"],
        "scene": 0, "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "name": "copas_" + nome_peca[7:9]}],
        "meshes": [{"primitives": [{
            "attributes": {"POSITION": 1, "TEXCOORD_0": 2}, "indices": 0, "mode": 4,
            "extensions": {"KHR_draco_mesh_compression": {
                "bufferView": 0, "attributes": {"POSITION": ids[0], "TEXCOORD_0": ids[3]}}}}]}],
        "accessors": [
            {"componentType": 5125, "count": len(Fd) * 3, "type": "SCALAR"},
            {"componentType": 5126, "count": len(Pd), "type": "VEC3", "min": Pd.min(0).tolist(), "max": Pd.max(0).tolist()},
            {"componentType": 5126, "count": len(Pd), "type": "VEC2"}],
        "bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": len(e)}],
        "buffers": [{"byteLength": len(e) + (-len(e) % 4)}],
    }
    nome = "%s/copas_%s" % (DESTINO, nome_peca[7:])
    dados = passo6.empacotar_glb(js, b)
    open(os.path.join(PASTA_MALHA, nome), "wb").write(dados)
    copas.append({"ficheiro": nome, "peca": k, "bytes": len(dados), "min": js["accessors"][1]["min"],
                  "max": js["accessors"][1]["max"], "triangulos": len(Fd)})
    print("peça %02d: %6d triângulos de copa, %.0f kB" % (k, len(Fd), len(dados) / 1e3))
indice["copas"] = copas
json.dump(indice, open(caminho, "w"), indent=1)
print("escritas %d copas em public/malha/%s, %.2f MB, %d triângulos" % (
    len(copas), DESTINO, sum(p["bytes"] for p in copas) / 1e6, sum(p["triangulos"] for p in copas)))
