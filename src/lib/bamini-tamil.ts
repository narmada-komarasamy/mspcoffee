/*
 * Key mappings adapted from Suratha Bamini: https://keyman.com/keyboards/thamizha_bamini
 * Copyright (c) thamizha.com and SIL Global
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
// Map keystrokes to Unicode directly so registry text can be displayed and searched normally.
const consonants: Record<string, string> = {
  f: "க", q: "ங", r: "ச", "[": "ஜ", Q: "ஞ", l: "ட", z: "ண", j: "த",
  e: "ந", d: "ன", g: "ப", k: "ம", a: "ய", u: "ர", w: "ற", y: "ல",
  s: "ள", o: "ழ", t: "வ", "\\": "ஷ", "]": "ஸ", "`": "ஹ",
};
const vowels: Record<string, string> = {
  m: "அ", M: "ஆ", ",": "இ", "<": "ஈ", c: "உ", C: "ஊ",
  v: "எ", V: "ஏ", I: "ஐ", x: "ஒ", X: "ஓ",
};
const shortU: Record<string, string> = {
  F: "கு", R: "சு", L: "டு", Z: "ணு", J: "து", E: "நு", D: "னு",
  G: "பு", K: "மு", A: "யு", U: "ரு", W: "று", Y: "லு",
  S: "ளு", O: "ழு", T: "வு",
};
const symbols: Record<string, string> = {
  h: "ா", p: "ி", P: "ீ", ";": "்", "/": "ஃ", H: "ர்", b: "டி", B: "டீ",
  "^": "டூ", "#": "சூ", "$": "கூ", "%": "மூ", "&": "ரூ", "=": "ஸ்ரீ",
  ">": ",", "@": ";", "|": "'", "{": "ு", "_": "ூ",
};
const precedingVowels: Record<string, string> = { n: "ெ", N: "ே", i: "ை" };
const doubleVowels: Record<string, string> = { "அm": "ஆ", "இ,": "ஈ", "உc": "ஊ", "எv": "ஏ", "ஒx": "ஓ" };
const consonantEnd = /[கஙசஜஞடணதநனபமயரறலளழவஷஸஹ]$/u;
const shortUEnd = /[கசடணதநனபமயரறலளழவ]ு$/u;
const longUEnd = /[கசடணதநனபமயரறலளழவ]ூ$/u;

type BaminiEdit = { remove: number; insert: string; prefix: string };

export function baminiKey(before: string, key: string, prefix = "", legacy = false): BaminiEdit | null {
  if (key.length !== 1) return null;
  const edit = (insert: string, remove = 0): BaminiEdit => ({ remove, insert, prefix: "" });
  const consonant = consonants[key];
  if (prefix && consonant) return edit(consonant + precedingVowels[prefix]);
  if (precedingVowels[key]) return { remove: 0, insert: "", prefix: prefix === "n" && key === "n" ? "N" : key };

  const last = before.slice(-1);
  if (key === "h" && last === "ெ") return edit("ொ", 1);
  if (key === "h" && last === "ே") return edit("ோ", 1);
  if (key === "s" && last === "ெ") return edit("ௌ", 1);
  if (key === "s" && last === "ஒ") return edit("ஔ", 1);
  if ([";", "h", "p", "P"].includes(key) && /[ௌஔ]$/u.test(last)) {
    return edit((last === "ௌ" ? "ெ" : "ஒ") + "ள" + symbols[key], 1);
  }

  if (last === "ா" && [";", "p", "P", "-"].includes(key)) {
    return edit("ர" + (key === "-" ? "ு" : symbols[key]), 1);
  }
  if (last === "ி" && key === "p" && consonantEnd.test(before.slice(0, -1))) return edit("ீ", 1);
  if (key === "-" && last === "ு" && consonantEnd.test(before.slice(0, -1))) return edit("ூ", 1);
  if (key === "-" && consonantEnd.test(before)) return edit("ு");
  if ((key === "}" || key === "+") && shortUEnd.test(before)) return edit("ூ", 1);
  if (key === "h" && shortUEnd.test(before)) return edit("ூ", 1);
  if ([";", "p", "P"].includes(key) && longUEnd.test(before)) return edit("ுர" + symbols[key], 1);
  if (legacy && key === "}" && consonantEnd.test(before)) return edit("ூ");

  const doubled = doubleVowels[last + key];
  if (doubled) return edit(doubled, 1);

  const mapped = consonant ?? vowels[key] ?? shortU[key] ?? symbols[key];
  return mapped ? edit(mapped) : null;
}

export function legacyBaminiToTamil(value: string) {
  let result = "";
  let prefix = "";
  for (const key of value) {
    const edit = baminiKey(result, key, prefix, true);
    if (!edit) {
      result += prefix + key;
      prefix = "";
      continue;
    }
    if (edit.remove) result = result.slice(0, -edit.remove);
    result += edit.insert;
    prefix = edit.prefix;
  }
  return result + prefix;
}

// Mobile and virtual keyboards can commit text without a printable keydown.
// Work only on the inserted text so moving the caret or pasting remains safe.
export function baminiTextInsertion(
  value: string,
  caret: number | null,
  inputType: string | undefined,
  data: string | null | undefined,
  prefix: string,
) {
  if (inputType !== "insertText" || !data || caret === null || caret < data.length) return null;

  const start = caret - data.length;
  if (value.slice(start, caret) !== data) return null;

  let before = value.slice(0, start);
  for (const key of data) {
    const edit = baminiKey(before, key, prefix);
    if (edit?.remove) before = before.slice(0, -edit.remove);
    before += edit?.insert ?? key;
    prefix = edit?.prefix ?? "";
  }
  return { value: before + value.slice(caret), caret: before.length, prefix };
}
