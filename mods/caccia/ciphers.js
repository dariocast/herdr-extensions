// Pure JS zero-latency cipher & encoding lab for Caccia al Tesoro.
// Works both in Herdr GPUI runtime and Node.js.

export const ALPHA26 = "abcdefghijklmnopqrstuvwxyz";
export const ALPHA21 = "abcdefghilmnopqrstuvz";

const IT_BIGRAMS = new Set([
  "ch", "in", "er", "re", "la", "di", "on", "to", "at", "en", "ti", "co",
  "de", "ri", "no", "ia", "an", "vi", "al", "st", "ta", "le", "el", "ar",
  "or", "ra", "ma", "me", "na", "li", "si", "se", "il", "un", "pr", "tr",
]);

const IT_PLACE_WORDS = [
  "via", "monte", "punta", "torre", "san", "santa", "capo", "piano",
  "sorrento", "meta", "massa", "amalfi", "positano", "praiano", "vico",
  "capri", "ravello", "crapolla", "sant", "corbo", "colombo", "lamma",
];

const MORSE_TABLE = {
  ".-": "A", "-...": "B", "-.-.": "C", "-..": "D", ".": "E", "..-.": "F",
  "--.": "G", "....": "H", "..": "I", ".---": "J", "-.-": "K", ".-..": "L",
  "--": "M", "-.": "N", "---": "O", ".--.": "P", "--.-": "Q", ".-.": "R",
  "...": "S", "-": "T", "..-": "U", "...-": "V", ".--": "W", "-..-": "X",
  "-.--": "Y", "--..": "Z",
  "-----": "0", ".----": "1", "..---": "2", "...--": "3", "....-": "4",
  ".....": "5", "-....": "6", "--...": "7", "---..": "8", "----.": "9",
  ".-.-.-": ".", "--..--": ",", "..--..": "?", "-..-.": "/",
};

