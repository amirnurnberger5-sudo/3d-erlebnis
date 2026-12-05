#!/usr/bin/env python3
"""LUMEN-Etappen-Test: das lokale 27B-Modell baut LUMEN von null in Etappen.
Jede Etappe wird automatisch im Headless-Browser getestet; Fehler gehen ans Modell zurück.
Kein Mensch und kein anderes Modell schreibt Spielcode. Nur Standardbibliothek + ein Chrome/Chromium/Edge.
Aufruf:  python3 run_stages.py [MODELLNAME]      (Fortsetzen nach Abbruch: einfach erneut starten)
Umgebung: OLLAMA_HOST, NUM_CTX (65536), CHROME (Pfad), MAX_FIX (4), THREE_LOCAL (nur für Tests ohne CDN)."""
import json, os, re, sys, time, shutil, subprocess, tempfile, threading, urllib.request, http.server, socketserver, functools

HOST = os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434").rstrip("/")
if not HOST.startswith("http"): HOST = "http://" + HOST
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "stages"); os.makedirs(OUT, exist_ok=True)
SPEC = open(os.path.join(HERE, "LUMEN-PROMPT.md"), encoding="utf-8").read()
OPTS = {"num_ctx": int(os.environ.get("NUM_CTX", 65536)), "num_predict": -1, "temperature": 0.3, "top_p": 0.95, "repeat_penalty": 1.05}
MAX_FIX = int(os.environ.get("MAX_FIX", 4))
MARK = "/*@@CODE@@*/"
SYSTEM = ("You are an elite creative-coding engineer (Three.js r160, GLSL ES, Web Audio). You write complete, working, "
          "compact code. You never abbreviate, never use placeholders, never invent APIs. You follow interface contracts exactly.")

# ---------------------------------------------------------------- Prompt-Bausteine
CONTRACT = r"""
=== STAGED BUILD – ARCHITECTURE CONTRACT (overrides the spec where they differ) ===
The game is built in stages. Each stage adds ONE chunk of top-level JavaScript. All chunks are concatenated in order
inside the single <script type="module"> (after the imports, at the marker /*@@CODE@@*/). Later chunks may use every
top-level name of earlier chunks. Never redeclare a name that an earlier chunk already declared.
- Chunk 0 (HTML shell) already contains the imports. Its classic script defines window.__lumenFail and `window.__S={};`.
- Every chunk ENDS with `Object.assign(window.__S,{...})` exporting the names listed for that stage (used by automatic tests).
- Frame loop (created in stage 2):  `const UPD=[]; function onFrame(prio,fn){UPD.push({prio,fn});UPD.sort((a,b)=>a.prio-b.prio);}`
  `let RENDER=()=>renderer.render(scene,camera);`  loop(): requestAnimationFrame(loop); dt=min(real dt,0.05);
  U.uTime.value+=dt; for(const u of UPD)u.fn(dt); RENDER();   Stage 2 starts the loop with requestAnimationFrame(loop)
  at the end of its chunk. Later stages only call onFrame(prio,fn) – they never write another loop.
  Priorities (= spec section 12 order): 10 state logic · 20 weather · 30 player · 40 camera · 50 finale · 60 sky ·
  70 stones · 80 pulses · 90 player wisp · 100 grass/fireflies/rain centre · 110 sparks flush · 120 HUD + markers ·
  130 post uniforms · 140 sky inverse matrix · 150 sound · 200 adaptive quality.
- Stage 4 replaces RENDER with `RENDER=()=>composer.render();`.
- Ready/startup (renderer.compile, __lumenReady, button text "ERWACHEN") happens ONLY in stage 7.

=== PITFALLS – a previous attempt failed exactly on these. Avoid every one ===
1. Noise: if you write a class, call its method (`n.noise(x,y)`) – never call an instance like a function.
2. GLSL library MUST declare every uniform it uses: uZenith, uHorizon, uPx etc. – check each name used in GLSL against the uniform declarations.
3. NEVER redeclare in a material shader a uniform that the GLSL library already declares (e.g. uNight, uAwake) – compile error.
   Per-material extra uniforms must have names that do not exist in U (e.g. uAw, uCharge, uC).
4. pow(x,2.0) with negative x is undefined in GLSL – use a helper `float sq(float x){return x*x;}`.
5. Check vector component access: a vec2 has no .z; a THREE.Vector2 has .x/.y only (no .z).
6. Uniform arrays: `U.uPulse.value[0]` (with .value!), never `U.uPulse[0]`.
7. Color math: THREE.Color.multiply(Color) / multiplyScalar(number) – never pass a Vector3.
8. Y is up. Normals from height differences: normalize(vec3(-dx, 1.0, -dz)).
9. Every point-sprite vertex shader must set gl_PointSize.
10. DataTexture for the height field: THREE.HalfFloatType + Uint16Array via THREE.DataUtils.toHalfFloat (works on iPhone with LinearFilter).
11. If you create objects in a factory (e.g. sound hums), store them where the update code iterates over them.
12. Arrow keys: ArrowLeft turns LEFT. Strafe right (D) moves to the camera's right. Test the signs mentally.
13. Mouse and touch: with pointer events, ignore e.pointerType==='mouse' in touch handlers and vice versa – no double triggers.
14. Invisible overlays (#end, #fail) must have pointer-events:none AND visibility:hidden until shown; a transparent element on top
    of the start button steals the click.
15. GLSL ES 1.0 style via three.js: texture2D, gl_FragColor, float literals 1.0, constant loop bounds, no implicit int→float.
16. Declare before use: a top-level const used before its declaration line throws.
17. Terrain colours: grass/meadow (green, teal, violet patches) must dominate the land; sand only on the thin beach band.
"""

