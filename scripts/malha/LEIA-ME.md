# O bairro em malha poligonal

No telemóvel, nos computadores muito fracos, no nível **Baixo** e no modo de
poupança (quando a placa gráfica desistiu a meio de uma visita), o bairro
deixa de ser o gaussian splat e passa a ser uma **malha poligonal com
fotografia por cima** (`public/bairro-malha.mjs`). As manchas pintam cada
ponto do ecrã muitas vezes, com transparências umas por cima das outras; a
malha pinta-o uma vez só.

No nível **Médio** o bairro é misto: o gaussian splat fica nos dois
primeiros anéis de detalhe, à volta de quem olha (o fino, com as manchas
todas, e o do meio, com o nível de manchas do meio), e a malha faz o
terceiro, o de longe (`aneisDeManchas` em `public/lod-foco.mjs`). Não há
tecto de manchas no Médio.

Entre o fino e o do meio há uma faixa de passagem, de 0,8 a 1,2 vezes a
distância do fino (`FAIXA_DE_PASSAGEM` em `public/lod-foco.mjs`). Os pedaços
que lhe tocam têm os dois níveis ao mesmo tempo (o segundo nível é pedido em
`mexerNosNiveis`, em `public/bairro-malha.mjs`), e cada mancha, ao ser
desenhada, mede a sua própria distância no balão com a câmara de agora e
passa de um nível para o outro conforme ela (`ensinarAGrelhaAsManchas`): em
vez de uma linha entre o nítido e o desfocado, um degradé, que acompanha a
câmara sem saltos. Nos lados, onde o balão é mais estreito e a fronteira
fica perto, era onde a linha mais se via.

Essa conta faz-se com a câmara de agora e com a do último segundo, e fica a
média (`acompanharOOlhar`): por mais brusco que seja o movimento, cada mancha
demora 1 s a passar de um nível ao outro. As manchas ordenam-se pela distância
à câmara (`radialSorting`), para a ordem não mudar ao rodar.

Duas grelhas de um metro, vista de cima, dizem em cada sítio que níveis lá
estão e quanto se vê de cada um (`vigiarAsManchas`): uma com o pedaço que
mais os tem (e as manchas todas, que decidem a malha e as árvores dela),
outra com o que menos os tem — um nível só dá lugar ao outro onde todos os
pedaços do sítio têm o outro, senão via-se uma frincha escura na orla entre
dois pedaços. Cada mancha leva no azul uma marca do nível de onde vem
(`marcarAsManchas`).

Cada nível de cada pedaço aparece e desaparece em 1 s: sobe quando o motor
já o desenha, e desce só depois de o outro nível que o pedaço quer estar
inteiro. Um pedaço que vai para a malha desvanece-se primeiro, e só depois
sai (`segurarNaPassagem` em `public/lod-foco.mjs`). O motor só conta com um
nível por pedaço, por isso: o nível que sai fica guardado até se
desvanecer, o do meio de cada pedaço tem um lugar seu na memória gráfica
(`separarLugares` — sem isso os dois disputavam o mesmo e a zona ficava
preta umas imagens), e juntar ou largar níveis só se faz na atualização do
próprio motor.

Um pedaço que acabou de trocar não volta ao nível de onde veio antes de
2,5 s, para não piscar. Onde as manchas ainda não chegaram, ou já se foram,
fica a malha, e por isso não há buracos.

## De onde vem

Do mesmo processamento do MipMap Desktop que deu o splat (voo de
2026-02-15, projeto `a27723fa…`, pasta `result/3D/model-b3dm`, 3D Tiles com
peças Draco e texturas JPEG). A malha e o splat estão no mesmo referencial
(ENU com origem em 38,6715844022 N, −9,1824929236), por isso o encaixe é
exacto: a cena do site é `(leste, cima + 52,985, −norte)`. O 52,985 foi
medido contra as manchas do próprio site (moda da diferença de altura,
nenhum desvio na horizontal a 25 cm) e bate com o que a navegação já tinha
medido (52,99, `scripts/navegacao/comum.py`).

## O corte

O contorno é tirado das manchas que o site mostra (`public/splat`, nível 0):
grelha de meio metro, fecho de 1,5 m, maior zona, contorno de fora,
simplificado a 30 cm. Cada triângulo da malha é cortado por esse contorno —
os que o atravessam são cortados à medida. A malha acaba onde o splat acaba.

