# TASK: Build "LUMEN" – a procedural 3D experience of light and sound, as ONE self-contained HTML file

You are a world-class creative-coding engineer (WebGL, GLSL, Three.js, Web Audio). Write the complete file `lumen.html` described below. The result must run on the first try, look breathtaking, sound beautiful and be fully playable on desktop and phone.

Read the whole specification first, then write the file. Every number given here is intentional – use it.

---------------------------------------------------------------------
## 0. OUTPUT RULES (most important)
---------------------------------------------------------------------
1. Output exactly ONE fenced code block: ```html … ```. Nothing before it, nothing after it.
2. The file must be COMPLETE. Never write "…", "// rest unchanged", "// TODO", "similar to above" or placeholders. Every function you call must exist.
3. Target size: 1300–2000 lines. Be compact (short helper names, several statements per line are fine), but never leave anything out. Comments: short, German.
4. All visible text is GERMAN, exactly as written in this spec (with real umlauts ä ö ü ß).
5. No external files except Three.js from the CDN (see 1.). No images, no fonts, no fetch(). Textures are generated in code (canvas or DataTexture).
6. Before writing, think about the order of declarations: a `const` used before its declaration crashes the whole page. Declare everything at the top level in the order of the sections below.

---------------------------------------------------------------------
## 1. TECHNICAL FRAME
---------------------------------------------------------------------
- `<!DOCTYPE html>`, `<html lang="de">`, `<meta charset="utf-8">`, viewport meta `width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover`, `<title>LUMEN</title>`, `<meta name="theme-color" content="#000000">`.
- Three.js r160 as ES module via import map:
```
<script type="importmap">{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js","three/addons/":"https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/"}}</script>
```
  Then ONE `<script type="module">` at the end of `<body>` containing all game code. Imports: `* as THREE`, `EffectComposer`, `RenderPass`, `UnrealBloomPass`, `OutputPass`, `ShaderPass` from `three/addons/postprocessing/…js`.
- A small classic `<script>` BEFORE the module (so it works even if the module fails) that defines `window.__lumenFail(msg)` and shows a full-screen black overlay `#fail` with: "LUMEN konnte leider nicht starten." + line break + "Bitte öffne die Seite in einem aktuellen Chrome, Edge, Firefox oder Safari und lade sie neu." + small grey "Technischer Hinweis: <msg>". It is triggered by `window.onerror`, `unhandledrejection` (only while `window.__lumenReady` is not true) and by a 25-second timeout if the world never became ready.
- If `new THREE.WebGLRenderer` throws: show `#fail` with "Dein Browser unterstützt leider kein WebGL. Versuche es mit einem aktuellen Chrome, Edge, Firefox oder Safari."
- Renderer: `antialias:false, powerPreference:'high-performance', stencil:false`, `ACESFilmicToneMapping`, exposure 1.0, pixel ratio `min(devicePixelRatio, 1.25)` initially. Camera: PerspectiveCamera FOV 70, near 0.3, far 5000.
- Everything is drawn with custom `THREE.ShaderMaterial`s that share ONE uniforms object `U` and ONE GLSL library string (see 4.). Helper: `mat(vertexBody, fragmentBody, extraUniforms={}, options={})` → `new THREE.ShaderMaterial({uniforms:Object.assign({},U,extra), vertexShader:GLSL+vs, fragmentShader:GLSL+fs, ...options})`. (Uniform objects are shared by reference, so updating `U.x.value` updates every material.)
- Touch detection: `isTouch = matchMedia('(pointer: coarse)').matches || ('ontouchstart' in window && navigator.maxTouchPoints>0)`; add class `touch` to body.
- Quality table (desktop / touch): grass 52000/18000, flowers 14000/6000, pines 2800/1500, round trees 1300/700, fireflies 2600/1200, rain drops 5000/2500, sparks 12000/6000, whale points 30000/16000, max pixel ratio 1.5/1.25.
- Adaptive quality: every 1.5 s measure FPS; if fps < 48 and pixelRatio > 0.55 → pixelRatio −= 0.15 (min 0.55) and resize; if fps > 58 for 5 measurements in a row → +0.1 up to the max. Store fps in `window.__fps`.
- `resize()`: renderer + composer size and pixel ratio, camera aspect, `U.uPx` (= canvas pixel height / (2·tan(fov/2)), used for point sizes), final pass resolution. Called on `resize` event.
- `visibilitychange`: suspend / resume the AudioContext.

---------------------------------------------------------------------
## 2. THE EXPERIENCE (what the player feels)
---------------------------------------------------------------------
You are a small glowing light spirit ("Lichtgeist") that wakes up above a dreamlike island in the middle of an endless sea. The world is generated new from a seed on every start. Seven ancient obelisks – the "Klangsteine" – sleep somewhere on the island. Each one hums its own note, spatially (you can hear the direction with headphones). Fly close to a stone and stay there for ~2 seconds: it awakens with an explosion of light, a light beam into the sky and a new voice in the music. The music grows from a soft pad to a full, pulsing piece with every stone. When all seven sing, the finale begins: the island bends into a small planet, the camera rises into space, and a gigantic whale made of thousands of stars glides past the planet singing – the whole world was only a spark in the song of a whale. Then the end screen.

