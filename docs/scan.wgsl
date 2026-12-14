// One Bitcoin header per invocation. Input words are big-endian except for
// the native u32 start nonce and batch length. Output is in display order.
@group(0) @binding(0) var<storage, read> data: array<u32>;
@group(0) @binding(1) var<storage, read_write> hashes: array<u32>;
alias State = array<u32, 8>;
alias Chunk = array<u32, 16>;
const initial = State(
    0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au,
    0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u
);

fn rotate(x: u32, n: u32) -> u32 {
    return (x >> n) | (x << (32u - n));
}

fn compress(state: State, input: Chunk) -> State {
    var w = input;
    var a = state[0]; var b = state[1]; var c = state[2]; var d = state[3];
    var e = state[4]; var f = state[5]; var g = state[6]; var h = state[7];
    for (var i = 0u; i < 64u; i++) {
        let j = i % 16u;
        if (i >= 16u) {
            let x = w[(i-15u) % 16u];
            let y = w[(i-2u) % 16u];
            let s0 = rotate(x, 7u) ^ rotate(x, 18u) ^ (x >> 3u);
            let s1 = rotate(y, 17u) ^ rotate(y, 19u) ^ (y >> 10u);
            w[j] = w[j] + s0 + w[(i-7u) % 16u] + s1;
        }
        let sum1 = rotate(e, 6u) ^ rotate(e, 11u) ^ rotate(e, 25u);
        let choose = (e & f) ^ (~e & g);
        let t1 = h + sum1 + choose + data[21u+i] + w[j];
        let sum0 = rotate(a, 2u) ^ rotate(a, 13u) ^ rotate(a, 22u);
        let majority = (a & b) ^ (a & c) ^ (b & c);
        h = g; g = f; f = e; e = d + t1;
        d = c; c = b; b = a; a = t1 + sum0 + majority;
    }
    return State(state[0]+a, state[1]+b, state[2]+c, state[3]+d,
                 state[4]+e, state[5]+f, state[6]+g, state[7]+h);
}

@compute @workgroup_size(64)
fn scan(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= data[20]) { return; }
    var first: Chunk;
    for (var i = 0u; i < 16u; i++) { first[i] = data[i]; }
    var tail: Chunk;
    tail[0] = data[16]; tail[1] = data[17]; tail[2] = data[18];
    let n = data[19] + id.x;
    tail[3] = (n << 24u) | ((n & 0xff00u) << 8u) | ((n >> 8u) & 0xff00u) | (n >> 24u);
    tail[4] = 0x80000000u;
    tail[15] = 640u;
    let mid = compress(compress(initial, first), tail);
    var second: Chunk;
    for (var i = 0u; i < 8u; i++) { second[i] = mid[i]; }
    second[8] = 0x80000000u;
    second[15] = 256u;
    let digest = compress(initial, second);
    for (var i = 0u; i < 8u; i++) { hashes[8u*id.x+i] = digest[7u-i]; }
}