Para limpar os dentes e franjas irregulares da orla das manchas sem comer o
bairro, o passo 6 (`6_aparar_contorno.py`) calcula um contorno fluido ($C^\infty$)
estritamente inscrito na malha original (abertura + fecho morfológico,
filtragem gaussiana periódica e onda suave interior ao longo da normal da
curva — preserva cantos, estradas, rotunda e casas, aparando cerca de 4 % só
na franja exterior) e aplica o corte booleano 3D às peças `.glb` (mantendo as
texturas KTX2 intactas) e às manchas das árvores.

## Os passos

Com Python 3.12 (numpy, opencv, pillow, shapely, DracoPy) e o `ktx` da
Khronos, a partir da raiz do site:

```
python scripts/malha/1_contorno.py          # contorno do splat do site
python scripts/malha/2_recortar.py 2.5      # peças do MipMap, recortadas
python scripts/malha/3_atlas.py 2.5         # atlas de texturas + cena + Draco
python scripts/malha/4_arvores.py v4        # árvores em manchas: public/malha/v4/arvores
python scripts/malha/5_empacotar.py v4      # malha sem copas: public/malha/v4/*.glb + malha.json
python scripts/malha/6_aparar_contorno.py git:HEAD:v6 v8  # boolean de contorno fluido (mantém KTX2)
python scripts/malha/7_alargar_arvores.py v8 v9 2         # mais splat à volta das árvores (só as árvores mudam)
python scripts/malha/8_fechar_degraus.py v8 v10 501e53b   # fecha os degraus debaixo das copas (só as peças mudam)
python scripts/malha/9_copas_ao_longe.py v10 v9/arvores v11 501e53b  # copas em malha para as árvores ao longe
```

O passo 8 corrige as frinchas pretas debaixo de algumas árvores. Não eram
buracos vistos de cima: eram degraus. O mesmo ponto da malha está guardado
várias vezes (uma por bocado de fotografia e por peça), e ao baixar as copas
umas cópias desceram e outras não; entre elas ficou um degrau sem parede, e
de lado via-se através dele. Agora as cópias de um ponto ficam todas à
altura da mais baixa — mas só as que na malha original (a v2, no commit
501e53b, antes de se baixarem as copas) eram um ponto só, para não colar o
cimo de uma parede ao pé dela. Em 2026-12-01: 23 698 pontos juntados (o
maior degrau tinha 7 m), 1 876 deixados como estavam.

O passo 7 só precisa do que está no site (as peças e as árvores da versão de
origem, e o splat do bairro): não precisa do MipMap nem dos intermédios. Em
2026-12-01 os ficheiros do MipMap e os intermédios já não estavam no disco,
por isso os passos 1 a 6 não se podem refazer sem os voltar a exportar.
As árvores da v8 saíram do site; para refazer o passo 7 com outra distância,
traga-as de volta do git (`git checkout 272ac7d -- public/malha/v8/arvores`)
e dê-lhe uma versão nova (correr sobre a v9 alargaria o já alargado).

Os intermédios (pesados) ficam em `E:/Malha Viva - trabalho/malha`
(`MALHA_TRABALHO` muda-o; `MIPMAP_RESULTADO` muda onde está o MipMap).
Ao refazer, dê-se uma versão nova nos passos 4 e 5 (a mesma nos dois) e apague-se a pasta
da antiga: as peças são guardadas pelos navegadores um ano, o índice não.

## As árvores

Uma copa de árvore não tem pele: numa malha vira uma bolha verde. Por isso
as árvores saem da malha e passam a ser **manchas**, tiradas do splat do
próprio site (passo 4), desenhadas por cima da malha. O resto continua malha.

- **Onde há árvores** (grelha de meio metro): mais de 1,5 m acima do chão e
  verde. O cimo é o da malha; o chão é o cimo "aberto" com um disco de 30 m
  (tira casas e árvores) e esbatido; o verde é o índice 2G−R−B das manchas
  do cimo. Limpa-se (nada abaixo de 4 m²) e alarga-se 1,5 m para apanhar a
  orla da copa. Fica uma imagem para ver em `<trabalho>/arvores/arvores.png`.