Day and night change continuously (one full day = 240 s). At night the flowers, tree crowns and fireflies glow, the aurora dances. Weather changes: clear, fog from the sea, storm with rain, lightning and thunder.

Mood: calm, wonder, bioluminescence, Ghibli meets "Journey" meets synthwave night. Colours: deep blue night, cyan/magenta/gold light accents, soft warm sunsets.

---------------------------------------------------------------------
## 3. WORLD GENERATION (seeded, deterministic)
---------------------------------------------------------------------
- Seed: from `location.hash` param `seed` (`#seed=123`, parse with URLSearchParams on `location.hash.slice(1)`), else random `(Math.random()*1e9)>>>0`. `#finale` in the hash = debug mode (see 11.).
- PRNG `mulberry32(seed)` → `rand()` – used for EVERYTHING that defines the world (terrain, stones, trees, flowers). Visual effects (sparks, weather, grass blade randoms) use `Math.random` (`fxRand`).
- Implement 2D simplex noise with a permutation table shuffled by `rand()`. Create four independent instances N1..N4. Helpers: `fbm(n,x,y,octaves)` (amp ×0.5, freq ×2.03, normalized), `ridged(n,x,y,oct)` (v = (1−|n|)², freq ×2.1, normalized), `clamp`, `lerp`, `ss` (smoothstep(a,b,x) – note: works also when a > b, then it is inverted), `mtof(m)=440·2^((m−69)/12)`.
- World: square from −700 to +700 (WORLD=700). Heightfield grid HN=385 points per side, CELL = 1400/384. Playable radius PLAY_R = 470.
- Height function `genHeight(x,z)`:
  - domain warp: wx = x + 55·N1(x·0.0025, z·0.0025), wz = z + 55·N1(x·0.0025+31.7, z·0.0025−12.3)
  - r = |(wx,wz)|, ang = atan2(wz,wx)
  - coast radius = 350 + 85·N2(cos(ang)·1.2+5, sin(ang)·1.2+5) + 35·N2(cos(ang)·3+9, sin(ang)·3)
  - land = ss(coast+70, coast−110, r); small outer islands: isl = ss(0.2,0.6,N2(x·0.006+40, z·0.006−17))·ss(650,540,r)·ss(coast−20,coast+60,r); land = max(land, isl·0.85)
  - h = fbm(N1, wx·0.0045, wz·0.0045, 5)·24 + 15
  - mountain mask mm = ss(0,0.6,N3(wx·0.0016+7, wz·0.0016−3)) · ss(60,160, |(x,z)| + 40·N4(x·0.01,z·0.01))
  - h += ridged(N3, wx·0.0024, wz·0.0024, 5)^2.4 · 125 · mm
  - result = h·land + (1−land)·(−26 + fbm(N4,x·0.01,z·0.01,2)·6)   (sea floor ≈ −26, sea level = 0)
- Store heights in a Float32Array; `heightAt(x,z)` = bilinear interpolation; `slopeAt(x,z)` = central differences with e=2.
- Terrain mesh: one indexed BufferGeometry over the full grid (~147k vertices, Uint32 index). Normals from neighbours. Vertex colour (linear colours, i.e. sRGB^2.2):
  sand (.84,.74,.58), grassA (.22,.44,.24), grassB (.34,.50,.20), teal (.12,.40,.36), meadow-violet (.46,.32,.54), rock (.52,.49,.55), rock2 (.42,.39,.46), snow (.93,.96,1), seabed (.26,.38,.36), dirt (.40,.31,.22).
  Rules: below −1 → seabed→sand; up to 2.5 → sand; above: grass mixed by a moisture noise, teal in dry spots, violet meadows in patches below height 60, sand→grass blend 2.5–5.5, dirt on slopes, rock on steep slopes (slope 0.28–0.45) and above height 85–120, snow above 118–140 on flatter parts.
  Ambient occlusion per vertex: compare height with a box-blurred heightfield (radius 5): ao = clamp(1 + (h − blurred)·0.045, 0.35, 1.15).
  Grass mask per vertex: grows at height 2.5–80, slope < ~0.3, in noise patches.
- Height texture for the GPU: DataTexture HN×HN, RGBA HalfFloat (`THREE.DataUtils.toHalfFloat`), R = height, G = grass mask, linear filtering, clamp. Used by water (depth / foam), grass and fireflies.
- Start position: search outward in rings from the centre for the first point with height 4–35 and slope < 0.35; player starts 6 above ground there.
- Seven sound stones (fixed order):
  | # | name | colour (rgb) | MIDI note |
  |---|---|---|---|
  | 0 | ATEM | (0.25, 0.9, 1.0) | 38 |
  | 1 | ECHO | (1.0, 0.3, 0.85) | 45 |
  | 2 | GLUT | (1.0, 0.62, 0.18) | 42 |
  | 3 | WEITE | (0.55, 0.4, 1.0) | 40 |
  | 4 | FLUT | (0.3, 1.0, 0.5) | 47 |
  | 5 | STILLE | (1.0, 0.42, 0.35) | 49 |
  | 6 | HERZ | (0.85, 0.92, 1.0) | 50 |
  Placement: random angle, radius 70 + sqrt(rand)·360; height 4–95; slope ≤ 0.5; ≥ 80 from start; ≥ 150 from each other (every 6000 failed tries: min distance ×0.82 and min height 1.5). Max 40000 tries, then fallback positions on a circle of radius 120. Stone base y = ground − 0.8.
