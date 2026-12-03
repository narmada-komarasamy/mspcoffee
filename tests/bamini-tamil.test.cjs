const { test } = require("node:test");
const assert = require("node:assert/strict");
const { baminiKey, baminiTextInsertion, legacyBaminiToTamil } = require("../src/lib/bamini-tamil.ts");

function typeBamini(keys) {
  let text = "";
  let prefix = "";
  for (const key of keys) {
    const edit = baminiKey(text, key, prefix);
    text = edit ? text.slice(0, text.length - edit.remove) + edit.insert : text + key;
    prefix = edit?.prefix ?? "";
  }
  return text;
}

test("Bamini typing emits Unicode for preposed vowels, pulli, and compound vowel signs", () => {
  assert.equal(typeBamini("jkpo; mupr;Rtlp"), "தமிழ் அரிச்சுவடி");
  assert.equal(typeBamini("nf Nf if nfh Nfh nfs"), "கெ கே கை கொ கோ கௌ");
  assert.equal(typeBamini("nts;is f;\\ ="), "வெள்ளை க்ஷ ஸ்ரீ");
  assert.equal(typeBamini("hp hP h; Fh F} q--"), "ரி ரீ ர் கூ கூ ஙூ");
});

test("a contextual edit replaces only the vowel before the caret", () => {
  assert.deepEqual(baminiKey("பெ", "h"), { remove: 1, insert: "ொ", prefix: "" });
  assert.equal(baminiKey("PIN 600001", "8"), null);
  assert.equal(baminiKey("தமிழ்", "Backspace"), null);
});

test("explicit Word conversion handles Bamini names, addresses, punctuation, and line breaks", () => {
  assert.equal(
    legacyBaminiToTamil("jpU. ,uhk;\n12> Nfhak;Gj;J}h; - 641001"),
    "திரு. இராம்\n12, கோயம்புத்தூர் - 641001",
  );
  assert.equal(legacyBaminiToTamil("G+kp"), "பூமி");
  assert.equal(legacyBaminiToTamil("ஏற்காடு 636601"), "ஏற்காடு 636601");
});

test("text input without keydown converts only newly typed content and keeps the caret", () => {
  assert.deepEqual(
    baminiTextInsertion("A. jkpo; 600001", 8, "insertText", "jkpo;", ""),
    { value: "A. தமிழ் 600001", caret: 8, prefix: "" },
  );
  const pending = baminiTextInsertion("n", 1, "insertText", "n", "");
  assert.deepEqual(pending, { value: "", caret: 0, prefix: "n" });
  assert.deepEqual(
    baminiTextInsertion("f", 1, "insertText", "f", pending.prefix),
    { value: "கெ", caret: 2, prefix: "" },
  );
  assert.equal(baminiTextInsertion("English", 7, "insertFromPaste", "English", ""), null);
  assert.deepEqual(
    baminiTextInsertion("தமிழ்", 5, "insertText", "தமிழ்", ""),
    { value: "தமிழ்", caret: 5, prefix: "" },
  );
});
