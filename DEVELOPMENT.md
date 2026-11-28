# Starfight

Taktischer Ego-Shooter (First Person) für den Browser, in erster Linie fürs Handy. Reines Three.js/WebGL, keine Engine.
3 gegen 3 auf einer Karte mit echten Höhenunterschieden: Hügel, Flusstäler, Grate und Klippen.

> Prototyp. Alle Texturen, der Himmel, Gras und Modelle werden beim Laden prozedural erzeugt, es gibt keine Asset-Dateien.
> Grafikstufe per URL: `?q=0` (schnell, ohne Gras), `?q=1` (Handy-Standard), `?q=2` (Desktop-Standard).

## Starten

Benötigt nur Node.js ≥ 20 (keine Abhängigkeiten, Three.js liegt in `vendor/`).

```bash
npm start          # http://localhost:5173
npm run start:lan  # auch im WLAN erreichbar, z. B. vom Handy aus
```

Jeder andere statische Webserver funktioniert ebenso (die Seite muss über `http://` geladen werden, nicht per `file://`).

## Spielprinzip

- **Modus „Gipfelsturm“**: Ein Team, das den Gipfel in der Kartenmitte allein besetzt, nimmt ihn ein und bekommt dann 1 Punkt pro Sekunde. Jeder Abschuss bringt 5 Punkte. Wer zuerst 150 Punkte hat oder nach 5 Minuten führt, gewinnt.
- **Gelände zählt**:
  - Bergauf läufst du langsamer, bergab etwas schneller, im Wasser nur halb so schnell. Zu steile Hänge (über 45°) sind nicht begehbar.
  - Sichtlinie: Auf der Minimap erscheinen Gegner nur, wenn jemand aus deinem Team sie wirklich sieht (Blickfeld und freie Sicht). Auch die Bots sehen nur nach vorne.
  - Springen, Ducken und Sprinten: Geduckt bist du kleiner, schwerer zu entdecken und schießt genauer. Im Sprung streut die Waffe stark.
  - Höhenvorteil: Wer höher steht, sieht weiter und macht mehr Schaden (+15 % ab 2 m Höhenunterschied).
- **Ballistik**: Geschosse fliegen mit endlicher Geschwindigkeit und fallen durch die Schwerkraft. Streuung steigt beim Laufen und durch Rückstoß. Kopftreffer machen doppelten Schaden, auf Distanz nimmt der Schaden ab. Wer schießt, verrät kurz seine Position.
- **Granaten** fliegen im Bogen, prallen vom Gelände ab und schaden nur mit Sichtlinie zur Explosion: Deckung schützt.
- **Leben** regeneriert sich, wenn du 4,5 Sekunden keinen Schaden nimmst. Magazin 30 Schuss, Nachladen 2,2 s.

## Gegner, Tokens und Shop

- **Schwierigkeit** (Startbildschirm): Leicht, Normal oder Schwer. Bots streuen stärker als du (Leicht 3,2-fach, Normal 2,2-fach, Schwer 1,4-fach), reagieren verzögert, zielen mit Fehlern, die mit der Entfernung wachsen, und schießen in kurzen Feuerstößen.
- **Tokens** gibt es nach jedem Match: Sieg 100, Unentschieden 50, Niederlage 25, dazu 5 pro Abschuss. Leicht gibt 75 %, Schwer 150 %, Mehrspieler 120 %. Der Stand wird im Browser gespeichert (localStorage).
- **Shop**: Waffen (Sturmgewehr, Maschinenpistole, Präzisionsgewehr mit Zielfernrohr), Ausrüstung (Schutzweste, leichte Stiefel, Granatgurt, Sanitätsset) und Tarnmuster für die Waffe.

## Mehrspieler

1. Einer startet den Server mit `npm run start:lan`. Der Server zeigt die WLAN-Adresse an.
2. Alle öffnen diese Adresse, tippen auf **Mehrspieler** und geben denselben **Raumcode** ein (bis zu 6 Spieler).
3. Wer zuerst im Raum ist, ist Host und startet das Match. Freie Plätze füllen Bots auf, die beim Host laufen.

Technik: Jedes Gerät simuliert seine eigene Spielfigur und meldet Position, Schüsse und Granaten etwa 20-mal pro Sekunde. Treffer entscheidet das Gerät des Schützen, Granatenschaden das Gerät des Getroffenen. Der Host verwaltet Bots, Gipfel, Punkte und Zeit. Verlässt der Host den Raum, übernimmt der nächste Spieler. Der Server (`tools/serve.mjs`, ohne Abhängigkeiten) leitet nur Nachrichten innerhalb eines Raums weiter. Fürs Spielen übers Internet muss er auf einem erreichbaren Rechner laufen (bei HTTPS automatisch über `wss://`).

## Steuerung

| Handy | Desktop | Aktion |
| --- | --- | --- |
| Linker Daumen (linke Bildschirmseite) | WASD / Pfeiltasten | Laufen |
| Linken Stick ganz nach vorne | Shift | Sprinten (dabei kein Schießen) |
| Rechts wischen | Maus (wird beim Start gefangen, Esc gibt frei) | Umsehen |
| Feuer halten (rechts groß oder links klein), dabei wischen | Linksklick | Schießen |
| Visier (umschalten) | Rechtsklick halten | Über die Visierung zielen |
| Sprung | Leertaste | Springen |
| Ducken (umschalten) | C oder Strg | Ducken |
| Granate halten, loslassen | G halten, loslassen | Granate mit Flugbahnvorschau werfen |
| Laden | R | Nachladen |

Die Empfindlichkeit fürs Umsehen lässt sich im Startbildschirm einstellen.

## Aufbau

| Datei | Inhalt |
| --- | --- |
| `src/main.js` | Spiel-Loop, Regeln (Zone, Punkte, Respawn), Sichtbarkeit, Ego-Kamera |
| `src/gfx.js` | Prozedurale Texturen, Himmel und Umgebungslicht, Gelände-Shader, Gras, Wasser |
| `src/viewmodel.js` | Waffe in der Hand (eigener Render-Durchgang), Mündungsfeuer, Animationen |
| `src/terrain.js` | Höhenkarte, Hindernisse, Sichtlinien- und Kollisionsabfragen |
| `src/nav.js` | Navigationsgitter mit steigungsabhängigem A* für die Bots |
| `src/fighter.js` | Kämpfer: Modell, Bewegung im Gelände, Waffe, Leben |
| `src/combat.js` | Geschosse, Granaten, Effekte |
| `src/bot.js` | Bot-KI: Ziele, Höhe und Deckung suchen, Zielen mit Reaktionszeit |
| `src/input.js` | Virtuelle Joysticks und Knöpfe, Tastatur/Maus |
| `src/hud.js` | Anzeige, Minimap, Menüs, Shop, Lobby |
| `src/loadout.js` | Waffen, Ausrüstung, Tarnmuster, Schwierigkeitsstufen, Tokens (Profil) |
| `src/net.js` | WebSocket-Client für Mehrspieler-Räume |
| `tools/serve.mjs` | Webserver und WebSocket-Relay für Räume |

Zum Testen der Logik ohne Rendering: in der Browser-Konsole `game.simulate(30)` (30 Sekunden Spielzeit).

## Nächste Schritte (Ideen)

- Mehrere Klassen (Scharfschütze, MG, Sanitäter) und Ducken/Hinlegen
- Geräusche, echte Modelle und Animationen (glTF)
- Server-autoritativer Mehrspieler gegen Schummeln
- Mehr Karten, zerstörbare Deckung, Tag/Nacht