- Log "Welt erzeugt in X ms, Seed N" to the console.

---------------------------------------------------------------------
## 4. SHARED UNIFORMS + GLSL LIBRARY
---------------------------------------------------------------------
Uniforms `U`: uTime, uSunDir, uSunCol, uMoonDir, uMoonCol, uZenith, uHorizon, uSkyAmb, uGroundAmb, uSunGlow, uFogDensity (0.0035), uFogHeight (0.011), uFogAmt (1), uFoldK (0), uFoldC (vec2 0,0), uShift (vec3), uPlayer (vec3), uPlayerCol, uPlayerLight, uPulse (array of 2 vec4: xyz centre, w radius; w<0 = inactive), uPulseCol (2 vec4: rgb, a strength), uRevealR (0), uRevealC (start xz), uNight, uFlash, uCloud, uRain, uWind, uAurora, uSpace, uAwake, uStoneL (7 vec4: light position xyz + intensity w), uStoneC (7 colours), uHeight (height texture), uTrail (24 vec4: xyz + time stamp), uPx.

GLSL library string (prepended to every shader; inject WORLD, HN, CELL as `#define`s with `.toFixed()` so they are floats):
- `hash12`, `hash13`, value noise `vnoise(vec2)`, `vnoise3(vec3)`, `fbm4(vec2)`.
- `hmUV(xz)` = ((xz + WORLD)/CELL + 0.5)/HN.
- Reveal (the world is "dreamed into existence" in an expanding circle at the start): `revealF(xz) = 1 − smoothstep(uRevealR−70, uRevealR, distance(xz,uRevealC))`, `revealRing(xz) = exp(−((d−uRevealR)/7)²)` – a glowing cyan line (0.35,0.9,1.0) at the growing edge. Terrain vertices outside the reveal sink to y = −3; trees/flowers scale from 0 (with a small overshoot "pop").
- WORLD FOLD (for the finale – the flat world bends into a sphere of radius 1/k around a centre C below uFoldC). Implement exactly:
  ```
  foldP(p): d = p.xz − uFoldC; r = |d|; a = r·uFoldK; if a < 1e-5 return p + uShift;
            dir = d/r; horiz = r·sin(a)/a + sin(a)·p.y; y = p.y·cos(a) − r·2·sin(a/2)²/a;
            return vec3(uFoldC.x + dir.x·horiz, y, uFoldC.y + dir.y·horiz) + uShift
  foldN(p,n): rotate the normal by angle a around the axis perpendicular to dir (nh = dot(n.xz,dir); nh2 = nh·cos a + n.y·sin a; ny2 = −nh·sin a + n.y·cos a; keep the perpendicular part)
  ```
  EVERY world-space vertex (terrain, water, trees, flowers, grass, particles, stones, beams, player) goes through foldP before projection. With uFoldK = 0 nothing changes. A matching JS `cpuFold(x,y,z,out)` is needed for the player, stone lights and the finale camera.
- `skyBase(dir)`: horizon→zenith gradient (pow(h,0.45)), below horizon darker, sun glow (pow 5 ·0.45 + pow 48 ·0.7), moon glow, + lightning flash.
- `stars(dir)`: two cell layers (scale 160 and 330) of point stars, 10% of cells, twinkling, slightly warm/cold tints.
- `aurora(dir, steps)`: up to 12 ray-marched layers of a curtain band over the sky (planar projection d.xz/d.y), colour from green (0.1,1,0.55) to violet (0.8,0.25,1), moving slowly with time, vertical "rays" from noise.
- `applyFog(col, worldPos)`: analytic exponential HEIGHT fog (density uFogDensity, height falloff uFogHeight, integrated along the view ray from cameraPosition), mixed toward skyBase(view dir), multiplied by uFogAmt.
- `shade(albedo, N, worldPos, ao)`: hemisphere ambient (ground→sky), sun diffuse, moon diffuse, PLUS the player light (colour uPlayerCol·uPlayerLight, inverse-square-ish falloff 3.2/(1+d²·0.055)) PLUS the 7 stone lights (500/(60+d²), skip if w≈0).
- `pulseGlow(xz, y)`: for each active pulse: a bright ring at its radius (exp(−((d−r)/4.5)²)·2.2) plus horizontal contour lines every 4 units of height behind the ring, fading.