STAGES = [
 dict(id=0, title="HTML shell", sections="0, 1 (HTML/CSS/classic script parts only), 7 (touch UI elements), 11 (overlay texts)", lang="html",
  task="""Write the COMPLETE HTML file but with an EMPTY game: <head> with meta tags, import map and ALL CSS; <body> with every DOM
element the spec needs (title screen with seed label, button #startBtn showing "WELT ENTSTEHT …" disabled, HUD with 7 stone
diamonds container, #msg, #hint, markers container, touch UI with joystick + PULS button, story lines, end screen with
"NEUEN TRAUM TRÄUMEN" button, #fail overlay); the classic fail script (also `window.__S={};`); then
<script type="module"> containing ONLY the five import lines and on its own line exactly: /*@@CODE@@*/
Use real German umlauts. Output ONE ```html block.""",
  test="return {hasS:typeof window.__S==='object'||'window.__S missing', failOverlay:!!document.getElementById('fail')||'#fail missing',"
       " failHidden:!document.getElementById('fail')||getComputedStyle(document.getElementById('fail')).display==='none'||'#fail visible',"
       " startBtn:[...document.querySelectorAll('button')].some(b=>b.textContent.includes('WELT ENTSTEHT'))||'start button missing'};"),
 dict(id=1, title="World generation", sections="3 (complete), 1 (touch detection, quality table)",
  task="Seed + PRNG, isTouch, quality numbers, noise, height field + AO + grass mask, heightAt, slopeAt, START, stone definitions "
       "and placement (exactly 7). No Three.js rendering yet. Export: SEED, heightAt, slopeAt, START, stonePos, STONE_DEFS, isTouch.",
  test="const S=__S;const h=S.heightAt(0,0);return {heightAt:Number.isFinite(h)||'heightAt(0,0)='+h,"
       " stones:(S.stonePos&&S.stonePos.length===7)||'stonePos length '+(S.stonePos&&S.stonePos.length),"
       " start:(S.START&&Number.isFinite(S.START.x+S.START.y+S.START.z))||'START invalid',"
       " land:(()=>{let l=0;for(let i=0;i<400;i++){const a=i*2.4,r=(i%20)*18;if(S.heightAt(Math.cos(a)*r,Math.sin(a)*r)>2.5)l++;}return l>120||'too little land: '+l+'/400 samples above 2.5';})()};"),
 dict(id=2, title="Renderer, uniforms, GLSL library, sky, terrain, water, frame loop", sections="1 (renderer, mat helper, resize), 4 (complete), 5 (sky, terrain, water only), 12 (loop per CONTRACT)",
  task="Renderer (with WebGL fail message), scene, camera, shared uniforms U, GLSL library string, mat(), height DataTexture, "
       "fullscreen sky, terrain mesh, water, resize(), the frame loop per CONTRACT (UPD, onFrame, RENDER) incl. the prio-140 "
       "sky inverse-matrix updater, and start the loop. Put the camera at START+(0,14,70) looking at START. "
       "Export: renderer, scene, camera, U, mat, onFrame, resize, terrain, water, skyMat.",
  test="PIX"),
 dict(id=3, title="Vegetation and particles", sections="5 (trees, flowers, grass, fireflies, rain, sparks)",
  task="Instanced pines + round trees, glowing flowers, wrapped grass, fireflies, rain, spark ring buffer with emit/burst/flush. "
       "Register the prio-100 updater (grass/firefly/rain centre = camera xz) and prio-110 sparks flush. "
       "Export: burst, emit, flushSparks, grassMat, fireflyMat, rainMat.",
  test="PIX"),
 dict(id=4, title="Sound stones, player wisp, post-processing", sections="5 (stones, player wisp), 6 (complete)",
  task="The 7 sound stones (obelisk, rings, shards, rocks, beam) in array `stones`, the player wisp group, EffectComposer with "
       "RenderPass, UnrealBloomPass, OutputPass and the final ShaderPass; set RENDER=()=>composer.render(); extend resize for composer. "
       "Export: stones, composer, bloomPass, finalPass, playerGroup.",
  test="PIX|const S=__S;R.stones=(S.stones&&S.stones.length===7)||'stones length';R.composer=!!S.composer||'no composer';"),
 dict(id=5, title="Sound engine", sections="10 (complete)",
  task="The whole synthesized sound engine as object `sound` (init only on user gesture, nothing throws without AudioContext). "
       "Register the prio-150 updater only in stage 6 (it needs the player). Export: sound.",
  test="const S=__S;const need=['init','start','pulse','ping','awaken','update'];const miss=need.filter(k=>typeof S.sound[k]!=='function');"
       "let ok=true;try{S.sound.init();S.sound.start();S.sound.pulse();}catch(e){ok=String(e)}return {methods:miss.length===0||'missing: '+miss.join(','),runs:ok};"),
 dict(id=6, title="Controls, camera, gameplay, day/night, weather, HUD", sections="7, 8, 9 (complete), 12 (updaters prio 10-150 except finale)",
  task="Player state P, keyboard/mouse/touch controls, chase camera, light pulse, stone charging/awakening, HUD + markers + hints, "
       "day/night sky update, weather, state machine title→intro→play (finale handled in stage 7 – just set state='finale' "
       "when all 7 are awake), startGame() (bound to the start button), sound updater. "
       "Export: P, startGame, awaken, triggerPulse, getState:()=>state, setState:v=>{state=v;stateT=0;}, setDay:v=>dayPhase=v.",
  test="GAME"),
 dict(id=7, title="Finale, end screen, startup", sections="11 (complete), 12 (startup, window.LUMEN)",
  task="Star whale, finale camera + world fold timeline + finale sound cues + story texts, end screen + new-dream button, "
       "#finale debug hash, adaptive quality (prio 200), the startup sequence (resize, compile, ready after 300 ms → "
       "button 'ERWACHEN', __lumenReady=true) and window.LUMEN exactly as in spec 12. Export: whale.",
  test="FULL"),
]

