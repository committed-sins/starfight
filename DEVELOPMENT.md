# Highground – Entwicklung

Spielerseite: [README.de.md](README.de.md) · English: [README.md](README.md)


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

## Veröffentlichen

Öffentlich läuft das Spiel unter https://sf.jaedenar.mcm.cx als Docker-Container. Veröffentlichte GitHub-Releases (`vX.Y.Z`) bauen das öffentliche Image `ghcr.io/highgroup-at/highground`. Der Server prüft ungefähr alle zwei Minuten, ob ein neuer stabiler Release verfügbar ist. Einrichtung und Ablauf: [deploy/README.md](deploy/README.md).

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

## Welten

Im Startbildschirm wählbar, im Mehrspieler bestimmt der Host die Welt in der Lobby. Jede Welt hat eine eigene Karte (gleicher Aufbau, andere Form), eigenes Licht, Himmel, Nebel, Bodentexturen, Pflanzen und Geräusche:

- **Grünland**: Wiesen, Kiefern, Fluss mit Furten, Vogelstimmen.
- **Wüste**: Dünen und roter Fels, Kakteen, ausgetrocknetes Flussbett, Staub in der Luft, heulender Wind.
- **Winter**: Schnee, verschneite Kiefern, zugefrorener Fluss (begehbar), Schneefall, kalter Wind.
- **Geisterstadt** (muss freigeschaltet werden): eine ganz andere Karte, eine verlassene Stadt. Straßen voller Autowracks und Barrikaden, Ruinen ohne Dach mit Türen, Fenstern und eingestürzten Mauern, ein Parkplatz, verwilderte Parks, in der Mitte eine alte Fabrikhalle, ringsum Hochhausruinen im Dunst. Die Karte ist nicht spiegelgleich, die beiden Teams starten an verschiedenen Ecken. In einigen Häusern führen Treppen in den ersten Stock und weiter aufs Flachdach: Von oben siehst du weit, aber du stehst auch frei. Durch Löcher im Boden kannst du nach unten springen.
- **Geisternacht** (muss freigeschaltet werden): dieselbe Stadt bei Nacht. Mond und Sterne, ein paar brennende Feuertonnen, du trägst eine Taschenlampe. Im Dunkeln erkennst du Gegner nur auf halbe Entfernung, außer sie stehen an einem Feuer oder schießen.

### Geisterstadt: die versteckte Flagge

Statt des Gipfels gibt es in der Geisterstadt (und in der Geisternacht) eine Flagge, die jedes Match an einem anderen Ort steht. Wo, weiß am Anfang niemand: Erst wenn jemand aus deinem Team sie sieht, erscheint sie auf der Karte. Alle möglichen Verstecke sind zu Fuß gleich weit von beiden Startpunkten entfernt, so hat kein Team einen Vorteil. Hält der Gegner die Flagge 15 Sekunden lang, siehst du, wo sie ist, und nach 100 Sekunden wird sie für alle angezeigt. Die Flagge zählt nur, wenn du freie Sicht auf sie hast, hinter einer Mauer bist du nicht „drin“. Durch Fenster kannst du schießen, durch eingestürzte Mauern springen.

**Freischalten**: 3 Siege auf Normal oder Schwer gegen Bots oder im Mehrspieler für die Geisterstadt, 6 Siege für die Geisternacht. Im Menü steht der Stand neben dem Schloss (z. B. „🔒 Geisterstadt 1/3“). Im Mehrspieler reicht es, wenn der Host sie freigeschaltet hat.

## Zerstörbare Kisten

Kisten lassen sich mit Schüssen und Granaten zerstören. Sie splittern, wackeln bei Treffern und werden dunkler, je mehr Schaden sie haben. Die Bots verlieren dadurch auch ihre Deckung.

| Kiste | Hält aus | Besonderheit |
| --- | --- | --- |
| Holzkiste | 60 | bricht schnell |
| Stahlkiste | 240 | Funken und Querschläger |
| Rotes Fass | 30 | explodiert (Radius 6 m), trifft alle in der Nähe, auch das eigene Team, und sprengt Kisten daneben |
| Versorgungskiste | 45 | lässt ein Sanitätspaket fallen: +50 Leben, volles Magazin, Granate sofort bereit |

## Sound

Alle Geräusche werden mit der Web Audio API erzeugt, ohne Audiodateien: Schüsse je Waffe, Einschläge (Erde, Stein, Holz, Metall), Treffer- und Abschussbestätigung, Schritte je Untergrund (Gras, Sand, Schnee, Wasser, Eis), Springen und Landen, Nachladen, Granaten, Explosionen, splitternde Kisten. Der Wind hat in jeder Welt seinen eigenen Klang: ein Rauschen, das von links und rechts unterschiedlich kommt, Böen, bei starkem Wind ein Pfeifen und Heulen, dazu raschelndes Gras, wehender Sand oder treibender Schnee. Oben auf dem Gipfel weht er stärker als im Tal. Geräusche anderer Spieler kommen aus der richtigen Richtung, werden mit der Entfernung leiser und dumpfer und kommen mit Schallgeschwindigkeit verzögert an.