---------------------------------------------------------------------
## 5. SCENE OBJECTS
---------------------------------------------------------------------
**Sky:** a full-screen triangle (positions (−1,−1),(3,−1),(−1,3), gl_Position = vec4(pos.xy,1,1)), frustumCulled false, depthWrite false. Reconstruct the view ray with an `uInvVP` matrix (= camera.matrixWorld × projectionMatrixInverse, updated every frame). Contents: skyBase, sun disc, moon disc (night only), stars (fade with clouds), aurora, procedural clouds (fbm on d.xz/(d.y+0.12), drifting with wind, coverage driven by uCloud, darker in rain, lit by lightning), and in space mode (uSpace) a nebula/milky-way band + denser stars replacing everything.

**Terrain:** the mesh from 3., shader: reveal, fold, small albedo noise, shade(), pulseGlow, reveal ring, fog. In fold mode discard fragments outside radius WORLD.

**Water:** a PlaneGeometry (WORLD·2 + 2600)² with 220×220 segments at y=0. Fragment: normal from a sum of 4 directional cosine waves + 2 noise octaves (stronger with wind and rain), Fresnel (0.02 + 0.98·(1−N·V)^5), reflection = skyBase + stars + aurora of the mirrored ray, water body colour from shallow (0.03,0.25,0.24) to deep (0.004,0.025,0.045) by depth read from the height texture, sun & moon specular, animated FOAM line at the shore (depth < 1.4), player light specular on the water, the 7 stone lights glittering on the water, pulse rings, reveal ring, fog.

**Trees** (InstancedBufferGeometry with per-instance aPos (vec3) and aPrm (scale 0.8–1.5, rotation, colour variation); merge parts into one geometry with per-vertex colour and a "part" flag):
- Pine: three stacked 7-sided cones (r 2.6/2.0/1.3, h 5/4.2/3.4 at y 5.5/8.2/10.6) dark teal-green + trunk cylinder. Placed in forest noise areas, height 4–95, slope < 0.6.
- Round tree: icosahedron crown (violet (.32,.22,.45)) + small second crown (blue-teal) + trunk; crowns have glowing speckles (cyan→magenta noise spots) that glow strongly at NIGHT. Height 3.5–60, slope < 0.4, other noise areas.
- Keep clear of the start (12) and stones (22). Sway in the wind (more at the top). Fragments closer than 4–8 units to the camera are dithered away (so the camera never sits inside a tree).

**Glow flowers** (instanced; thin stem + stretched octahedron bulb that glows): palette cyan (0.2,0.85,1), magenta (1,0.3,0.85), violet (0.6,0.4,1), gold (1,0.75,0.25), mint (0.35,1,0.6), chosen by a large-scale noise so colours form fields. Placed in noise clusters, height 2.5–75, slope < 0.45. Glow = base (more at night, more per awakened stone) + strong when the player is within 2–16 units + along the player's TRAIL (last 24 positions, recorded every 0.3 s, fading over ~3 s) + when a pulse ring passes + reveal ring. Glowing bulbs grow slightly and bob.

**Grass:** 52k instanced blades (5-vertex tapered triangles), positions in a 90×90 tile that WRAPS around the camera (fract trick, so grass is always around you). Height and mask from the height texture; fade at the tile edge and when the camera is > 18–40 above ground. Wind sway (sine + noise), blades bend AWAY from the player (radius 5) and get pushed by pulse rings. Dark green to teal, translucent sun rim light. DoubleSide.

**Fireflies / pollen:** point sprites in a 150-unit wrapping area around the camera, floating 0.6–14 above ground. Day: few soft warm pollen. Night: blinking green/cyan fireflies. Hidden in rain.

**Rain:** instanced thin quads falling in a 70×45×70 box that wraps around the camera, tilted by wind, visible when uRain > 0.02, flashing during lightning. Additive.

**Sparks (particle system):** one Points object with a ring buffer (12000). Attributes: start position, velocity, data (birth time, life, size, drag), colour (rgb + gravity). Motion computed in the vertex shader: p = pos + vel·(1−e^(−drag·t))/drag − gravity·t²/2 (then foldP). Alpha fades (1−x)², point size = size·uPx/depth (max 36). Additive blending, depthWrite false. JS: `emit(...)`, `burst(pos, n, speed, life, size, colours, {flat, up, drag, grav})`, and `flush()` once per frame that uploads only the changed range (addUpdateRange) unless the buffer wrapped.

**Sound stones** (one Group per stone, random y-rotation):
- Obelisk: 5-sided cylinder (top r 1.1, bottom r 2.1, height 16) – almost black stone with glowing procedural RUNES (grid cells with random line segments/circles, colour of the stone), a scan-line shimmer moving upward, a rim glow when charging/awake.
- A hovering torus ring (r 4.4) at height 19, a second wider thin ring (r 6.2) that appears when awake; both rotate (faster while charging).
- 5 small floating octahedron shards orbiting the obelisk.
- 5 dodecahedron rocks around the base (glow when awake).
- A LIGHT BEAM: open cylinder (radius 1.5, height 900) going up into the sky, additive, flowing noise, brighter at the bottom. Visible when awake; flickers briefly when the stone answers a pulse.
- Stone light uniform uStoneL[i] = folded position (stone + 14 up) with intensity aw·(0.85+0.15·sin) + charge·0.5 + reveal·0.15 → the awakened stones light up the landscape and the water in their colour.

