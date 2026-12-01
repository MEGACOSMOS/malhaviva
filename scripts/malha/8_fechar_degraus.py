"""Passo 8 — fechar os degraus da malha debaixo das árvores.

A malha guarda o mesmo ponto várias vezes: uma por cada bocado de
fotografia que lhe toca, e uma por cada peça do MipMap. Quando o passo 5
baixou as copas, nem todas as cópias de um ponto desceram o mesmo: umas
ficaram em cima, outras foram ao chão. Entre os dois lados ficou um degrau
sem parede, e através dele vê-se o fundo — as frinchas pretas debaixo de
algumas árvores, no modo Baixo.

Aqui, todas as cópias de um ponto passam a ficar à mesma altura (a mais
baixa, que é a da copa baixada). Para não juntar o que deve ficar separado
(o cimo e o pé de uma parede estão no mesmo sítio visto de cima), só se
juntam as cópias de um ponto que, na malha original do MipMap (a v2, no
git, antes de se baixarem as copas), era um ponto só.

As texturas KTX2 passam intactas; só a geometria (Draco) é refeita.

Uso: python scripts/malha/8_fechar_degraus.py <origem> <destino> [commit da malha original]
     python scripts/malha/8_fechar_degraus.py v8 v10 501e53b
"""
import glob, importlib.util, json, os, subprocess, sys
import numpy as np, DracoPy
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree
from comum import PUBLICO, SITE

ORIGEM, DESTINO = sys.argv[1], sys.argv[2]
ORIGINAL = sys.argv[3] if len(sys.argv) > 3 else "501e53b"
PASTA_MALHA = os.path.join(PUBLICO, "malha")
MESMO_SITIO = 0.015     # m, em planta: cópias de um ponto
UM_PONTO = 0.05         # m, de altura: no original era um ponto só

_argv = sys.argv; sys.argv = sys.argv[:1]
_e = importlib.util.spec_from_file_location("passo6", os.path.join(os.path.dirname(__file__), "6_aparar_contorno.py"))
passo6 = importlib.util.module_from_spec(_e); _e.loader.exec_module(passo6); sys.argv = _argv

# --- a malha a corrigir e a original ---
nomes = sorted(glob.glob(os.path.join(PASTA_MALHA, ORIGEM, "bairro_*.glb")))
pecas = [passo6.ler_glb_bytes(open(f, "rb").read()) for f in nomes]
lista = subprocess.check_output(["git", "ls-tree", "--name-only", ORIGINAL, "public/malha/v2/"], cwd=SITE).decode().split()
orig = np.concatenate([passo6.ler_glb_bytes(subprocess.check_output(["git", "show", ORIGINAL + ":" + c], cwd=SITE))[3]
                       for c in lista if c.endswith(".glb")])

P = np.concatenate([p[3] for p in pecas])
inicio = np.cumsum([0] + [len(p[3]) for p in pecas])

# --- as cópias de cada ponto ---
pares = cKDTree(P[:, [0, 2]]).query_pairs(MESMO_SITIO, output_type="ndarray")
n = len(P)
_, grupo = connected_components(coo_matrix((np.ones(len(pares)), (pares[:, 0], pares[:, 1])), shape=(n, n)), directed=False)
ordem = np.argsort(grupo, kind="stable")
fronteiras = np.flatnonzero(np.diff(grupo[ordem])) + 1
grupos = [g for g in np.split(ordem, fronteiras) if len(g) > 1]
desencontrados = [g for g in grupos if np.ptp(P[g, 1]) > 0.02]
print("pontos com várias cópias: %d; com cópias a alturas diferentes: %d" % (len(grupos), len(desencontrados)))

# --- só os que no original eram um ponto só ---
arvore_orig = cKDTree(orig[:, [0, 2]])
juntados = 0; degrau_max = 0.0; ficam = 0
Pnovo = P.copy()
for g in desencontrados:
    c = P[g][:, [0, 2]].mean(0)
    perto = arvore_orig.query_ball_point(c, MESMO_SITIO + 0.01)
    if not perto or np.ptp(orig[perto, 1]) > UM_PONTO:
        ficam += 1
        continue
    degrau_max = max(degrau_max, float(np.ptp(P[g, 1])))
    Pnovo[g, 1] = P[g, 1].min()
    juntados += 1
print("juntados: %d (maior degrau fechado %.2f m); deixados como estavam (parede no original ou sem par): %d"
      % (juntados, degrau_max, ficam))

# --- escrever as peças novas ---
os.makedirs(os.path.join(PASTA_MALHA, DESTINO), exist_ok=True)
caminho = os.path.join(PASTA_MALHA, "malha.json")
indice = json.load(open(caminho))
novas = []
for k, (js, _draco, img, _P, F, UV) in enumerate(pecas):
    P2 = Pnovo[inicio[k]:inicio[k + 1]]
    e = DracoPy.encode(P2.astype(np.float64), F.astype(np.uint32), quantization_bits=16, compression_level=7,
                       tex_coord=UV.astype(np.float64), tex_coord_quantization_bits=14)
    dd = DracoPy.decode(e)
    P_dec = np.asarray(dd.points, np.float64); F_dec = np.asarray(dd.faces, np.int64).reshape(-1, 3)
    ids = {x["attribute_type"]: x["unique_id"] for x in dd.attributes}
    b = bytearray(e); b += b"\0" * (-len(b) % 4); off = len(b); b += img
    j = json.loads(json.dumps(js))
    j["meshes"][0]["primitives"][0]["extensions"]["KHR_draco_mesh_compression"]["attributes"] = {
        "POSITION": ids[0], "TEXCOORD_0": ids[3]}
    j["accessors"][0]["count"] = len(F_dec) * 3
    j["accessors"][1]["count"] = len(P_dec)
    j["accessors"][1]["min"] = P_dec.min(0).tolist(); j["accessors"][1]["max"] = P_dec.max(0).tolist()
    j["accessors"][2]["count"] = len(P_dec)
    j["bufferViews"][0] = {"buffer": 0, "byteOffset": 0, "byteLength": len(e)}
    j["bufferViews"][1] = {"buffer": 0, "byteOffset": off, "byteLength": len(img)}
    j["buffers"][0]["byteLength"] = len(b)
    nome = "%s/%s" % (DESTINO, os.path.basename(nomes[k]))
    dados = passo6.empacotar_glb(j, b)
    open(os.path.join(PASTA_MALHA, nome), "wb").write(dados)
    novas.append({"ficheiro": nome, "bytes": len(dados), "min": j["accessors"][1]["min"],
                  "max": j["accessors"][1]["max"], "triangulos": len(F_dec)})
indice["pecas"] = novas
json.dump(indice, open(caminho, "w"), indent=1)
print("escritas %d peças em public/malha/%s, %.2f MB" % (len(novas), DESTINO, sum(p["bytes"] for p in novas) / 1e6))
