"""Local M2M100 translation. One JSON request/response per line on private pipes."""
import json
import os
import re
import sys

import ctranslate2
import sentencepiece
from lingua import IsoCode639_1, Language, LanguageDetectorBuilder
from opencc import OpenCC

root = sys.argv[1]
engine = ctranslate2.Translator(root, device="cpu", compute_type="int8",
                               intra_threads=min(4, os.cpu_count() or 1), inter_threads=1)
sp = sentencepiece.SentencePieceProcessor(model_file=os.path.join(root, "sentencepiece.bpe.model"))
simplify = OpenCC("t2s")
languages = "EN FR ES DE PT IT TR NL SW ID VI PL RO TL MS ZH AR FA UR RU UK HI BN KO JA TH HE".split()
detector = LanguageDetectorBuilder.from_languages(*[
    Language.from_iso_code_639_1(getattr(IsoCode639_1, code))
    for code in languages
]).with_low_accuracy_mode().build()


def source_language(text):
    if re.search(r"[\u3040-\u30ff]", text):
        return "ja"
    if re.search(r"[\u4e00-\u9fff]", text):
        return "zh"
    if re.search(r"\b(?:please|you|your|how much|send me|i need|i want|we need|we want|thanks|hello)\b", text, re.I):
        return "en"
    lang = detector.detect_language_of(text)
    if lang:
        return lang.iso_code_639_1.name.lower()
    if re.search(r"[\u0600-\u06ff]", text):
        return "ar"
    if re.search(r"[\u0400-\u04ff]", text):
        return "ru"
    return "en"


SHORT_ZH = {
    "السلام عليكم": "你好，愿你平安", "وعليكم السلام": "你好，也愿你平安",
    "كم السعر": "价格是多少", "how much": "多少钱", "how much is it": "多少钱",
    "what is your moq": "你们的起订量是多少", "moq": "起订量",
    "catalogue and prices": "能发一下目录和价格吗", "price": "价格",
    "yes": "是的", "no": "不", "ok": "好的", "thank you": "谢谢",
}
PROTECTED = re.compile(
    r"https?://\S+|[\w.+-]+@[\w.-]+\.[a-zA-Z]+|"
    r"[A-Za-z]+[-_/]?\d(?:[\w./-]*[A-Za-z0-9])?|"
    r"[$€£¥]?\d+(?:[.,:/-]\d+)*(?:[A-Za-z]+|%)?", re.ASCII)
with open(os.path.join(os.path.dirname(__file__), "..", "src", "waTradeUnits.json"), encoding="utf-8") as f:
    UNITS_ZH = json.load(f)
UNIT_NAMES = "|".join(UNITS_ZH)
QUANTITY = re.compile(r"(\d+(?:[.,-]\d+)*)[ \t]*(" + UNIT_NAMES +
                      r")(?:[ \t]*/[ \t]*(" + UNIT_NAMES + r"))?(?![\w-])", re.I)


def protected_parts(text, target):
    # Start at the protected token, never inside an SKU, URL or email address.
    parts, end = [], 0
    for token in PROTECTED.finditer(text):
        match = QUANTITY.match(text, token.start()) if target == "zh" else None
        segment = text[end:token.start()]
        if match and match.end() >= token.end():
            per = "每" + UNITS_ZH[match[3].lower()] if match[3] else ""
            parts.append((segment, per + match[1] + UNITS_ZH[match[2].lower()]))
            end = match.end()
        else:
            parts.append((segment, token.group()))
            end = token.end()
    parts.append((text[end:], ""))
    return parts


def infer(text, source, target):
    lines = text.split("\n")
    batches, indexes = [], []
    for index, line in enumerate(lines):
        pieces = sp.encode(line, out_type=str)
        if not any(c.isalpha() for c in line):
            continue
        lines[index] = ""
        while pieces:
            cut = min(192, len(pieces))
            if cut < len(pieces):
                cut = next((i for i in range(cut, 100, -1)
                            if pieces[i].startswith("▁") or pieces[i-1] in ".。!?؟"), cut)
            batches.append(["__" + source + "__", *pieces[:cut], "</s>"])
            indexes.append(index)
            pieces = pieces[cut:]
    if batches:
        results = engine.translate_batch(
            batches, target_prefix=[["__" + target + "__"]] * len(batches),
            beam_size=2, max_batch_size=4, max_decoding_length=384,
            no_repeat_ngram_size=4, disable_unk=True)
        for i, result in zip(indexes, results):
            tokens = result.hypotheses[0][1:]
            value = sp.decode(tokens).strip()
            if not value or len(tokens) >= 382:
                raise ValueError("incomplete")
            lines[i] = (lines[i] + " " + value).strip()
    result = "\n".join(lines).strip()
    return simplify.convert(result) if target == "zh" else result


def translate(text, target, source=None):
    target = "zh" if target == "zh-CN" else target
    if target == "zh":
        key = text.strip(" \t.!?؟。！").lower()
        if key in SHORT_ZH:
            return SHORT_ZH[key] + ("？" if text.endswith(("?", "؟")) else "")
    parts = protected_parts(text, target)
    expanded = "".join(segment + literal for segment, literal in parts)
    if all(not any(c.isalpha() for c in segment) for segment, _ in parts):
        return expanded
    if source not in ("en", "zh"):
        source = source_language(text)
    if source == target:
        return expanded
    if expanded == text:
        result = infer(text, source, target)
        if PROTECTED.findall(result) == PROTECTED.findall(text):
            return result
    # Keep the original amount, code or link when the model rewrites it.
    translated = []
    for segment, literal in parts:
        translated.extend([infer(segment, source, target), literal])
    result = " ".join(p for p in translated if p).strip()
    if PROTECTED.findall(result) != PROTECTED.findall(expanded):
        raise ValueError("numeric mismatch")
    return re.sub(r" +([,.!?，。！？])", r"\1", result)


for raw in sys.stdin:
    try:
        request = json.loads(raw)
        output = translate(request["text"], request["target"], request.get("source"))
    except Exception:
        output = ""
    print(json.dumps({"text": output}), flush=True)
