# LUMEN – eine Welt aus Licht und Klang

Ein 3D-Erlebnis im Browser, komplett in **einer einzigen Datei**: `lumen.html`.

## Starten

1. `lumen.html` herunterladen.
2. Doppelklick auf die Datei – sie öffnet sich im Browser (Chrome, Edge, Firefox oder Safari).
3. Ton an (am besten mit Kopfhörern) und auf **ERWACHEN** klicken.

Die Datei enthält alles, was sie braucht (auch die 3D-Bibliothek Three.js) und läuft ohne Internet. Wichtig: direkt im Browser öffnen, nicht in der Vorschau eines Messengers, Mail-Programms oder einer App.

## Steuerung

| Computer | Handy / Tablet |
|---|---|
| **W A S D** oder Pfeiltasten – fliegen | **Linker Daumen** – fliegen (ganz nach vorn = Turbo) |
| **Maus gedrückt halten und ziehen** – umsehen | **Rechts wischen** – umsehen |
| **Shift** – Turbo | |
| **Leertaste** oder kurzer Klick – Lichtpuls | **Tippen** oder **PULS**-Knopf – Lichtpuls |
| **Q / E** – runter / hoch | |

## Ziel

Auf der Insel schlafen sieben **Klangsteine**. Folge ihrem Summen (der Ton kommt aus ihrer Richtung) oder sende einen **Lichtpuls** – die Steine antworten und werden kurz sichtbar. Fliege nah an einen Stein heran und bleib kurz dort, dann erwacht er. Was passiert, wenn alle sieben singen, wird nicht verraten.

Jeder Start erzeugt eine neue Welt. Die Traum-Nummer steht auf dem Startbildschirm; mit `lumen.html#seed=NUMMER` lässt sich ein Traum wiederholen.

## Für Entwickler

Der Quellcode liegt in `src/` (`main.js` + `template.html`). `npm install && npm run build` erzeugt daraus die eigenständige `lumen.html`.