**The player (Lichtgeist):** small very bright sphere (r 0.22, MeshBasicMaterial with colour (2.2,2.8,3.2) so bloom catches it) + additive halo sprite (canvas radial gradient, scale ~3, pulsing) + 3 tiny coloured motes (cyan, magenta, gold) orbiting it. Bobbing sin(T·2.2)·0.15. Placed with cpuFold. U.uPlayer = its position. Constant spark tail behind it (cyan/magenta/gold, rising slightly). Water spray when flying fast and low over the sea.

---------------------------------------------------------------------
## 6. POST-PROCESSING
---------------------------------------------------------------------
EffectComposer: RenderPass → UnrealBloomPass(strength 0.7, radius 0.5, threshold 0.92) → OutputPass → final ShaderPass with uniforms tDiffuse, uTime, uWhite, uFade, uBars, uAberr, uRes:
- radial chromatic aberration (stronger with speed and shake), slight S-curve contrast, +10 % saturation, vignette (1 − dot(d,d)·0.75), animated film grain (±0.014), mix to white by uWhite (flash), multiply by (1−uFade), cinematic black letterbox bars by uBars (bars cover 10 % top+bottom at uBars=1).
- uWhite decays every frame (×e^(−2.2·dt)). Bloom strength rises +0.35 during the finale.

---------------------------------------------------------------------
## 7. CONTROLS & CAMERA
---------------------------------------------------------------------
Desktop: W/S or ↑/↓ forward/back, A/D strafe, ←/→ turn, E/PageUp up, Q/PageDown down, Shift turbo (×2.7), hold left mouse and drag = look (sensitivity 0.0033 rad/px), short click (< 300 ms, < 6 px movement) = light pulse, right click = pulse, SPACE = pulse (preventDefault, no key-repeat). Enter or Space on the title screen starts. Clear all keys on window blur. No context menu on the canvas.
Touch: left 45 % of the screen = floating virtual joystick (appears where the thumb lands, 120 px ring, 46 px knob, max 55 px travel; y = forward, x = turn·1.1 + slight strafe; pushing > 93 % = turbo). Right side: swipe = look (0.0055 rad/px), short tap = pulse. Plus a round "PULS" button bottom-right (76 px, respects safe-area). Use Pointer Events with setPointerCapture; support multi-touch (joystick + look at the same time). `touch-action:none` everywhere.
Flight physics: forward vector from yaw/pitch (pitch clamped −1.25..1.2); acceleration 40 (×2.7 turbo), strafe ×0.8, vertical ×0.7; velocity damping ×e^(−1.45·dt); never below ground+1.5 (soft push up); soft ceiling at 200; beyond radius 470 a soft force pushes you back + hint text (max every 15 s). Turning with keys: 1.7 rad/s.
Camera: third-person chase, 7.5 + speed·0.05 behind and 2.3 above, smooth follow (1−e^(−5dt)), never below ground+1.2, looks at a point 5 ahead of the player, ROLL into turns (yaw velocity ·0.06, max ±0.25 rad, smoothed), FOV 68 + min(speed,90)·0.2 smoothed, camera shake (random offset ×shake, decays e^(−4dt)).
Title screen camera: slow orbit (radius 70, height 14, angular speed 0.04) around the start point.

---------------------------------------------------------------------
## 8. GAMEPLAY
---------------------------------------------------------------------
- LIGHT PULSE: cooldown 1.4 s, only while playing. A ring expands from the player at 150 units/s up to radius 900 (strength fades 1−r/900): glows on terrain, water, grass bends, flowers flare. 160 sparks fly out horizontally in a ring, small shake 0.25, pulse sound. When the ring reaches a SLEEPING stone, the stone answers ONCE: spatial "ping" sound from its position, its beam flickers and its "reveal" value jumps to 1 (decays over 5 s). While reveal > 0, an HTML MARKER (rotated square in the stone colour with glow + distance text "123 m" below) is projected onto the screen at the stone position (+20 up). If the stone is off-screen or behind the camera, clamp the marker to the screen edge in its direction.
- CHARGING: a sleeping stone charges while the player is within 22 units horizontally and −5..40 vertically: charge += dt/2.2 (decays −0.6/s outside). While charging: sparks are sucked from a ring (r 10–16) into the obelisk, the runes glow brighter, ring spins faster, the hum rises in pitch (×(1+charge)) and brightness, light shake. Hint: "Bleib in der Nähe … **der Stein erwacht**" (2.5 s).
- AWAKENING (charge ≥ 1): stone becomes awake; HUD diamond fills with its colour + glow; 700 sparks burst from the top (stone colour + white), 300 sparks flat ring at the base, 120 sparks shoot UP along the beam; a second shockwave pulse in the stone colour (110 units/s up to 700); white flash 0.35; shake 1.0; awakening sound; U.uAwake = count/7. Message big "<NAME>", small "ist erwacht · N / 7" (4.5 s). After the first stone (5 s later) hint "Jeder erweckte Stein fügt der Musik eine neue Stimme hinzu.". After the 7th: message "<NAME>" / "Alle sieben Steine singen." and the finale starts 3 s later.
- Help hints: if no pulse used and no stone awake after 40 s of play: "Tipp: **Drücke die Leertaste** für einen Lichtpuls – er verrät dir, wo die Steine schlafen." (touch: "**Tippe auf den Bildschirm**"). If 75 s since the last awakening: "Hörst du das Summen? Mit einem **Lichtpuls** antworten die schlafenden Steine."
- Night message once per night (when uNight > 0.7): "Die Nacht bricht an – die Welt beginnt zu leuchten."
- Border hint: "Dahinter beginnt das endlose Meer – die Steine liegen auf der Insel."