PIX = ("const S=__S;S.U.uRevealR.value=1e5;S.camera.position.set(S.START.x+40,S.START.y+30,S.START.z+60);S.camera.lookAt(S.START.x,S.START.y,S.START.z);"
       "S.camera.updateMatrixWorld();await new Promise(r=>setTimeout(r,800));"
       "(window.__RENDER_NOW||(()=>S.renderer.render(S.scene,S.camera)))();const gl=S.renderer.getContext();const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;"
       "const px=new Uint8Array(4);let sum=0,n=0;for(let i=0;i<6;i++)for(let j=0;j<4;j++){gl.readPixels(Math.floor(w*(i+.5)/6),Math.floor(h*(j+.5)/4),1,1,gl.RGBA,gl.UNSIGNED_BYTE,px);sum+=px[0]+px[1]+px[2];n++;}"
       "R.notBlack=(sum/n>6)||('image almost black (avg '+ (sum/n).toFixed(1)+') – terrain/sky not visible');")
GAME = ("const S=__S;const G=S.getState||(()=>window.LUMEN&&LUMEN.state);S.startGame();await new Promise(r=>setTimeout(r,1500));"
        "R.leftTitle=(G()!=='title')||'state still title after startGame()';S.setState('play');S.setDay&&S.setDay(0.3);"
        "await new Promise(r=>setTimeout(r,500));try{S.triggerPulse();R.pulse=true}catch(e){R.pulse=String(e)}"
        "const s0=S.stones[0];const p=S.stonePos[0];S.P.pos.set(p[0]+6,p[1]+6,p[2]+6);await new Promise(r=>setTimeout(r,2500));"
        "R.charge=(s0.charge>0||s0.awake)||'stone 0 does not charge when the player hovers 8 m beside it';"
        "try{S.stones.forEach(s=>S.awaken(s));R.awakenAll=true}catch(e){R.awakenAll=String(e)}"
        "await new Promise(r=>setTimeout(r,3800));R.finaleTriggered=(G()==='finale')||'state after waking all 7 = '+G();")
