#!/usr/bin/env python3
"""LUMEN-Test: lässt das lokale 27B-Modell (Ollama) lumen.html allein aus dem Prompt bauen.
Nur Standardbibliothek. Aufruf:  python3 run_27b.py [MODELLNAME]
Ablauf: 1) Erzeugen  2) bei Abbruch vom Modell selbst fortsetzen lassen  3) Selbst-Überarbeitung durch dasselbe Modell.
Kein Mensch und kein anderes Modell ändert am Code etwas."""
import json, os, re, sys, time, urllib.request

HOST = os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434").rstrip("/")
if not HOST.startswith("http"): HOST = "http://" + HOST
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out"); os.makedirs(OUT, exist_ok=True)
SPEC = open(os.path.join(HERE, "LUMEN-PROMPT.md"), encoding="utf-8").read()
OPTS = {"num_ctx": int(os.environ.get("NUM_CTX", 65536)), "num_predict": -1,
        "temperature": 0.4, "top_p": 0.95, "repeat_penalty": 1.05}
SYSTEM = ("You are an elite creative-coding engineer (Three.js, GLSL, Web Audio). "
          "You write complete, working, production-quality single-file web experiences. "
          "You never abbreviate code and never use placeholders.")

def log(*a):
    line = time.strftime("%H:%M:%S ") + " ".join(str(x) for x in a)
    print(line, flush=True); open(os.path.join(OUT, "log.txt"), "a").write(line + "\n")

def pick_model():
    if len(sys.argv) > 1: return sys.argv[1]
    tags = json.load(urllib.request.urlopen(HOST + "/api/tags"))["models"]
    names = [m["name"] for m in tags]
    c = [n for n in names if "27b" in n.lower()]
    if not c: sys.exit("Kein 27B-Modell gefunden. Vorhanden: " + ", ".join(names))
    return c[0]

def chat(model, messages, tag):
    body = json.dumps({"model": model, "messages": messages, "stream": True, "options": OPTS}).encode()
    req = urllib.request.Request(HOST + "/api/chat", body, {"Content-Type": "application/json"})
    out, n, t0, last = [], 0, time.time(), time.time()
    raw = open(os.path.join(OUT, f"{tag}.raw.txt"), "w", encoding="utf-8")
    with urllib.request.urlopen(req, timeout=7200) as r:
        for line in r:
            if not line.strip(): continue
            d = json.loads(line)
            piece = d.get("message", {}).get("content", "")
            out.append(piece); raw.write(piece); n += 1
            if time.time() - last > 60:
                raw.flush(); last = time.time()
                log(f"[{tag}] {n} Tokens, {n/(time.time()-t0):.1f} tok/s")
            if d.get("done"):
                log(f"[{tag}] fertig: {n} Tokens in {(time.time()-t0)/60:.1f} min, Grund: {d.get('done_reason')}")
                break
    raw.close()
    return "".join(out)

def strip_think(t): return re.sub(r"<think>.*?</think>", "", t, flags=re.S)

def extract_html(t):
    t = strip_think(t)
    m = re.search(r"```html\s*\n(.*?)(```|$)", t, re.S)
    h = m.group(1) if m else t
    i = h.lower().find("<!doctype"); h = h[i:] if i >= 0 else h
    j = h.lower().rfind("</html>")
    return h[: j + 7] if j >= 0 else h

def generate(model, messages, tag):
    text = chat(model, messages, tag)
    for k in range(1, 5):  # vom Modell selbst fortsetzen lassen, falls abgeschnitten
        if "</html>" in strip_think(text).lower(): break
        log(f"[{tag}] unvollständig – Fortsetzung {k}")
        more = chat(model, messages + [{"role": "assistant", "content": text},
                    {"role": "user", "content": "Your output was cut off. Continue EXACTLY where you stopped – no repetition, no explanation, no new code fence, just the remaining code until </html>."}],
                    f"{tag}-cont{k}")
        more = strip_think(more).replace("```html", "").replace("```", "")
        text = text + more
    return extract_html(text)

def main():
    model = pick_model(); log("Modell:", model, "Optionen:", OPTS)
    msgs = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": SPEC}]
    h1 = generate(model, msgs, "pass1")
    open(os.path.join(OUT, "lumen-27b-pass1.html"), "w", encoding="utf-8").write(h1)
    log("Pass 1:", len(h1.splitlines()), "Zeilen,", len(h1), "Zeichen")
    review = ("Here is the specification again, followed by your first implementation.\n\n" + SPEC +
              "\n\n=== YOUR FIRST IMPLEMENTATION ===\n```html\n" + h1 + "\n```\n\n"
              "Act as a strict senior reviewer of your own code. Find every bug (syntax errors, use before declaration, "
              "undefined variables or functions, GLSL compile errors, wrong Three.js r160 APIs, missing features from the spec, "
              "missing German texts, broken touch controls, broken finale). Then output the COMPLETE corrected and improved "
              "lumen.html as ONE ```html code block – the whole file, nothing omitted, no placeholders, nothing else.")
    h2 = generate(model, [{"role": "system", "content": SYSTEM}, {"role": "user", "content": review}], "pass2")
    open(os.path.join(OUT, "lumen-27b-pass2.html"), "w", encoding="utf-8").write(h2)
    log("Pass 2:", len(h2.splitlines()), "Zeilen,", len(h2), "Zeichen")
    ok2 = "</html>" in h2.lower() and len(h2) >= 0.8 * len(h1)
    final = h2 if ok2 else h1
    open(os.path.join(OUT, "lumen-27b.html"), "w", encoding="utf-8").write(final)
    log("FINAL =", "pass2" if ok2 else "pass1 (pass2 unvollständig/kürzer)", "->", os.path.join(OUT, "lumen-27b.html"))

if __name__ == "__main__":
    main()
