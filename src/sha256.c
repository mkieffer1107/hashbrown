// Double SHA-256 for Bitcoin's 80-byte header. This code only handles
// fixed-size messages. All scheduling and network activity live in JS.
#include <stdint.h>

static const uint32_t initial[8] = {
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
};

static const uint32_t constants[64] = {
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5,
    0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
    0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
    0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3,
    0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5,
    0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
};

static inline uint32_t rotate(uint32_t x, unsigned n) {
    return (x >> n) | (x << (32 - n));
}

// The first 16 schedule words are the input chunk in big-endian order.
static void compress(const uint32_t state[8], uint32_t words[64], uint32_t out[8]) {
    for (unsigned i = 16; i < 64; i++) {
        uint32_t x = words[i - 15], y = words[i - 2];
        uint32_t s0 = rotate(x, 7) ^ rotate(x, 18) ^ (x >> 3);
        uint32_t s1 = rotate(y, 17) ^ rotate(y, 19) ^ (y >> 10);
        words[i] = words[i - 16] + s0 + words[i - 7] + s1;
    }

    uint32_t a = state[0], b = state[1], c = state[2], d = state[3];
    uint32_t e = state[4], f = state[5], g = state[6], h = state[7];
    for (unsigned i = 0; i < 64; i++) {
        uint32_t sum1 = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25);
        uint32_t choose = (e & f) ^ (~e & g);
        uint32_t t1 = h + sum1 + choose + constants[i] + words[i];
        uint32_t sum0 = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22);
        uint32_t majority = (a & b) ^ (a & c) ^ (b & c);
        uint32_t t2 = sum0 + majority;

        h = g;
        g = f;
        f = e;
        e = d + t1;
        d = c;
        c = b;
        b = a;
        a = t1 + t2;
    }
    out[0] = state[0] + a;
    out[1] = state[1] + b;
    out[2] = state[2] + c;
    out[3] = state[3] + d;
    out[4] = state[4] + e;
    out[5] = state[5] + f;
    out[6] = state[6] + g;
    out[7] = state[7] + h;
}

uint32_t header[20];
uint32_t best[8];
static uint32_t midstate[8];
static uint32_t tail[64] = {[4] = 0x80000000, [15] = 80 * 8};
static uint32_t second[64] = {[8] = 0x80000000, [15] = 32 * 8};

void prepare(void) {
    // The first chunk is independent of the nonce.
    uint32_t first[64];
    for (unsigned i = 0; i < 16; i++) first[i] = __builtin_bswap32(header[i]);
    compress(initial, first, midstate);
    for (unsigned i = 0; i < 3; i++) tail[i] = __builtin_bswap32(header[16 + i]);
}

static int lower(const uint32_t hash[8]) {
    // Bitcoin interprets the digest as a little-endian integer.
    for (int i = 7; i >= 0; i--) {
        if (hash[i] != best[i]) return __builtin_bswap32(hash[i]) < __builtin_bswap32(best[i]);
    }
    return 0;
}

// Return the lowest hash's nonce and expose its digest via best.
// A batch contains a solution iff its lowest hash meets the target.
uint32_t scan(uint32_t start, uint32_t count) {
    uint32_t winner = start;
    for (uint32_t offset = 0; offset < count; offset++) {
        uint32_t hash[8];
        tail[3] = __builtin_bswap32(start + offset);
        compress(midstate, tail, second);
        compress(initial, second, hash);
        if (offset == 0 || lower(hash)) {
            winner = start + offset;
            for (unsigned i = 0; i < 8; i++) best[i] = hash[i];
        }
    }
    // WASM stores each word little-endian. Reverse word order too so the
    // exported bytes form the usual Bitcoin display hash.
    for (unsigned i = 0; i < 4; i++) {
        uint32_t tmp = best[i];
        best[i] = best[7 - i];
        best[7 - i] = tmp;
    }
    return winner;
}