FULL = ("await new Promise(r=>setTimeout(r,1500));R.ready=(window.__lumenReady===true)||'__lumenReady not true';"
        "R.LUMEN=(!!window.LUMEN&&typeof LUMEN.startGame==='function'&&typeof LUMEN.heightAt==='function')||'window.LUMEN incomplete';"
        "const b=[...document.querySelectorAll('button')].find(b=>b.textContent.includes('ERWACHEN'));R.button=!!b||'no ERWACHEN button';"
        "if(b){const r=b.getBoundingClientRect();const el=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);R.buttonClickable=(el===b||b.contains(el))||('element on top of start button: '+(el&&(el.id||el.className||el.tagName)));}"
        "if(window.LUMEN){LUMEN.startGame();await new Promise(r=>setTimeout(r,1200));LUMEN.state='play';LUMEN.stones.forEach(s=>LUMEN.awaken(s));"
        "await new Promise(r=>setTimeout(r,4000));R.finale=(LUMEN.state==='finale')||'state='+LUMEN.state;"
        "await new Promise(r=>setTimeout(r,3000));}")

def test_code(st):
    t = st["test"]
    parts = []
    for p in t.split("|"):
        parts.append({"PIX": PIX, "GAME": GAME, "FULL": FULL}.get(p, p))
    body = "const R={};" + "".join("{" + x + "}" if not x.startswith("return") else "Object.assign(R,(()=>{" + x + "})());" for x in parts) + "return R;"
    return body

# ---------------------------------------------------------------- Ollama
def log(*a):
    line = time.strftime("%H:%M:%S ") + " ".join(str(x) for x in a)
    print(line, flush=True); open(os.path.join(OUT, "log.txt"), "a", encoding="utf-8").write(line + "\n")

def pick_model():
    if len(sys.argv) > 1: return sys.argv[1]
    names = [m["name"] for m in json.load(urllib.request.urlopen(HOST + "/api/tags"))["models"]]
    c = [n for n in names if "27b" in n.lower()]
    if not c: sys.exit("Kein 27B-Modell gefunden. Vorhanden: " + ", ".join(names))
    return c[0]

def chat(model, prompt, tag):
    body = json.dumps({"model": model, "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": prompt}],
                       "stream": True, "options": OPTS}).encode()
    req = urllib.request.Request(HOST + "/api/chat", body, {"Content-Type": "application/json"})
    out, n, t0 = [], 0, time.time()
    with urllib.request.urlopen(req, timeout=10800) as r:
        for line in r:
            if not line.strip(): continue
            d = json.loads(line); out.append(d.get("message", {}).get("content", "")); n += 1
            if d.get("done"): break
    txt = "".join(out)
    open(os.path.join(OUT, f"{tag}.raw.txt"), "w", encoding="utf-8").write(txt)
    log(f"  [{tag}] {n} Tokens, {(time.time()-t0)/60:.1f} min")
    return re.sub(r"<think>.*?</think>", "", txt, flags=re.S)

