import json
import sys
from pathlib import Path

MAX_INPUT = 65536
MAX_ITEMS = 24
MAX_TEXT = 330


def main():
    if len(sys.argv) != 2:
        raise ValueError("model directory is required")
    root = Path(sys.argv[1])
    if not root.is_absolute():
        raise ValueError("model directory must be absolute")
    assets = root / "translate-en_zh-1_9"
    if not (assets / "model").is_dir() or not (assets / "sentencepiece.model").is_file():
        raise ValueError("model is incomplete")
    lib = root / "lib"
    if lib.exists():
        if not lib.is_dir():
            raise ValueError("lib must be a directory")
        sys.path.insert(0, str(lib))

    raw = sys.stdin.buffer.read(MAX_INPUT + 1)
    if len(raw) > MAX_INPUT:
        raise ValueError("input is too large")
    lines = json.loads(raw.decode("utf8"))
    if (
        not isinstance(lines, list)
        or len(lines) > MAX_ITEMS
        or any(not isinstance(line, str) or not line or len(line) > MAX_TEXT for line in lines)
    ):
        raise ValueError("expected at most 24 non-empty texts")
    if not lines:
        print("[]")
        return

    import ctranslate2
    import sentencepiece as sp

    tokenizer = sp.SentencePieceProcessor(model_file=str(assets / "sentencepiece.model"))
    translator = ctranslate2.Translator(str(assets / "model"), device="cpu", intra_threads=2, compute_type="int8")
    tokens = [tokenizer.encode(line, out_type=str) for line in lines]
    result = translator.translate_batch(tokens, beam_size=2, max_decoding_length=160, no_repeat_ngram_size=5)
    if not isinstance(result, list) or len(result) != len(lines):
        raise ValueError("unexpected batch size")

    rows = []
    for item, source in zip(result, lines):
        hypothesis = item.hypotheses[0]
        if not isinstance(hypothesis, list) or any(not isinstance(token, str) for token in hypothesis):
            raise ValueError("unexpected hypothesis")
        text = "".join(hypothesis).replace("▁", " ").strip()
        if "zip" in source.lower():
            text = text.replace("拉链档案", "压缩包").replace("拉链文件", "压缩包").replace("拉链", "压缩包")
        rows.append(text)
    print(json.dumps(rows, ensure_ascii=True))


if __name__ == "__main__":
    main()
