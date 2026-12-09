/**
 * A linha do bairro: o mesmo contorno a que a malha poligonal foi cortada
 * (scripts/malha/6_aparar_contorno.py), agora a esconder o gaussian splat
 * por fora dela.
 *
 * As manchas não são cortadas nos ficheiros — estão todas lá. Quando o
 * motor as copia para a memória de desenho, as que caem fora da linha
 * (vistas de cima) ficam transparentes. O contorno vem de
 * contorno-do-bairro-pontos.mjs (scripts/malha/11_linha_do_splat.py).
 */
import { PONTOS } from './contorno-do-bairro-pontos.mjs?v=1';

const N = PONTOS.length;
const numero = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(v));
const lista = (fazer) => PONTOS.map(([x, z]) => fazer(numero(x), numero(z))).join(',');

/** Funções `dentroDoContorno(centro)` em GLSL. */
export const CONTORNO_GLSL = `
const vec2 CONTORNO_DO_BAIRRO[${N}] = vec2[${N}](${lista((x, z) => `vec2(${x},${z})`)});
bool dentroDoContorno(vec3 m) {
    // A cópia das manchas chega no referencial do mundo, que aqui bate com
    // o da malha (medido: com z ao contrário a linha saía espelhada).
    vec3 c = vec3(m.x, m.y, m.z);
    bool d = false;
    int j = ${N - 1};
    for (int i = 0; i < ${N}; i++) {
        vec2 a = CONTORNO_DO_BAIRRO[i];
        vec2 b = CONTORNO_DO_BAIRRO[j];
        if ((a.y > c.z) != (b.y > c.z) && c.x < (b.x - a.x) * (c.z - a.y) / (b.y - a.y) + a.x) d = !d;
        j = i;
    }
    return d;
}`;

/** O mesmo, em WGSL. */
export const CONTORNO_WGSL = `
const CONTORNO_DO_BAIRRO = array<vec2f, ${N}>(${lista((x, z) => `vec2f(${x},${z})`)});
fn dentroDoContorno(m: vec3f) -> bool {
    let c = vec3f(m.x, m.y, m.z);
    var pontos = CONTORNO_DO_BAIRRO;
    var d = false;
    var j: i32 = ${N - 1};
    for (var i: i32 = 0; i < ${N}; i++) {
        let a = pontos[i];
        let b = pontos[j];
        if ((a.y > c.z) != (b.y > c.z) && c.x < (b.x - a.x) * (c.z - a.y) / (b.y - a.y) + a.x) { d = !d; }
        j = i;
    }
    return d;
}`;