def extract(txt, lang):
    blocks = re.findall(r"```([a-zA-Z]*)\s*\n(.*?)```", txt, re.S)
    if not blocks:
        i = txt.find("```"); return txt[i+3:].split("\n", 1)[-1] if i >= 0 else txt
    want = [b for l, b in blocks if l.lower() in ((("html",) if lang == "html" else ("js", "javascript", "")))]
    return max(want or [b for _, b in blocks], key=len)

# ---------------------------------------------------------------- Zusammenbau
def assemble(shell, chunks):
    code = "\n".join(f"// ===== CHUNK {k}: {STAGES[k]['title']} =====\n{c}" for k, c in sorted(chunks.items()))
    return shell.replace(MARK, code + "\n" + MARK)

def final_html(shell, chunks):
    return assemble(shell, chunks).replace(MARK, "")

def show_code(shell, chunks):
    s = f"// ===== CHUNK 0: HTML shell =====\n{shell}\n"
    for k, c in sorted(chunks.items()): s += f"\n// ===== CHUNK {k}: {STAGES[k]['title']} =====\n{c}\n"
    return s

# ---------------------------------------------------------------- Browser-Test
def find_chrome():
    if os.environ.get("CHROME"): return os.environ["CHROME"]
    for p in ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium",
              "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
              "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary"]:
        if os.path.exists(p): return p
    for n in ["google-chrome", "chromium", "chromium-browser", "microsoft-edge"]:
        if shutil.which(n): return shutil.which(n)
    sys.exit("Kein Chrome/Chromium/Edge gefunden. Bitte installieren oder CHROME=/pfad/zum/browser setzen.")

SRV_DIR = tempfile.mkdtemp(prefix="lumen_srv_")
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
def start_server():
    h = functools.partial(Q, directory=SRV_DIR)
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", 0), h); httpd.daemon_threads = True
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd.server_address[1]

HARNESS = r"""<script>(function(){window.__E=[];var P=function(t,a){try{var s=Array.prototype.map.call(a,function(x){return x&&x.stack?x.stack:(typeof x==='object'?(function(){try{return JSON.stringify(x)}catch(e){return String(x)}})():String(x))}).join(' ');
if(/GPU stall|ReadPixels|AudioContext was not allowed|The AudioContext was not allowed/.test(s))return;window.__E.push(t+': '+s.slice(0,2500))}catch(e){}};
var oe=console.error,ow=console.warn;console.error=function(){P('console.error',arguments);oe.apply(console,arguments)};console.warn=function(){P('console.warn',arguments);ow.apply(console,arguments)};
addEventListener('error',function(e){P('uncaught',[e.message+' (line '+e.lineno+':'+e.colno+')'])});addEventListener('unhandledrejection',function(e){P('unhandled rejection',[e.reason])});
setTimeout(async function(){var R;try{R=await (async function(){@@TEST@@})()}catch(e){R={testCrashed:String(e&&e.stack||e)}}
var p=document.createElement('pre');p.id='__T';p.textContent=JSON.stringify({errors:window.__E,result:R});document.documentElement.appendChild(p)},@@WAIT@@)})();</script>"""

