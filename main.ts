// Fastest Bulk IBAN Checksum Validator in Node — make.fun entry.
// Reads the single /input/<id>.in file (one IBAN candidate per line),
// writes /output/<id>.out with "<CC> VALID" / "<CC> INVALID" per line.
//
// Strategy: one Buffer read, single byte scan, no split/regex/toUpperCase
// per line. Lookup tables classify bytes; spaces are skipped, a-z is
// uppercased via table, any byte >= 128 (UTF-8 lead/continuation of a
// non-ASCII letter) is simply "not an ASCII letter/digit" and fails the
// pattern. Mod-97 is incremental (no BigInt): digit d -> rem*10+d,
// letter value v (10..35) -> rem*100+v, reduced mod 97 each step.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";

const inDir = process.env.MAKEFUN_INPUT_DIR || "/input";
const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";

const entries = readdirSync(inDir);
let inName = entries[0];
for (let i = 0; i < entries.length; i++) {
  if (entries[i].endsWith(".in")) { inName = entries[i]; break; }
}
const dot = inName.lastIndexOf(".");
const outName = (dot > 0 ? inName.slice(0, dot) : inName) + ".out";

const buf = readFileSync(inDir + "/" + inName);
const n = buf.length;

// Byte classification tables.
// cls: 0 = other, 1 = ASCII letter, 2 = ASCII digit, 3 = space, 4 = LF
// norm: byte after uppercasing a-z (identity otherwise)
// mul/add: mod-97 step for a normalized letter/digit byte
const cls = new Uint8Array(256);
const norm = new Uint8Array(256);
const mul = new Uint8Array(256);
const add = new Uint8Array(256);
for (let b = 0; b < 256; b++) norm[b] = b;
for (let b = 65; b <= 90; b++) { cls[b] = 1; mul[b] = 100; add[b] = b - 55; }
for (let b = 97; b <= 122; b++) { cls[b] = 1; norm[b] = b - 32; }
for (let b = 48; b <= 57; b++) { cls[b] = 2; mul[b] = 10; add[b] = b - 48; }
cls[32] = 3;
cls[10] = 4;
// rem < 97, so rem*100+35 <= 9735: table beats % in the hot loop.
const mod97 = new Uint8Array(9736);
for (let i = 0; i < 9736; i++) mod97[i] = i % 97;

// Output buffer, grown by doubling when needed. A verdict line is at
// most 11 bytes ("CC INVALID\n"); typical input lines are far longer,
// so starting at input size rarely needs a grow.
let outCap = n > 1024 ? n : 1024;
let out = Buffer.allocUnsafe(outCap);
let o = 0;

// Per-line state. `chars` keeps the first 34 stripped+uppercased bytes
// (enough for CC and mod-97; longer lines are INVALID by length but
// still need their CC). `count` is the full stripped length.
const chars = new Uint8Array(34);
let count = 0;
let patternOk = 1;

// Single scan; line finalization is inlined at each LF so the hot loop
// keeps all state in locals (no per-line call or closure traffic).
// The loop runs one step past the end with a virtual LF when the file
// does not end with one (spec guarantees LF after every line; this is
// just tolerance), and not at all for an empty file.
const end = n > 0 && buf[n - 1] !== 10 ? n + 1 : n;
for (let i = 0; i < end; i++) {
  const b = i < n ? buf[i] : 10;
  const c = cls[b];
  if (c === 4) {
    let valid = 0;
    if (patternOk === 1 && count >= 15 && count <= 34) {
      // mod-97 over chars[4..count) followed by chars[0..4)
      let rem = 0;
      for (let j = 4; j < count; j++) {
        const ch = chars[j];
        rem = mod97[rem * mul[ch] + add[ch]];
      }
      for (let j = 0; j < 4; j++) {
        const ch = chars[j];
        rem = mod97[rem * mul[ch] + add[ch]];
      }
      if (rem === 1) valid = 1;
    }
    if (o + 11 > outCap) {
      const bigger = Buffer.allocUnsafe(outCap * 2);
      out.copy(bigger, 0, 0, o);
      out = bigger;
      outCap *= 2;
    }
    // CC: first two stripped chars when both are ASCII letters, else XX.
    if (count >= 2 && chars[0] >= 65 && chars[0] <= 90 && chars[1] >= 65 && chars[1] <= 90) {
      out[o] = chars[0];
      out[o + 1] = chars[1];
    } else {
      out[o] = 88; // X
      out[o + 1] = 88;
    }
    out[o + 2] = 32; // space
    if (valid === 1) {
      out[o + 3] = 86; // V
      out[o + 4] = 65; // A
      out[o + 5] = 76; // L
      out[o + 6] = 73; // I
      out[o + 7] = 68; // D
      out[o + 8] = 10; // LF
      o += 9;
    } else {
      out[o + 3] = 73; // I
      out[o + 4] = 78; // N
      out[o + 5] = 86; // V
      out[o + 6] = 65; // A
      out[o + 7] = 76; // L
      out[o + 8] = 73; // I
      out[o + 9] = 68; // D
      out[o + 10] = 10; // LF
      o += 11;
    }
    count = 0;
    patternOk = 1;
  } else if (c === 3) {
    // space: stripped, ignore
  } else {
    const pos = count;
    count++;
    if (pos < 34) chars[pos] = norm[b];
    // Pattern: pos 0,1 letters; pos 2,3 digits; pos >=4 alphanumeric.
    if (pos < 2) {
      if (c !== 1) patternOk = 0;
    } else if (pos < 4) {
      if (c !== 2) patternOk = 0;
    } else if (c === 0) {
      patternOk = 0;
    }
  }
}

writeFileSync(outDir + "/" + outName, out.subarray(0, o));
