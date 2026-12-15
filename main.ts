// Fastest Top-10 Word Frequency Sprint in Node (version 2: performance)
//
// One pass over the input Buffer with a custom open-addressing hash table,
// avoiding a string allocation per word occurrence:
//
// - Words of up to 11 letters are packed exactly into a number in base 27
//   (key starts at 1, then key = key * 27 + letter, letter in 1..26).
//   The largest such key is below 27^11 * 2 < 2^53, so it is an exact
//   integer and two different short words never share a key. In particular
//   "constructor" (11 letters) is just a number here, not an object key.
// - Longer words are stored under a negative key derived from a hash of the
//   whole word (seeded by the packed first 11 letters, then FNV-1a over the
//   remaining letters). A hash match is never trusted: the candidate word's
//   bytes in the input buffer are compared in full before counting, so
//   hash-colliding words stay separate however long they are.
// - Counts live in a Uint32Array, so counts past 65,535 are exact.
// - The table grows (rehashing by key) if it ever fills past 70%, so no
//   input can make probing run forever.
// - The best ten are selected in one scan over the distinct words, keeping a
//   small sorted array; ties are decided by comparing the words' bytes in
//   the buffer, and only the winning words are turned into strings.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

const files = readdirSync(inDir);
const name = files.find((f) => f.endsWith('.in')) || files[0];
const buf = readFileSync(inDir + '/' + name);
const n = buf.length;

let cap = 8192;
while (cap < n / 10) cap <<= 1;
let mask = cap - 1;
let shift = 32 - Math.log2(cap);
let limit = (cap * 0.7) | 0;
let keys = new Float64Array(cap);
let cnts = new Uint32Array(cap);
let starts = new Uint32Array(cap);
let lens = new Uint32Array(cap);
let slots = [];

let i = 0;
while (i < n) {
  let c = buf[i];
  if (c < 97 || c > 122) { i++; continue; }
  const start = i;
  let key = 1;
  let len = 0;
  // Pack up to 11 letters; stop at the first non-letter or at end of input.
  while (len < 11) {
    key = key * 27 + (c - 96);
    i++;
    len++;
    if (i >= n) { c = 0; break; }
    c = buf[i];
    if (c < 97 || c > 122) break;
  }
  let storeKey;
  if (len === 11 && c >= 97 && c <= 122) {
    // Long word: hash the remaining letters, seeded by the packed prefix.
    let h = (key | 0) ^ Math.imul(Math.floor(key / 4294967296), 0x9e3779b1);
    do {
      h = Math.imul(h ^ c, 0x01000193);
      i++;
      len++;
    } while (i < n && (c = buf[i]) >= 97 && c <= 122);
    storeKey = -(h >>> 0) - 1;
  } else {
    storeKey = key;
  }

  // Fibonacci hashing of the key's low 32 bits (for long words storeKey|0
  // is the bitwise complement of the word hash, an equally good input).
  let idx = Math.imul(storeKey | 0, 2654435761) >>> shift;
  while (true) {
    if (cnts[idx] === 0) {
      keys[idx] = storeKey;
      cnts[idx] = 1;
      starts[idx] = start;
      lens[idx] = len;
      slots.push(idx);
      if (slots.length > limit) {
        const oKeys = keys, oCnts = cnts, oStarts = starts, oLens = lens, oSlots = slots;
        cap <<= 1;
        mask = cap - 1;
        shift = 32 - Math.log2(cap);
        limit = (cap * 0.7) | 0;
        keys = new Float64Array(cap);
        cnts = new Uint32Array(cap);
        starts = new Uint32Array(cap);
        lens = new Uint32Array(cap);
        slots = [];
        for (let s = 0; s < oSlots.length; s++) {
          const oi = oSlots[s];
          let ni = Math.imul(oKeys[oi] | 0, 2654435761) >>> shift;
          while (cnts[ni] !== 0) ni = (ni + 1) & mask;
          keys[ni] = oKeys[oi];
          cnts[ni] = oCnts[oi];
          starts[ni] = oStarts[oi];
          lens[ni] = oLens[oi];
          slots.push(ni);
        }
      }
      break;
    }
    if (keys[idx] === storeKey) {
      if (storeKey > 0) { cnts[idx]++; break; }
      // Long word: only count it if the bytes really are the same word.
      if (lens[idx] === len) {
        const s0 = starts[idx];
        let eq = buf[s0 + len - 1] === buf[start + len - 1];
        if (eq) {
          for (let j = 0; j < len - 1; j++) {
            if (buf[s0 + j] !== buf[start + j]) { eq = false; break; }
          }
        }
        if (eq) { cnts[idx]++; break; }
      }
    }
    idx = (idx + 1) & mask;
  }
}

// Select the ten best distinct words: count descending, ties by ascending
// byte order of the word itself.
const topS = new Int32Array(10);
const topL = new Int32Array(10);
const topC = new Int32Array(10);
let topN = 0;
for (let s = 0; s < slots.length; s++) {
  const idx = slots[s];
  const c = cnts[idx];
  const st = starts[idx];
  const l = lens[idx];
  if (topN === 10) {
    if (c < topC[9]) continue;
    if (c === topC[9]) {
      const ws = topS[9];
      const wl = topL[9];
      const m = l < wl ? l : wl;
      let d = 0;
      for (let j = 0; j < m; j++) { d = buf[st + j] - buf[ws + j]; if (d) break; }
      if (d > 0 || (d === 0 && l > wl)) continue;
    }
  }
  let p = topN < 10 ? topN : 9;
  while (p > 0) {
    const pc = topC[p - 1];
    if (pc > c) break;
    if (pc === c) {
      const ps = topS[p - 1];
      const pl = topL[p - 1];
      const m = pl < l ? pl : l;
      let d = 0;
      for (let j = 0; j < m; j++) { d = buf[ps + j] - buf[st + j]; if (d) break; }
      if (d < 0 || (d === 0 && pl < l)) break;
    }
    topS[p] = topS[p - 1];
    topL[p] = topL[p - 1];
    topC[p] = pc;
    p--;
  }
  topS[p] = st;
  topL[p] = l;
  topC[p] = c;
  if (topN < 10) topN++;
}

let out = '';
for (let t = 0; t < topN; t++) {
  out += buf.toString('latin1', topS[t], topS[t] + topL[t]) + ' ' + topC[t] + '\n';
}
writeFileSync(outDir + '/' + name.replace(/\.in$/, '') + '.out', out);