def browser_test(html, st, port, chrome):
    h = html
    if os.environ.get("THREE_LOCAL"):
        h = h.replace("https://cdn.jsdelivr.net/npm/three@0.160.0/", f"http://127.0.0.1:{port}/three/")
        if not os.path.exists(os.path.join(SRV_DIR, "three")): os.symlink(os.environ["THREE_LOCAL"], os.path.join(SRV_DIR, "three"))
    harness = HARNESS.replace("@@TEST@@", test_code(st)).replace("@@WAIT@@", "3500")
    h = re.sub(r"(<head[^>]*>)", lambda m: m.group(1) + harness, h, count=1, flags=re.I) if re.search(r"<head", h, re.I) else harness + h
    open(os.path.join(SRV_DIR, "t.html"), "w", encoding="utf-8").write(h)
    prof = tempfile.mkdtemp(prefix="lumen_prof_")
    cmd = [chrome, "--headless=new", "--no-first-run", "--no-default-browser-check", f"--user-data-dir={prof}", "--no-sandbox",
           "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--ignore-gpu-blocklist", "--window-size=960,540",
           "--autoplay-policy=no-user-gesture-required", "--virtual-time-budget="+os.environ.get("VT","30000"), "--dump-dom", f"http://127.0.0.1:{port}/t.html"]
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=int(os.environ.get("BT_TIMEOUT",600))).stdout
    except subprocess.TimeoutExpired:
        return ["Browser test timed out (page hangs – endless loop or extremely slow generation?)"], {}
    finally: shutil.rmtree(prof, ignore_errors=True)
    m = re.search(r'<pre id="__T">(.*?)</pre>', out, re.S)
    if not m: return ["Test result missing: the page never finished (module did not run or crashed before the test hook)."], {}
    import html as H
    d = json.loads(H.unescape(m.group(1)))
    lines = h.split("\n"); errs = []
    for e in d["errors"]:
        mm = re.search(r"\(line (\d+):", e)
        if mm and 0 < int(mm.group(1)) <= len(lines): e += "\n   offending line: " + lines[int(mm.group(1)) - 1].strip()[:300]
        errs.append(e)
    fails = {k: v for k, v in (d["result"] or {}).items() if v is not True}
    return errs, fails

def syntax_check(html):
    if not shutil.which("node"): return []
    m = re.search(r'<script type="module">(.*?)</script>', html, re.S)
    if not m: return ["No <script type=\"module\"> found."]
    f = os.path.join(SRV_DIR, "chk.mjs"); open(f, "w", encoding="utf-8").write(m.group(1))
    r = subprocess.run(["node", "--check", f], capture_output=True, text=True)
    return [] if r.returncode == 0 else ["JavaScript syntax error (node --check):\n" + r.stderr.strip()[:2500]]

def run_tests(html, st, port, chrome):
    e = syntax_check(html)
    if e: return e, {}
    return browser_test(html, st, port, chrome)

def report(errs, fails):
    s = ""
    if errs: s += "ERRORS:\n" + "\n".join("- " + e for e in errs[:12])[:9000] + "\n"
    if fails: s += "FAILED CHECKS:\n" + "\n".join(f"- {k}: {v}" for k, v in fails.items()) + "\n"
    return s

# ---------------------------------------------------------------- Prompts
def stage_prompt(st, shell, chunks):
    p = "=== FULL SPECIFICATION (context – you implement only one stage now) ===\n" + SPEC + "\n" + CONTRACT
    if st["id"] > 0: p += "\n=== EXISTING CODE (already tested, works) ===\n```\n" + show_code(shell, chunks) + "\n```\n"
    p += (f"\n=== YOUR TASK: STAGE {st['id']} – {st['title']} ===\nSpec sections: {st['sections']}\n{st['task']}\n"
          "Implement these parts COMPLETELY and in full quality, using every number of the spec. "
          + ("Output ONE ```html block with the complete shell." if st["id"] == 0 else
             "Output ONE ```js block containing ONLY the new chunk (it is appended after the existing code). Do not repeat existing code.")
          + " Before writing, re-read the PITFALLS list. Nothing outside the code block.")
    return p

def fix_prompt(st, shell, chunks, cur_k, errs_txt):
    p = ("=== SPECIFICATION (context) ===\n" + SPEC + "\n" + CONTRACT +
         "\n=== CURRENT CODE ===\n```\n" + show_code(shell, chunks) + "\n```\n"
         f"\n=== AUTOMATIC BROWSER TEST OF STAGE {cur_k} FAILED ===\n{errs_txt}\n"
         "Find the root cause of EVERY error above (read the offending lines and shader error lines carefully). "
         "Then output ONE code block that REPLACES ONE chunk completely. Its first line must be exactly `// CHUNK <k>` with the chunk "
         f"number you replace (normally {cur_k}; chunk 0 = the whole HTML shell, then use a ```html block). "
         "Write the whole chunk – no omissions, no placeholders. Nothing outside the code block.")
    return p