---------------------------------------------------------------------
## 9. DAY, NIGHT & WEATHER
---------------------------------------------------------------------
- dayPhase 0..1, a = phase·2π, sunDir = normalize(sin(a)·0.8, −cos(a), 0.45); moonDir = −sunDir. Title: phase 0.02 (deep night with aurora ×2.2 – the title screen should look magical). Intro: phase animates 0.02 → 0.285 (sunrise!). Play: phase += dt/240.
- Sky key-frames by sun elevation e = sunDir.y (interpolate with smoothstep between neighbours): columns e | zenith | horizon | sun colour | sun glow | sky ambient
  - −0.4 | (.002,.004,.018) | (.01,.018,.05) | 0 | 0 | (.025,.04,.1)
  - −0.1 | (.015,.02,.08) | (.22,.08,.2) | 0 | (.35,.1,.18) | (.07,.06,.14)
  - 0.03 | (.07,.13,.35) | (1,.4,.2) | (1.5,.6,.3) | (1.2,.45,.22) | (.17,.15,.24)
  - 0.2 | (.05,.2,.62) | (.52,.62,.8) | (2.2,1.8,1.4) | (.6,.42,.28) | (.34,.42,.58)
  - 0.8 | (.04,.18,.66) | (.42,.6,.9) | (2.5,2.35,2.1) | (.35,.32,.28) | (.4,.5,.66)
  Ground ambient = sky ambient ·(0.5,0.52,0.42). Clouds desaturate and darken sky and sun. night = ss(0.05, −0.2, e); moon colour (0.1,0.14,0.28)·night; aurora = night·(0.3 + 0.7·awake/7); player light 0.25 + night·1.1; fog density 0.0026 + fog·0.014 + rain·0.005.
- Weather state machine (only while playing and before the finale), timer starts at 85 s: states "klar" (cloud .12, rain 0, fog 0, wind .2), "nebel" (cloud .35, fog 1, wind .08), "sturm" (cloud .95, rain 1, fog .25, wind 1). From klar → 20 % nebel / 20 % sturm / else stay; from nebel/sturm → back to klar. Durations: klar 50–90 s, others 35–60 s. Messages: "Nebel steigt aus dem Meer …", "Ein Sturm zieht auf …". All values ease toward their targets with time constant 7 s. In rain > 0.6: lightning every 3–11 s (uFlash 1.4, double flicker after 120 ms) + thunder 0.4–2.6 s later. The finale forces clear weather.

---------------------------------------------------------------------
## 10. SOUND (Web Audio, everything synthesized live)
---------------------------------------------------------------------
Created on the first user gesture (start button). Master gain (fades to 0.85) → DynamicsCompressor (−16 dB, knee 14, ratio 3.5) → destination. Generated stereo convolution reverb (5.5 s noise impulse, decay power 2.4; send 0.55, return 0.75) and a feedback delay (0.625 s, feedback 0.36, lowpass 2600 in the loop).
- PAD: 5 voices × 2 detuned (±7 cents) sawtooth oscillators → lowpass (400 Hz, LFO 0.06 Hz ±180 Hz) → gain 0.42. Chord progression (MIDI), each chord lasts 64 steps: [50,57,61,64,66] → [47,54,57,62,66] → [43,50,54,59,61] → [45,52,57,59,64]. Matching melody scales: [62,64,66,69,71,73,74,76,78,81], [59,61,62,66,69,71,73,74,78], [55,59,61,62,66,67,71,73,74], [57,59,61,64,66,69,71,73,76]. Filter opens with speed, altitude, daylight and number of awakened stones (finale: 2600 Hz).
- Sequencer: look-ahead scheduler, step = 0.2083 s (≈72 BPM 16ths), schedule 0.25 s ahead. Layers grow with awakened stones (`layers` = count):
  - ≥1: random FM BELLS from the scale (probability 0.08 + 0.035·layers per step, random pan, some an octave up)
  - ≥2: BASS on every 8th step (sine + quiet triangle octave, root −12)
  - ≥4: soft KICK on steps 0 and 2 of every 16 (110→38 Hz pitch drop)
  - ≥5: SHIMMER CHOIR: 3 triangle oscillators an octave above the chord with tremolo (4–6.6 Hz)
  - ≥6: ARPEGGIO of chord tones every 2nd step
  - 0 stones at night: rare very high quiet bells