**Musik**: Die Hintergrundmusik wird ebenfalls live erzeugt. Jede Welt hat ihre eigene Tonart und ihr eigenes Tempo. Im Menü ist sie ruhig, im Match kommen Bass und Schlagzeug dazu, und wenn es zur Sache geht, wird sie schneller und heller. Sie wechselt alle paar Takte ihre Begleitung, damit sie nicht nach Endlosschleife klingt. Lautstärke und Musik (ganz links = aus) lassen sich im Startbildschirm einstellen, die Musik auch im Pausenmenü.

## Gegner, Tokens und Shop

- **Schwierigkeit** (Startbildschirm): Leicht, Normal oder Schwer. Bots streuen stärker als du (Leicht 3,2-fach, Normal 2,2-fach, Schwer 1,4-fach), reagieren verzögert, zielen mit Fehlern, die mit der Entfernung wachsen, und schießen in kurzen Feuerstößen.
- **Tokens** gibt es nach jedem Match: Sieg 100, Unentschieden 50, Niederlage 25, dazu 5 pro Abschuss. Leicht gibt 75 %, Schwer 150 %, Mehrspieler 120 %. Der Stand wird im Browser gespeichert (localStorage) und gilt pro Adresse. Wer die alte Adresse öffnet, wird mit seinem Spielstand automatisch zur neuen weitergeleitet.
- **Shop**: Waffen (Sturmgewehr, Maschinenpistole, Präzisionsgewehr, Feuerstoßgewehr mit Dreierstößen, Schrotflinte, leichtes MG, Scharfschützengewehr mit Zielfernrohr), Spezialwaffen (Atombombe, siehe unten), Ausrüstung (Schutzweste, leichte Stiefel, Granatgurt, Sanitätsset) und Tarnmuster für die Waffe. Dazu kommen langfristige Ziele, die nur das Aussehen ändern: drei besondere Tarnmuster (1.500 bis 3.000 Tokens), Embleme neben dem Namen, die auch andere Spieler sehen, und Visierfarben.
- **Waffenmeisterschaft**: 50 Abschüsse, 15 Abschüsse durch Kopftreffer und ein Sieg auf Schwer mit derselben Waffe schalten ihre Meistertarnung frei (`MASTERY` und `MASTER_CAMOS` in `src/loadout.js`). Es zählen nur Treffer der Waffe, keine Granaten oder Atombomben, und nicht gegen Bots auf Leicht. Im Mehrspieler zählen Abschüsse, sobald mindestens zwei Spieler im Raum sind (sonst gilt die eingestellte Stufe), und statt „Schwer“ ein Sieg gegen mindestens einen Menschen. Im Testmodus wird nichts gezählt. Der Fortschritt zieht beim Adresswechsel mit um.

## Atombombe

Spezialwaffe aus dem Shop (800 Tokens, danach unter *Spezialwaffen* an- und abschaltbar).

- **Aufladen**: Die Bombe startet jedes Match bei 0 % und lädt sich auf: +25 % pro Abschuss, ein wenig pro Treffer und langsam, solange dein Team den Gipfel hält. Der Knopf ☢ zeigt den Stand.
- **Werfen**: Bei 100 % den Knopf ☢ halten (am PC **B**), der Ring zeigt den Explosionsradius, loslassen wirft. Die Bombe piept 4 Sekunden lang immer schneller, Gegner sehen einen roten Warnring und bekommen eine Warnung – genug Zeit zum Weglaufen.
- **Explosion**: 14 m Radius mit Lichtblitz, Feuerball, Pilzwolke und Druckwelle. In der Mitte tödlich, nach außen schwächer; hinter Deckung kommt nur rund ein Drittel an. Kisten im Umkreis gehen kaputt. Das eigene Team bleibt verschont, du selbst nicht.
- **Strahlung**: Danach bleibt 35 Sekunden lang eine grünlich-gelbe Wolke mit Strahlungszeichen (12 m Radius). Wer drin steht, verliert jede Sekunde Leben – auch dein eigenes Team. Der Geigerzähler knackt, je näher du kommst. In den letzten 10 Sekunden wird die Wolke kleiner und schwächer. Auf der Minimap ist sie grün markiert.
- **Testmodus**: Braucht den Testcode der Woche (Versionsanzeige neben den Tokens im Startmenü antippen oder `?test` hinter die Adresse hängen). Dann ist alles freigeschaltet: Waffen, Ausrüstung, Tarnmuster und Welten. Allein gegen Bots ist die Atombombe sofort bereit und unbegrenzt, dafür gibt es keine Tokens. Der Code wechselt jeden Montag.
- **Damit nicht alle nur noch Bomben werfen**: hoher Preis, Aufladung durch gutes Spielen, nur **1× pro Match** und pro Team immer nur eine Bombe oder Strahlungswolke gleichzeitig. Auf *Schwer* hat je Team ein Bot ebenfalls eine Atombombe.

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
| Rechts wischen | Maus (wird beim Start gefangen) | Umsehen |
| Feuer halten (rechts groß oder links klein), dabei wischen | Linksklick | Schießen |
| Visier (umschalten) | Rechtsklick halten | Über die Visierung zielen |
| Sprung | Leertaste | Springen |
| Ducken (umschalten) | C oder Strg | Ducken |
| Granate halten, loslassen | G halten, loslassen | Granate mit Flugbahnvorschau werfen |
| ☢ halten, loslassen | B halten, loslassen | Atombombe werfen (wenn aufgeladen) |
| Laden | R | Nachladen |
| „II“ oben links | Esc | Pause: weiterspielen oder Spiel verlassen (im Mehrspieler läuft das Match weiter) |