def apply_fix(txt, shell, chunks, cur_k):
    lang = "html" if re.search(r"```html", txt) else "js"
    code = extract(txt, lang)
    m = re.match(r"\s*(?://|<!--)\s*CHUNK\s+(\d+)[^\n]*\n", code)
    k = int(m.group(1)) if m else cur_k
    if m: code = code[m.end():]
    if k == 0:
        if MARK in code: shell = code
        else: log("  Fix für Chunk 0 ohne Marker verworfen")
    elif k in chunks or k == cur_k: chunks[k] = code
    return shell, chunks, k

# ---------------------------------------------------------------- Ablauf
def save_state(shell, chunks, done):
    json.dump({"shell": shell, "chunks": {str(k): v for k, v in chunks.items()}, "done": done},
              open(os.path.join(OUT, "state.json"), "w", encoding="utf-8"))

def main():
    chrome = find_chrome(); port = start_server()
    model = pick_model(); log("Modell:", model, "Browser:", chrome, "Optionen:", OPTS)
    shell, chunks, done = None, {}, -1
    sp = os.path.join(OUT, "state.json")
    if os.path.exists(sp):
        s = json.load(open(sp, encoding="utf-8")); shell, done = s["shell"], s["done"]
        chunks = {int(k): v for k, v in s["chunks"].items()}; log("Fortsetzung nach Etappe", done)
    summary = []
    for st in STAGES:
        k = st["id"]
        if k <= done: continue
        log(f"=== Etappe {k}: {st['title']} ===")
        txt = chat(model, stage_prompt(st, shell, chunks), f"s{k}")
        if k == 0:
            shell = extract(txt, "html")
            if MARK not in shell:
                shell = re.sub(r"(<script type=\"module\">.*?)(</script>)", lambda m: m.group(1) + "\n" + MARK + "\n" + m.group(2), shell, count=1, flags=re.S)
        else: chunks[k] = extract(txt, "js")
        html = assemble(shell, chunks)
        errs, fails = run_tests(html, st, port, chrome)
        tries = 0
        while (errs or fails) and tries < MAX_FIX:
            tries += 1; rep = report(errs, fails)
            log(f"  Test rot (Versuch {tries}/{MAX_FIX}):\n" + rep)
            ftxt = chat(model, fix_prompt(st, shell, chunks, k, rep), f"s{k}-fix{tries}")
            shell, chunks, fk = apply_fix(ftxt, shell, chunks, k)
            log(f"  Modell ersetzt Chunk {fk}")
            html = assemble(shell, chunks)
            errs, fails = run_tests(html, st, port, chrome)
        status = "grün" if not (errs or fails) else "ROT (Fehler bleiben)"
        if errs or fails: log("  Verbleibend:\n" + report(errs, fails))
        log(f"  Etappe {k}: {status} nach {tries} Reparatur(en)")
        summary.append(f"Etappe {k} ({st['title']}): {status}, Reparaturen: {tries}")
        open(os.path.join(OUT, f"lumen-stage{k}.html"), "w", encoding="utf-8").write(final_html(shell, chunks))
        save_state(shell, chunks, k)
    final = final_html(shell, chunks)
    open(os.path.join(OUT, "lumen-27b-etappen.html"), "w", encoding="utf-8").write(final)
    log("FERTIG:", len(final.splitlines()), "Zeilen ->", os.path.join(OUT, "lumen-27b-etappen.html"))
    for s in summary: log(" ", s)

if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--selftest":   # prüft nur den Browser-Test mit einer fertigen Datei
        chrome = find_chrome(); port = start_server(); html = open(sys.argv[2], encoding="utf-8").read()
        print(json.dumps(run_tests(html, STAGES[int(sys.argv[3]) if len(sys.argv) > 3 else 7], port, chrome), indent=1, ensure_ascii=False)[:4000])
    else:
        main()