- FM bell: carrier f, modulator 3.5·f, mod index decaying from 1.8f to 0.05f; attack 6 ms, exponential decay ~2.4 s; through stereo panner → master + delay + reverb.
- WIND: looping white noise → bandpass (220 + speed·22 + altitude·2 Hz), volume with speed and wind; high HISS at turbo speed; RAIN noise (highpass 900, lowpass 7000) by rain amount; water SPRAY noise when flying low over water.
- STONE HUMS: per stone triangle f0 + sine 1.5·f0 → lowpass 700 Hz (Q 2) → tremolo LFO (0.18 + i·0.04 Hz) → PannerNode (HRTF, inverse distance, refDistance 14, rolloff 1.25) at the stone position (+8 up). The AudioListener follows the camera position and forward vector every frame (use positionX/forwardX AudioParams when available, else setPosition/setOrientation). Charging raises pitch/filter/volume; awakened stones hum an octave higher and quieter.
- Effects: START (deep boom 70 Hz, rising noise whoosh 150→5000 Hz, a formant "choir" chord [50,57,62,66,69] 7 s, 8 ascending bells), PULSE (190→42 Hz drop, falling whoosh, 4 quick high bells of the current chord), PING (spatial: two bells at note+36 and note+43 through a panner at the stone), AWAKEN (boom, whoosh up, choir on the stone note [n+12,n+19,n+24,n+28], 7-note bell cascade, layers+1), THUNDER (slowed noise through a falling lowpass, rumbling envelope 6 s).
- Formant choir: detuned sawtooths through 3 bandpass filters (600/1050/2400 Hz).
- WHALE SONG (finale): two detuned sawtooths + sub-octave sine following a slow pitch curve (setValueCurveAtTime with factors [1,1.2,1.55,1.5,1.9,1.7,1.25,0.85]·base) with vibrato 4.2 Hz, through formant filters (420/980/2300 Hz), into reverb.

---------------------------------------------------------------------
## 11. STATES, TIMELINE, FINALE, END
---------------------------------------------------------------------
States: `title` → `intro` → `play` → `finale` → `end`.

TITLE SCREEN (HTML overlay over the live 3D night scene): huge thin "LUMEN" (font-weight 200, letter-spacing .32em, size clamp(56px,15vw,150px), cyan glow text-shadow, slow breathing animation), subtitle "Eine Welt aus Licht und Klang – jedes Mal neu geträumt", a pill button "WELT ENTSTEHT …" (disabled) that becomes "ERWACHEN" when ready (~300 ms after first render, after `renderer.compile`), small line "🎧 Ton an · Kopfhörer empfohlen", at the bottom "TRAUM Nr. <seed>". Clicking/tapping anywhere on the title also starts. Font stack: "Avenir Next","Segoe UI","Helvetica Neue",Helvetica,Arial,sans-serif. Glassy cyan-glow buttons.

INTRO (5.5 s): title fades out (1.4 s), start sound, white flash 0.9, 900 coloured sparks burst from the player, shake 0.8. The world DREAMS ITSELF INTO EXISTENCE: reveal radius grows from 0 to 1100 (r = 1100·clamp((t−0.3)/6.7,0,1)^1.25) with the glowing cyan reveal line racing across land and sea; trees and flowers pop up as it passes. Sunrise (phase 0.02→0.285). The camera flies a quadratic Bézier from the title orbit up (70 higher, 1.7× further out) and down into the chase position. At 3.2 s: big message "Erwecke die sieben Klangsteine" / "Folge dem Summen. Fliege nah an einen Stein heran." (5.5 s) and the HUD fades in. At 5.5 s → play, control hint (12 s):
 desktop: "**W A S D** fliegen · **Maus ziehen** umsehen · **Shift** Turbo · **Leertaste / Klick** Lichtpuls · **Q / E** runter / hoch"
 touch: "**Linker Daumen** fliegen · **rechts wischen** umsehen · **tippen** Lichtpuls"

HUD: top centre 7 small rotated squares (outline; filled + glow in stone colour when awake), centre message (big thin letter-spaced + small line, fade 1.2 s), bottom hint line (fade 1 s), stone markers.