function stripAccents(str) {
  return String(str || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function analyzeString(text) {
  const raw = String(text || "");
  const norm = stripAccents(raw).toLowerCase().replace(/[^a-z0-9]/g, "");
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const words = raw.trim() ? raw.trim().split(/\s+/) : [];
  const upper = raw.replace(/[^A-ZÀ-ÖØ-Þ]/g, "");
  const internalUpper = [];
  for (const w of raw.match(/[A-Za-zÀ-ÖØ-öø-ÿ]+/g) || []) {
    for (let i = 1; i < w.length; i++) {
      if (w[i] !== w[i].toLowerCase() && w[i] === w[i].toUpperCase()) internalUpper.push(w[i]);
    }
  }
  const lineFirsts = lines.map((l) => l.trim().replace(/^[^A-Za-zÀ-ÖØ-öø-ÿ0-9]+/, "").charAt(0)).join("");
  const lineLasts = lines.map((l) => l.trim().replace(/[^A-Za-zÀ-ÖØ-öø-ÿ0-9]+$/, "").slice(-1)).join("");
  const wordFirsts = words.map((w) => w.replace(/^[^A-Za-zÀ-ÖØ-öø-ÿ0-9]+/, "").charAt(0)).join("");

  const freqMap = new Map();
  for (const ch of stripAccents(raw).toLowerCase().replace(/[^a-z]/g, "")) {
    freqMap.set(ch, (freqMap.get(ch) || 0) + 1);
  }
  const topFreqs = [...freqMap.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([ch, count]) => `${ch}:${count}`);

  return {
    chars: raw.length,
    alphaChars: norm.replace(/[0-9]/g, "").length,
    words: words.length,
    lines: lines.length,
    upper,
    internalUpper: internalUpper.join(""),
    lineFirsts,
    lineLasts,
    wordFirsts,
    reversed: [...raw].reverse().join(""),
    anagramKey: [...norm].sort().join(""),
    topFreqs,
  };
}

export function scoreItalian(text) {
  const s = stripAccents(text).toLowerCase();
  const letters = s.replace(/[^a-z]/g, "");
  if (!letters.length) return 0;

  let score = 0;
  let vowels = 0;
  for (const ch of letters) {
    if ("aeiou".includes(ch)) vowels++;
  }
  const vRatio = vowels / letters.length;
  score += Math.max(0, 25 - Math.abs(vRatio - 0.44) * 60);

  for (let i = 0; i < letters.length - 1; i++) {
    if (IT_BIGRAMS.has(letters.slice(i, i + 2))) score += 4;
  }
  for (const w of IT_PLACE_WORDS) {
    if (new RegExp(`\\b${w}\\b`, "i").test(s)) score += 25;
  }
  if (/[jqwxy]/.test(letters)) score -= 6;
  return Math.round(score);
}

function getAlpha(mode) {
  return mode === "21" ? ALPHA21 : ALPHA26;
}

export function caesarShift(text, shift, mode = "26") {
  const alpha = getAlpha(mode);
  const n = alpha.length;
  const k = ((shift % n) + n) % n;
  const norm = stripAccents(text);
  let out = "";
  for (const ch of norm) {
    const low = ch.toLowerCase();
    const idx = alpha.indexOf(low);
    if (idx === -1) {
      out += ch;
    } else {
      const mapped = alpha[(idx + k) % n];
      out += ch === ch.toUpperCase() && ch !== low ? mapped.toUpperCase() : mapped;
    }
  }
  return out;
}

export function caesarAll(text, mode = "26") {
  const alpha = getAlpha(mode);
  const n = alpha.length;
  const results = [];
  for (let shift = 1; shift < n; shift++) {
    const decoded = caesarShift(text, shift, mode);
    results.push({
      shift,
      backShift: n - shift,
      text: decoded,
      score: scoreItalian(decoded),
    });
  }
  results.sort((a, b) => b.score - a.score || a.shift - b.shift);
  return results;
}

export function vigenere(text, key, { mode = "decrypt", alphabet = "26" } = {}) {
  const alpha = getAlpha(alphabet);
  const n = alpha.length;
  const cleanKey = [...stripAccents(key).toLowerCase()].filter((c) => alpha.includes(c));
  if (!cleanKey.length) return "";

  const norm = stripAccents(text);
  let out = "";
  let ki = 0;
  for (const ch of norm) {
    const low = ch.toLowerCase();
    const idx = alpha.indexOf(low);
    if (idx === -1) {
      out += ch;
      continue;
    }
    const shift = alpha.indexOf(cleanKey[ki % cleanKey.length]);
    ki++;
    const nextIdx = mode === "encrypt" ? (idx + shift) % n : (idx - shift + n) % n;
    const mapped = alpha[nextIdx];
    out += ch === ch.toUpperCase() && ch !== low ? mapped.toUpperCase() : mapped;
  }
  return out;
}

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function decodeBase64Bytes(input) {
  const clean = input.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  if (!clean || clean.length % 4 === 1 || /[^A-Za-z0-9+/=]/.test(clean)) return null;
  const padded = clean + "=".repeat((4 - (clean.length % 4)) % 4);
  const bytes = [];
  for (let i = 0; i < padded.length; i += 4) {
    const c1 = B64_CHARS.indexOf(padded[i]);
    const c2 = B64_CHARS.indexOf(padded[i + 1]);
    const c3 = padded[i + 2] === "=" ? -1 : B64_CHARS.indexOf(padded[i + 2]);
    const c4 = padded[i + 3] === "=" ? -1 : B64_CHARS.indexOf(padded[i + 3]);
    if (c1 < 0 || c2 < 0 || (padded[i + 2] !== "=" && c3 < 0) || (padded[i + 3] !== "=" && c4 < 0)) return null;
    bytes.push((c1 << 2) | (c2 >> 4));
    if (c3 >= 0) bytes.push(((c2 & 15) << 4) | (c3 >> 2));
    if (c4 >= 0) bytes.push(((c3 & 3) << 6) | c4);
  }
  return new Uint8Array(bytes);
}

function printableRatio(str) {
  if (!str) return 0;
  let ok = 0;
  for (const ch of str) {
    const cp = ch.codePointAt(0) || 0;
    if ((cp >= 32 && cp <= 126) || cp >= 160 || ch === "\n" || ch === "\t") ok++;
  }
  return ok / str.length;
}

export function tryBase64(text) {
  const raw = String(text || "").trim();
  if (raw.length < 4) return { valid: false };
  const bytes = decodeBase64Bytes(raw);
  if (!bytes || !bytes.length) return { valid: false };
  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const ratio = printableRatio(decoded);
    if (ratio < 0.85) return { valid: false };
    return { valid: true, text: decoded, printableRatio: ratio };
  } catch {
    return { valid: false };
  }
}

export function tryHex(text) {
  const raw = String(text || "").trim();
  const stripped = raw.replace(/0x/gi, "").replace(/[#:\s,;.-]+/g, "");
  if (stripped.length < 2 || stripped.length % 2 !== 0 || /[^0-9a-fA-F]/.test(stripped)) {
    return { valid: false };
  }
  const bytes = new Uint8Array(stripped.length / 2);
  const decimals = [];
  for (let i = 0; i < stripped.length; i += 2) {
    const b = parseInt(stripped.slice(i, i + 2), 16);
    bytes[i / 2] = b;
    decimals.push(b);
  }
  let decoded = "";
  let utf8Ok = true;
  try {
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    utf8Ok = false;
    decoded = [...bytes].map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : ".")).join("");
  }
  const ratio = utf8Ok ? printableRatio(decoded) : 0;
  return {
    valid: true,
    text: decoded,
    decimals: decimals.join(" "),
    printableRatio: ratio,
    looksReadable: utf8Ok && ratio >= 0.85,
  };
}

export function tryBinary(text, alphabet = "26") {
  const raw = String(text || "").trim();
  if (!raw) return { valid: false };
  let bitsOnly = raw.replace(/\s+/g, "");
  if (/[^01]/.test(bitsOnly)) {
    // Auto-map 2-symbol strings (e.g. ●/○ or ■/□) if length >= 8
    const uniq = [...new Set([...bitsOnly])];
    if (uniq.length === 2 && bitsOnly.length >= 8) {
      bitsOnly = [...bitsOnly].map((c) => (c === uniq[0] ? "0" : "1")).join("");
    } else {
      return { valid: false };
    }
  }
  if (bitsOnly.length < 5) return { valid: false };

  const out = {};
  const chunkBits = (width) => {
    if (bitsOnly.length % width !== 0) return null;
    const arr = [];
    for (let i = 0; i < bitsOnly.length; i += width) {
      arr.push(parseInt(bitsOnly.slice(i, i + width), 2));
    }
    return arr;
  };

  // Support explicit space-separated binary tokens first
  const tokens = raw.split(/\s+/).filter(Boolean);
  if (tokens.length >= 2 && tokens.every((t) => /^[01]+$/.test(t))) {
    const vals = tokens.map((t) => parseInt(t, 2));
    if (vals.every((v) => v >= 32 && v <= 126)) {
      out.ascii = vals.map((v) => String.fromCharCode(v)).join("");
    }
    const alpha = getAlpha(alphabet);
    if (vals.every((v) => v >= 1 && v <= alpha.length)) {
      out.a1z26 = vals.map((v) => alpha[v - 1]).join("");
    }
  }

  const b8 = chunkBits(8);
  if (b8 && !out.ascii) {
    try {
      const txt = new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(b8));
      if (printableRatio(txt) >= 0.85) out.ascii8 = txt;
    } catch {}
  }

  const b7 = chunkBits(7);
  if (b7 && b7.every((v) => v >= 32 && v <= 126)) {
    out.ascii7 = b7.map((v) => String.fromCharCode(v)).join("");
  }

  const b5 = chunkBits(5);
  if (b5) {
    const alpha = getAlpha(alphabet);
    if (b5.every((v) => v >= 1 && v <= alpha.length)) {
      out.a5bit = b5.map((v) => alpha[v - 1]).join("");
    }
  }

  const valid = Object.keys(out).length > 0;
  return { valid, ...out };
}