- **A malha** não perde nada: as copas são **baixadas** (passo 5). É copa um
  triângulo mais de 0,8 m acima do chão e: na zona das árvores, no miolo ou
  verde na fotografia; ou, até 3 m dela, debaixo do cimo das manchas das
  árvores, ou num sítio onde o splat do bairro não tem nada (bocados da
  bolha da copa a pairar por cima da estrada, pintados com a estrada).
  - Apagá-las deixava buracos — o drone não vê o chão debaixo das árvores,
    por isso a malha não o tem (v3). Baixá-las até à estimativa do chão
    abria valas na orla do bairro, onde a estrada está num aterro e a
    estimativa fica 3 m abaixo dela (v4). Agora descem como um **pano
    esticado** entre os vértices que ficam à volta (`pano` no passo 5):
    assentam na estrada, no quintal ou no beiral que as rodeia.
  - Depois, perto das árvores, os **bicos** (vértices mais de 40 cm acima de
    todos os vizinhos) descem à média dos vizinhos.
  - A malha é pintada dos dois lados, para onde dobra não ficar uma frincha
    preta.
- **As manchas** são as dessa zona, do chão (−0,5 m) até 1,5 m acima do
  cimo, sem as soltas maiores do que 1,5 m e, na orla, só as verdes, do **nível 1** do splat (um
  décimo do mais fino). O nível 0 fica quase igual ao bairro no computador,
  mas são dez vezes mais manchas: de mais para um telemóvel. Ensaio de
  2026-11-21 no centro do bairro: nível 1 = 36 mil manchas, 0,5 MB; nível 0
  = 325 mil, 4,2 MB.
- **À volta** (passo 7, v9): até 2 m da zona das árvores entram também
  todas as manchas do bairro (não só as verdes) — o chão, os quintais e os
  beirais deixam de ser a malha esticada debaixo da copa baixada. 455 mil
  manchas, 5,8 MB (eram 247 mil, 3,2 MB).
- **Ao longe** (passo 9, v11): no Baixo, em qualquer aparelho, as árvores
  em manchas desvanecem-se entre 150 e 200 m da câmara e, no lugar delas,
  aparecem as **copas em malha**: a pele que a malha original (v2) tinha
  por cima das árvores — os triângulos com algum ponto que desceu mais de
  30 cm, só na zona das árvores —, com a fotografia da peça a que
  pertencem (as texturas não mudaram desde a v2, por isso as copas não
  levam textura). 115 mil triângulos, 0,5 MB. Perto não se pintam, e o
  leitor de sítios não as vê (`copasSoAoLonge` em `public/bairro-malha.mjs`).
  Prova: `bun scripts/testar-copas.mjs --fotos=pasta`.
- Ficam de fora: arbustos baixos e as encostas de mato (abaixo de 1,5 m), e
  alguma árvore pequena que escape.

## Escolhas (mudáveis)

- **Nível de detalhe:** peças com erro geométrico até 2,5 m (o nível logo
  acima do mais fino): ~680 mil triângulos dentro do contorno. O mais fino
  tem 1,1 milhões e o dobro das texturas.
- **Texturas:** 14 atlas de 2048 px, arrumados para caberem em 16, cada um
  uma zona do bairro (um desenho por atlas), em **KTX2 (Basis ETC1S,
  qualidade 255)**: a placa gráfica guarda-os comprimidos — cerca de 40 MB
  de memória gráfica, 13,5 MB a descarregar com a geometria. A v1 levava
  WebP de 1024 px: 80 MB de memória gráfica e menos nítida.
- **Sem luz:** a fotografia já traz a luz do dia do voo (material sem
  iluminação, `KHR_materials_unlit`).
- **Anti-serrilhado** ligado e até 1,5 pontos por ponto do ecrã (máx. 1,6
  milhões de pontos), porque a malha é barata de pintar; em poupança, sem
  anti-serrilhado e 0,5 milhões.

## Texturas comprimidas

Fazem-se com o `ktx` da Khronos (KTX-Software 4.4.2, instalado em
`%LOCALAPPDATA%\Programs\KTX-Software`; `KTX=caminho` muda-o). No site, o
transcodificador Basis do PlayCanvas (`public/motor/basis-2.21.4/`, de
`examples/assets/wasm/basis/` do repositório do motor, tag v2.21.4) passa-as
no aparelho ao formato que a placa gráfica dele entende (ETC, ASTC ou DXT).
`4_empacotar.py <versão> 1024 2.5 webp` volta a fazer a versão WebP.
