# Highground

🇬🇧 [English](README.md) · 🇩🇪 **Deutsch**

**Taktischer Ego-Shooter im Browser, gemacht fürs Handy.** 3 gegen 3 auf Karten mit echten Höhen und Tiefen: Hügel, Flusstäler, Grate und Klippen. Wer oben steht, sieht weiter.

### 🎮 [Jetzt spielen: highground.highgroup.at](https://highground.highgroup.at)

Läuft direkt im Browser, ohne Installation. Am besten im Querformat auf dem Handy, am PC mit Maus und Tastatur.

![Highground in der Ego-Perspektive](screenshots/ego-perspektive.jpg)

## Neu: Geisterstadt

Eine ganz neue Karte, nicht nur neues Wetter: eine verlassene Stadt, die sich die Natur zurückholt. Dachlose Ruinen mit ein bis drei Stockwerken, eine große Fabrikhalle in der Mitte, ausgebrannte Autowracks, Barrikaden, Schutthaufen und verwilderte Parks. Schieß durch leere Fenster, spring durch Löcher in den Mauern und hör dem Wind und dem Knarzen der Ruinen zu.

- **Versteckte Flagge statt Gipfel**: In jeder Runde versteckt sich die Flagge an einem von fünf Plätzen, jeder gleich weit von beiden Startplätzen entfernt. Dein Team sieht sie erst auf der Minimap, wenn einer von euch sie wirklich entdeckt hat. Erobern zählt nur mit freier Sicht auf die Flagge, nicht durch die Wand.
- **Freispielen**: Die Geisterstadt ist am Anfang gesperrt. Gewinn 3 Runden auf *Normal* oder *Schwer* gegen Bots oder im Mehrspieler, dann gehört sie dir.

| | |
| --- | --- |
| ![Fabrikhalle mit Flagge](screenshots/geisterstadt-fabrikhalle.jpg) | ![Straßenkreuzung in der Geisterstadt](screenshots/geisterstadt-strasse.jpg) |
| Die Flagge vor der Fabrikhalle | Straßenkreuzung mit Autowracks |
| ![Startbildschirm mit Geisterstadt](screenshots/geisterstadt-menue.jpg) | ![Gesperrt: 0 von 3 Siegen](screenshots/geisterstadt-gesperrt.jpg) |
| Startbildschirm in der Geisterstadt | Noch gesperrt: 0 von 3 Siegen |

## URL

https://highground.highgroup.at/

## Selbst gemacht

Highground ist ein Hobbyprojekt von **Michael und seinem Sohn**. Der Sohn denkt sich aus, was ins Spiel kommt, gemeinsam wird es gebaut und veröffentlicht. Alles im Spiel ist selbst erstellt: Gelände, Texturen, Himmel, Figuren und sogar die Geräusche werden beim Laden vom Programm erzeugt, es gibt keine gekauften oder kopierten Grafiken und Sounds. Gebaut mit [Three.js](https://threejs.org), ohne Spiele-Engine.

Der Quellcode liegt hier im Repository: Wie du das Spiel selbst startest, steht in [DEVELOPMENT.md](DEVELOPMENT.md). Außerdem siehst du hier, was sich tut, und kannst mitreden.

## Was steckt drin

- **Modus „Gipfelsturm“**: Haltet den Gipfel in der Kartenmitte. Wer zuerst 150 Punkte hat oder nach 5 Minuten führt, gewinnt.
- **Gelände zählt**: Bergauf bist du langsamer, im Wasser nur halb so schnell, von oben triffst du härter.
- **Realistisches Gefecht**: Geschossfall über Distanz, Kopftreffer, Rückstoß, Granaten im Bogenwurf, Gegner nur bei freier Sicht auf der Minimap.
- **Vier Welten**: Grünland, Wüste und Winter mit eigenem Licht, Wetter und Klang, dazu die freispielbare **Geisterstadt** mit versteckter Flagge.
- **Zerstörbare Deckung**: Holz- und Stahlkisten, explosive Fässer, Versorgungskisten.
- **Bots** in drei Schwierigkeitsstufen, **Tokens** und ein **Shop** mit Waffen, Ausrüstung, Tarnmustern und Emblemen. Wer eine Waffe meistert, bekommt ihre eigene Tarnung.
- **Mehrspieler**: Raumcode eingeben und mit Freunden spielen, freie Plätze füllen Bots auf.

## Bilder

| | |
| --- | --- |
| ![Startbildschirm](screenshots/menue-welten.jpg) | ![Zielen über das Visier](screenshots/visier.jpg) |
| Startbildschirm mit Welt- und Gegnerwahl | Zielen über das Visier |
| ![Welt Grünland](screenshots/welt-gruenland.jpg) | ![Welt Wüste](screenshots/welt-wueste.jpg) |
| Grünland | Wüste |
| ![Welt Winter](screenshots/welt-winter.jpg) | ![Shop](screenshots/shop.jpg) |
| Winter | Shop |

## Wünsche und Fehler

Du hast eine Idee oder etwas funktioniert nicht? Dann [schreib uns ein Issue](../../issues/new/choose) und wähle **Wunsch / Idea** oder **Fehler / Bug**. Deutsch oder Englisch, beides passt. Dafür brauchst du ein kostenloses GitHub-Konto.

## Neuigkeiten

Jede neue Version erscheint unter [Releases](../../releases) mit allen Änderungen. Das Spiel unter [highground.highgroup.at](https://highground.highgroup.at) aktualisiert sich automatisch, die laufende Version steht im Startbildschirm neben den Tokens.

---

© Michael J. Stallinger (MjS) und Christian J. (CjR).

Der Quellcode steht unter der [PolyForm Noncommercial License 1.0.0](LICENSE): Du darfst ihn für nichtkommerzielle Zwecke nutzen, verändern und weitergeben, wenn du die Lizenz und den Copyright-Hinweis mitgibst. Kommerzielle Nutzung braucht unsere Zustimmung.

Three.js in `vendor/` fällt nicht darunter, dafür gilt weiter die eigene [MIT-Lizenz](vendor/three.LICENSE).
