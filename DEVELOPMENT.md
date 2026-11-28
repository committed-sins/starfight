# Starfight

Taktischer 3D-Arena-Shooter für den Browser, in erster Linie fürs Handy.
3 gegen 3 auf einer Karte mit echten Höhenunterschieden: Hügel, Flusstäler, Grate und Klippen.

> Erster Entwurf (Prototyp). Grafik besteht bewusst aus einfachen Formen, der Fokus liegt auf Spielgefühl und Gelände.

## Starten

Benötigt nur Node.js ≥ 20 (keine Abhängigkeiten, Three.js liegt in `vendor/`).

```bash
npm start          # http://localhost:5173
npm run start:lan  # auch im WLAN erreichbar, z. B. vom Handy aus
```

Jeder andere statische Webserver funktioniert ebenso (die Seite muss über `http://` geladen werden, nicht per `file://`).

## Spielprinzip

- **Modus „Gipfelsturm“**: Ein Team, das den Gipfel in der Kartenmitte allein besetzt, nimmt ihn ein und bekommt dann 1 Punkt pro Sekunde. Jeder Abschuss bringt 5 Punkte. Wer zuerst 120 Punkte hat oder nach 4 Minuten führt, gewinnt.
- **Gelände zählt**:
  - Bergauf läufst du langsamer, bergab etwas schneller, im Wasser nur halb so schnell. Zu steile Hänge (über 45°) sind nicht begehbar.
  - Sichtlinie (Fog of War): Gegner sind nur sichtbar, wenn jemand aus deinem Team sie wirklich sehen kann. Hügelkuppen, Senken, Felsen, Mauern und Bäume verdecken.
  - Höhenvorteil: Wer höher steht, sieht weiter und macht mehr Schaden (+15 % ab 2 m Höhenunterschied).
- **Ballistik**: Geschosse fliegen mit endlicher Geschwindigkeit und fallen durch die Schwerkraft. Streuung steigt beim Laufen und durch Rückstoß. Kopftreffer machen mehr Schaden, auf Distanz nimmt der Schaden ab. Wer schießt, verrät kurz seine Position.
- **Granaten** fliegen im Bogen, prallen vom Gelände ab und schaden nur mit Sichtlinie zur Explosion: Deckung schützt.
- **Leben** regeneriert sich, wenn du 4,5 Sekunden keinen Schaden nimmst. Magazin 24 Schuss, Nachladen 2,1 s.

## Steuerung

| Handy | Desktop | Aktion |
| --- | --- | --- |
| Linker Daumen (überall links) | WASD / Pfeiltasten | Bewegen |
| Rechter Daumen ziehen | Maus + Linksklick | Zielen und feuern |
| Rechts kurz tippen | | Feuerstoß auf das nächste sichtbare Ziel |
| Granate-Knopf halten und ziehen | Rechtsklick oder G halten | Granate zielen, loslassen wirft |
| Laden-Knopf | R | Nachladen |

Die Ziellinie zeigt, wohin deine Schüsse gehen und wo Gelände sie blockiert.

## Aufbau

| Datei | Inhalt |
| --- | --- |
| `src/main.js` | Spiel-Loop, Regeln (Zone, Punkte, Respawn), Sichtbarkeit, Kamera |
| `src/terrain.js` | Höhenkarte, Hindernisse, Sichtlinien- und Kollisionsabfragen |
| `src/nav.js` | Navigationsgitter mit steigungsabhängigem A* für die Bots |
| `src/fighter.js` | Kämpfer: Modell, Bewegung im Gelände, Waffe, Leben |
| `src/combat.js` | Geschosse, Granaten, Effekte |
| `src/bot.js` | Bot-KI: Ziele, Höhe und Deckung suchen, Zielen mit Reaktionszeit |
| `src/input.js` | Virtuelle Joysticks und Knöpfe, Tastatur/Maus |
| `src/hud.js` | Anzeige, Minimap, Menüs |

Zum Testen der Logik ohne Rendering: in der Browser-Konsole `game.simulate(30)` (30 Sekunden Spielzeit).

## Nächste Schritte (Ideen)

- Mehrere Klassen (Scharfschütze, MG, Sanitäter) und Ducken/Hinlegen
- Echte Modelle und Animationen, Geräusche
- Online-Mehrspieler (WebSocket-Server mit autoritativer Simulation)
- Mehr Karten, zerstörbare Deckung, Tag/Nacht