FINALE (starts 3 s after the 7th stone; t = seconds since finale start). Hide HUD and touch UI, silence stone hums.
- Fold: uFoldK = KMAX·e²·(1.2−0.2e) with e = ss(4,17,t) and KMAX = π/WORLD (at KMAX the island closes into a full sphere – a tiny planet). Sphere centre C = (0, −1/k, 0) + uShift.
- uFogAmt → 0 (4–11 s), uSpace → 1 (6–14 s), aurora fades (5–10), night forced up (8–14), letterbox bars in (2–6), small white flash around 3 s, fade to black 54–58 s.
- Camera: rises from the player to altitude 1150 (ease ss(2.5,19,t)^1.6), drifting back 8→40; positions go through cpuFold so the camera rides the bending surface. From 6–15 s the view turns from the player to the planet centre. From 17 s: slow orbit around the planet (0.035 rad/s around the planet's "up" axis), pulling out ×1.3 from 36–54 s. Camera up vector blends to the planet's up. FOV → 60, far 40000. Compute the player's final normal on the sphere (n, right, up basis) to orient the scene; the sun moves to a nice backlight direction.
- Stone beams shorten 900→380 (6–16 s) and shine as seven coloured rays from the little planet into space.
- THE STAR WHALE: a Points cloud (30k points) in the shape of a humpback whale built in a unit space (length 1, x from −0.5 tail to +0.5 head, scaled ×2600): body radius profile R(u) = 0.115·sin(π·u^1.36)^0.72 + 0.006 (u = 0..1 along the body), points mostly on the surface (82 %) and some inside; colour from glowing white-blue belly (0.75,0.95,1.3) to deep blue back (0.12,0.3,0.9), 4 % gold and 2 % pink sparkles; belly grooves (bright lines on the underside front 60–96 %); two very long pectoral fins (humpback!) angled back and down; a wide tail fluke; a small dorsal fin; two warm golden glowing eyes. Vertex shader: swimming undulation (wave travelling to the tail, amplitude growing toward the tail), fins flap slowly, fluke beats, twinkle per point; size = 0.0016–0.0036 ·2600·uPx/depth, additive, fades in 19–24 s, out 46–52 s.
  Path (from t=19, progress s=(t−20)/30): quadratic Bézier from far behind-left-below the planet (−3600 along view, −6800 right, −1100 up) through a point slightly in front of and above the planet to far right-front-above (+6800 right, +1500 up), oriented along the tangent, gentle roll. The camera look direction leans toward the whale's head between 22 and 35 s. From 37 s the WORLD FOLLOWS THE WHALE: uShift moves the planet toward the whale's tail (ss(37,54)·0.85) – the planet is a spark carried in the whale's wake.
- Sound: at 3 s big choir swell [38,50,57,62,66,69,74] 12 s + boom + long whoosh, reverb up to 1.1; at 17 s music layers → 0 (quiet); whale calls at 20 s (base 110 Hz, 6.5 s), 28 s (82 Hz, 8 s, + low boom), 38 s (130 Hz, 7 s); at 46 s five slow bells [62,66,69,74,78]; at 53 s master fades out over 5 s.
- Story text (large, thin, centred low, fade 2.5 s): at 40 s "Du hast eine Welt geweckt.", at 44.5 s second line "Sie war nur ein Funke im Lied eines Wals.", both fade out at 52 s.
- At 58 s → END screen (fades in over 3 s on black): "LUMEN" (large, glowing), "Jeder Traum ist anders.", small "Dein Traum: Nr. <seed>", button "✦ NEUEN TRAUM TRÄUMEN" → sets `location.hash='seed='+newRandomSeed` and reloads.

DEBUG: if the hash contains `finale`, auto-start after 0.5 s, then after 0.6 s skip to play, reveal everything and awaken all 7 stones (so the finale can be tested).

---------------------------------------------------------------------
## 12. MAIN LOOP & STARTUP
---------------------------------------------------------------------
- requestAnimationFrame loop, dt = min(real dt, 0.05). Order per frame: time uniforms → state logic (intro / play timers, hints, finale trigger) → weather → player → camera → finale → sky → stones → pulses → player wisp + motes + halo → grass centre = camera xz, fireflies/grass fade out in the finale → sparks.flush() → HUD timers + markers → post uniforms → sky inverse matrix → sound.update(dt, {fwd, speed, alt, wind, rain, splash, night, finale, quiet}) → composer.render() → adaptive quality.
- Before the first frame: resize(), updateSky(0), updateCamera(0), make whale and rain visible, `renderer.compile(scene,camera)` (pre-compiles all shaders → no stutter later), hide them again, start the loop, then after 300 ms set ready → button "ERWACHEN", `window.__lumenReady = true`.
- Expose for testing: `window.LUMEN = { THREE, U, P, stones, scene, camera, renderer, sound, W, SEED, START, stonePos, heightAt, step, startGame, awaken, triggerPulse, get state(){…}, set state(v){…}, get stateT(){…}, setDay:v=>dayPhase=v }`.

---------------------------------------------------------------------
## 13. QUALITY CHECKLIST (check mentally before you finish)
---------------------------------------------------------------------
- [ ] Opens without console errors; title screen visible within a second with the night sky, aurora and the island orbit.
- [ ] Every ShaderMaterial compiles: GLSL ES 1.0 / WebGL2-compatible via Three.js (use `texture2D`, `gl_FragColor`, float literals like `1.0`, loops with constant bounds, no `int`/`float` mixing, uniform arrays declared with fixed size 2/7/24).
- [ ] Every vertex shader uses foldP; nothing pops when uFoldK changes.
- [ ] Sound only starts after the click; nothing throws if AudioContext is missing.
- [ ] Touch: joystick + look + PULS button work at the same time; no page scrolling or zooming.
- [ ] 7 stones findable, chargeable, awakening works, counter correct, finale triggers, end screen + new-dream button work.
- [ ] Runs smoothly (instancing, no per-frame allocations in hot loops, sparks ring buffer).

Now write the complete `lumen.html`.
