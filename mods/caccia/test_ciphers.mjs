import assert from "node:assert/strict";
import {
  analyzeString,
  caesarShift,
  caesarAll,
  vigenere,
  tryBase64,
  tryHex,
  tryBinary,
  tryMorse,
  tryA1Z26,
  runAllDecoders,
} from "./ciphers.js";

// 1. Base64 (example from AGENTS.md)
const b64 = tryBase64("VmlhIENyaXN0b2Zvcm8gQ29sb21ibywgTWV0YQ==");
assert.equal(b64.valid, true);
assert.equal(b64.text, "Via Cristoforo Colombo, Meta");

// 2. Hex -> ASCII
const hx = tryHex("#566961");
assert.equal(hx.valid, true);
assert.equal(hx.looksReadable, true);
assert.equal(hx.text, "Via");

// 3. Caesar 26 EN & 21 IT
const c26 = caesarShift("Yld Odppd", 23, "26"); // -3
assert.equal(c26, "Via Lamma");
const c26All = caesarAll("Yld Odppd", "26");
assert.ok(c26All.some((x) => x.text === "Via Lamma"));

const enc21 = caesarShift("Via Roma", 3, "21");
const c21All = caesarAll(enc21, "21");
assert.ok(c21All.some((x) => x.text === "Via Roma"));

// 4. Vigenere
const vigEnc = vigenere("Via Lamma, Meta", "SORRENTO", { mode: "encrypt", alphabet: "26" });
const vigDec = vigenere(vigEnc, "SORRENTO", { mode: "decrypt", alphabet: "26" });
assert.equal(vigDec, "Via Lamma, Meta");

// 5. Binary (8-bit, 7-bit, 5-bit)
const bin8 = tryBinary("01010110 01101001 01100001"); // "Via"
assert.equal(bin8.valid, true);
assert.equal(bin8.ascii, "Via");

const bin7 = tryBinary("101011011010011100001"); // "Via" packed 7-bit
assert.equal(bin7.valid, true);
assert.equal(bin7.ascii7, "Via");

const bin5 = tryBinary("01101001011010000001"); // M E T A -> 13 5 20 1
assert.equal(bin5.valid, true);
assert.equal(bin5.a5bit, "meta");

// 6. Morse
const m = tryMorse("...- .. .- / -- . - .-");
assert.equal(m.valid, true);
assert.equal(m.text, "VIA META");

// 7. A1Z26 (26 & 21)
const a26 = tryA1Z26("13-5-20-1", "26");
assert.equal(a26.valid, true);
assert.equal(a26.numToAlpha, "meta");

const a21 = tryA1Z26("11-5-18-1", "21"); // m=11, e=5, t=18, a=1 in 21-letter Italian alphabet
assert.equal(a21.valid, true);
assert.equal(a21.numToAlpha, "meta");

// 8. String analysis (acrostic & uppercase)
const st = analyzeString("Via\nIsola\nAmalfi");
assert.equal(st.upper, "VIA");
assert.equal(st.lineFirsts, "VIA");
assert.equal(st.lines, 3);

// 9. runAllDecoders integration
const all = runAllDecoders("VmlhIENyaXN0b2Zvcm8gQ29sb21ibywgTWV0YQ==", { key: "", alphabet: "26" });
assert.ok(all.highlights.some((h) => h.label === "Base64" && h.text === "Via Cristoforo Colombo, Meta"));

console.log("test_ciphers.mjs: ALL PASSED");