Die Empfindlichkeit fürs Umsehen, die Lautstärke und die Musik lassen sich im Startbildschirm einstellen, die Musik auch im Pausenmenü. Die laufende Version steht im Startbildschirm neben den Tokens und im Pausenmenü.

## Aufbau

| Datei | Inhalt |
| --- | --- |
| `src/main.js` | Spiel-Loop, Regeln (Zone, Punkte, Respawn), Sichtbarkeit, Ego-Kamera |
| `src/gfx.js` | Prozedurale Texturen, Himmel und Umgebungslicht, Gelände-Shader, Gras, Wasser |
| `src/viewmodel.js` | Waffe in der Hand (eigener Render-Durchgang), Mündungsfeuer, Animationen |
| `src/terrain.js` | Höhenkarte, Hindernisse, Sichtlinien- und Kollisionsabfragen |
| `src/nav.js` | Navigationsgitter mit steigungsabhängigem A* für die Bots |
| `src/fighter.js` | Kämpfer: Modell, Bewegung im Gelände, Waffe, Leben |
| `src/combat.js` | Geschosse, Granaten, Explosionen, Effekte |
| `src/nuke.js` | Atombombe: Aufladung, Wurf, Pilzwolke, Strahlungszone |
| `src/destructibles.js` | Zerstörbare Kisten, Fässer, Trümmer, Sanitätspakete |
| `src/worlds.js` | Welten: Licht, Himmel, Boden, Pflanzen, Wasser, Wetter, Freischaltung |
| `src/city.js` | Geisterstadt: Stadtplan, Ruinen, Wracks, Skyline, faire Flaggenverstecke |
| `src/audio.js` | Prozeduraler Sound mit Raumklang und Wind (Web Audio API) |
| `src/music.js` | Prozedurale Hintergrundmusik (Sequencer, je Welt eigene Tonart) |
| `src/bot.js` | Bot-KI: Ziele, Höhe und Deckung suchen, Zielen mit Reaktionszeit |
| `src/input.js` | Virtuelle Joysticks und Knöpfe, Tastatur/Maus |
| `src/hud.js` | Anzeige, Minimap, Menüs, Shop, Lobby |
| `src/loadout.js` | Waffen, Ausrüstung, Tarnmuster, Schwierigkeitsstufen, Tokens (Profil) |
| `src/transfer.js` | Umzug des Spielstands von der alten zur neuen Adresse |
| `src/net.js` | WebSocket-Client für Mehrspieler-Räume |
| `src/presence.js` | meldet dem Server, dass die Seite offen ist (zufällige Kennung, wechselt täglich) |
| `tools/serve.mjs` | Webserver und WebSocket-Relay für Räume (mit Limits für den öffentlichen Betrieb) |
| `tools/monitor.mjs` | Server-Protokoll: Spielerzahl, Auslastung, Ursachen von Verbindungsabbrüchen |
| `Dockerfile`, `deploy/` | Container, Compose-Datei und Update-Skript für den Server |
| `.github/workflows/release.yml` | Release → Image bauen und nach ghcr.io pushen |

Zum Testen der Logik ohne Rendering: in der Browser-Konsole `game.simulate(30)` (30 Sekunden Spielzeit).

## Nächste Schritte (Ideen)

- Mehrere Klassen (Scharfschütze, MG, Sanitäter) und Ducken/Hinlegen
- Echte Modelle und Animationen (glTF)
- Server-autoritativer Mehrspieler gegen Schummeln
- Tag/Nacht, zerstörbare Mauern