export function tryMorse(text) {
  const norm = String(text || "").trim().replace(/[·•]/g, ".").replace(/[–—_]/g, "-");
  if (!norm || !/[.-]/.test(norm) || /[^.\-\s/|]/.test(norm)) return { valid: false };

  const words = norm.split(/\s*[/|]\s*|\s{3,}/);
  const decodedWords = [];
  let hits = 0;
  let total = 0;
  for (const w of words) {
    const letters = w.trim().split(/\s+/).filter(Boolean);
    let dw = "";
    for (const code of letters) {
      total++;
      if (MORSE_TABLE[code]) {
        dw += MORSE_TABLE[code];
        hits++;
      } else {
        dw += "?";
      }
    }
    if (dw) decodedWords.push(dw);
  }
  if (!total || hits / total < 0.7) return { valid: false };
  return { valid: true, text: decodedWords.join(" ") };
}

export function tryA1Z26(text, alphabet = "26") {
  const alpha = getAlpha(alphabet);
  const raw = String(text || "").trim();
  if (!raw) return { valid: false };

  const nums = raw.match(/\d+/g);
  let numToAlpha = null;
  if (nums && nums.length >= 2 && /^[\d\s,.;:/-]+$/.test(raw)) {
    const parsed = nums.map((n) => parseInt(n, 10));
    if (parsed.every((v) => v >= 1 && v <= alpha.length)) {
      numToAlpha = parsed.map((v) => alpha[v - 1]).join("");
    }
  }

  const letters = [...stripAccents(raw).toLowerCase()].filter((c) => alpha.includes(c));
  let alphaToNum = null;
  if (letters.length >= 2 && letters.length <= 60) {
    alphaToNum = letters.map((c) => alpha.indexOf(c) + 1).join("-");
  }

  return {
    valid: Boolean(numToAlpha || alphaToNum),
    numToAlpha,
    alphaToNum,
  };
}

export function runAllDecoders(text, { key = "", alphabet = "26" } = {}) {
  const stats = analyzeString(text);
  const base64 = tryBase64(text);
  const hex = tryHex(text);
  const binary = tryBinary(text, alphabet);
  const morse = tryMorse(text);
  const a1z26 = tryA1Z26(text, alphabet);
  const vig = key.trim() ? vigenere(text, key, { mode: "decrypt", alphabet }) : "";
  const caesar = stats.alphaChars > 0 ? caesarAll(text, alphabet) : [];

  const highlights = [];
  if (base64.valid) highlights.push({ label: "Base64", text: base64.text });
  if (hex.valid && hex.looksReadable) highlights.push({ label: "Hex → ASCII", text: hex.text });
  if (binary.valid) {
    if (binary.ascii) highlights.push({ label: "Binario → ASCII", text: binary.ascii });
    if (binary.ascii8) highlights.push({ label: "Binario 8-bit", text: binary.ascii8 });
    if (binary.ascii7) highlights.push({ label: "Binario 7-bit", text: binary.ascii7 });
    if (binary.a1z26) highlights.push({ label: "Binario → Lettere", text: binary.a1z26 });
    if (binary.a5bit) highlights.push({ label: "Binario 5-bit", text: binary.a5bit });
  }
  if (morse.valid) highlights.push({ label: "Morse", text: morse.text });
  if (a1z26.numToAlpha) highlights.push({ label: `Numeri → Lettere (${alphabet})`, text: a1z26.numToAlpha });
  if (vig) highlights.push({ label: `Vigenère (${key.trim()})`, text: vig });

  return {
    stats,
    highlights,
    base64,
    hex,
    binary,
    morse,
    a1z26,
    vigenere: vig,
    caesar,
  };
}
