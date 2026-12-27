# Highground auf dem Server betreiben

Zieladresse ist **https://highground.highgroup.at**, die Kurzadresse https://hg.highgroup.at leitet dorthin weiter. Die bisherige Adresse https://sf.jaedenar.mcm.cx bleibt vorerst zusätzlich gültig. Tokens und Freischaltungen liegen im Browser und gelten pro Adresse: Das Startmenü der alten Adresse bietet deshalb an, mit dem Spielstand umzuziehen, sobald die neue Adresse erreichbar ist. Die alte und die neue Adresse liefern das Spiel direkt aus. Eine Weiterleitung würde den Spielern diesen Umzug nehmen, die alte Adresse muss also ohne Weiterleitung bestehen bleiben, bis alle gewechselt haben. Im Mehrspieler landen alle auf demselben Server und können sich über beide Adressen in einem Raum treffen.

Jedes Spiel hat seinen eigenen Ordner und seinen eigenen Container, der Reverse-Proxy (Caddy) läuft getrennt davon. So lässt sich ein Spiel einzeln aktualisieren oder auf einen anderen Server umziehen:

```text
/opt/highgroup-at/
├── caddy/              Reverse-Proxy für alle Spiele (Vorlage: deploy/caddy/)
│   └── conf/sites/     eine Datei pro Spiel, z. B. highground.caddy
└── highground/         docker-compose.yml, update.sh, .env
```

Verbunden sind sie nur über das Docker-Netz `highgroup`. Caddy leitet HTTP und WebSockets an `highground:8080` weiter. Highground veröffentlicht auf dem Server keinen Host-Port, und GitHub braucht keinen Zugang zum Server: Der Server holt sich neue Versionen selbst.

## Release und Updates

Die Variablen `STARFIGHT_*` tragen noch den früheren Namen des Spiels. Images bis v0.0.10 liegen unter dem alten Namen `ghcr.io/committed-sins/starfight`, neuere unter `ghcr.io/highgroup-at/highground`. Das neue Paket muss nach dem ersten Release öffentlich sein, sonst kann der Server es nicht ohne Anmeldung laden.

Ein veröffentlichter GitHub-Release mit Tag `vX.Y.Z` baut das Image `ghcr.io/highgroup-at/highground:vX.Y.Z`. Stabile Releases aktualisieren auch `:latest`. Das Image ist öffentlich, der Server zieht es **ohne Anmeldung und ohne Token** aus GHCR. Der systemd-Timer prüft ungefähr alle zwei Minuten.

Der Updater wartet beim Wechsel auf den Healthcheck und stellt bei einem Fehler die vorige gesunde Version wieder her. Für einen manuellen Rollback einen bekannten funktionierenden Tag in `/opt/highgroup-at/highground/.env` setzen und den Start mit `--wait` wiederholen.

## Testcodes

Der Testmodus (alles freigeschaltet) braucht einen Code, der jeden Montag um 0:00 Uhr Wiener Zeit wechselt. Der Server berechnet ihn aus einem Geheimnis, das nur in `/opt/highgroup-at/highground/.env` steht und nie im Repository oder im Browser landet:

```dotenv
STARFIGHT_TEST_SECRET=<mindestens 12 Zeichen, z. B. aus: node tools/testcode.mjs --new-secret>
```

Danach die aktuelle `docker-compose.yml` nach `/opt/highgroup-at/highground/` kopieren (sie reicht die Variable an den Container weiter) und den Container neu starten. Ohne die Variable sind Testcodes aus. Den Code der Woche zeigt `node tools/testcode.mjs` auf dem eigenen Rechner (fragt nach dem Geheimnis). Falsche Versuche sind auf 10 pro 10 Minuten und Adresse begrenzt.

## Grenzen des Containers

| Grenze | Wert |
| --- | --- |
| CPU | höchstens 1 Kern, bei Engpass geringeres relatives Gewicht (`cpu_shares: 512`) |
| Arbeitsspeicher | 512 MiB, kein Swap |
| Prozesse | höchstens 100 |
| Dateisystem | schreibgeschützt, 8 MiB `/tmp` im RAM |
| Rechte | eigener Benutzer im Container, keine Linux-Capabilities, `no-new-privileges` |
| Logs | Rotation bei 5 MB, höchstens 2 Dateien |
| Spielserver | höchstens 120 Verbindungen, 40 Räume, 64 KiB pro Nachricht, 120 Nachrichten/s pro Client (kurzzeitig 600 auf einmal) |

## Protokoll: Spieler, Auslastung, Verbindungsabbrüche

```bash
docker logs highground 2>&1 | grep '\[stats\]'                     # Spielerzahl und Auslastung, eine Zeile pro Minute
docker logs highground 2>&1 | grep -E '\[(disconnect|overload|refused|start|stop)\]'
```

Das Protokoll enthält keine Namen, Raumcodes, Adressen oder Kennungen. Gezählt wird über eine zufällige Kennung pro Browser, die täglich wechselt. Mit einem Update legt Docker den Container neu an, das alte Protokoll ist dann weg.

| Zeile | Bedeutung |
| --- | --- |
| `[stats]` | `online` verschiedene Spieler mit offenem Spiel, `inRooms` davon im Mehrspieler, `peakToday` und `playersToday` (seit dem letzten Start). `cpuMax`, `throttledMax` (vom CPU-Limit gebremst), `mem`, `stallMax` (längster Stillstand des Servers). `rttMax` höchste Laufzeit in ms, `slowNet` Spieler über 250 ms, `slowPhones` und `slowHosts` Geräte unter 25 Bildern pro Sekunde. |
| `[overload]` | Server stand über 250 ms still, wurde vom CPU-Limit gebremst oder hat über 90 % Speicher belegt. Ist `cpu` dabei niedrig, war der Rechner selbst ausgelastet. |
| `[refused]` | Beitritt abgelehnt: `room-full` (6 Spieler), `too-many-rooms`, `server-full` |
| `[start]` / `[stop]` | Ein `[start]` ohne `[stop]` davor heißt: abgestürzt oder wegen Speichermangel beendet. |

| `cause` bei `[disconnect]` | Ursache |
| --- | --- |
| `left` | Spieler hat den Raum oder die Seite verlassen |
| `server-overload` | Abbruch höchstens 15 s nach einem Engpass am Server (`detail` nennt ihn) |
| `server-crash` / `server-restart` | Server war weg, vom Gerät nachgemeldet: ungeplant / geplant (Update) |
| `player-network` | Leitung des Spielers, der Server war dabei nicht ausgelastet |
| `app-in-background` | Spiel war am Handy im Hintergrund |
| `flood` | Verbindung wegen zu großer Nachrichten getrennt |
| `shutdown` | Server wurde geplant beendet |

`player-network` ist ein Ausschluss: kein Engpass am Server und Spiel im Vordergrund. Ist nur `slowHosts` größer als 0, ruckelt es für den ganzen Raum wegen des Geräts, das den Raum führt. Dann hilft auch ein größerer Server nicht.

## Lokal testen

```bash
docker build -t highground:test .
docker run --rm -p 127.0.0.1:8090:8080 --read-only --cpus 1 --memory 512m highground:test
# http://localhost:8090
```

## Einrichtung

Als Root aus einem Checkout dieses Repositorys. Die DNS-Einträge für `highground.highgroup.at` und `hg.highgroup.at` müssen auf den Server zeigen, bevor Caddy Zertifikate holen kann.

### 1. Spiel

```bash
useradd --system --create-home --shell /usr/sbin/nologin highground
usermod -aG docker highground         # gleichwertig mit Root, Dateien bleiben daher im Besitz von Root
install -d -o root -g root -m 0755 /opt/highgroup-at
install -d -o root -g highground -m 0750 /opt/highgroup-at/highground
install -o root -g highground -m 0640 deploy/docker-compose.yml /opt/highgroup-at/highground/
install -o root -g highground -m 0750 deploy/update.sh /opt/highgroup-at/highground/
docker network create highgroup       # gemeinsames Netz für die Spiele und den Reverse-Proxy
```

`/opt/highgroup-at/highground/.env` (Rechte wie oben, `0640`):

```dotenv
STARFIGHT_TAG=vX.Y.Z        # erster Release unter dem neuen Image-Namen, später entfernen, dann gilt :latest
STARFIGHT_TEST_SECRET=      # siehe Testcodes, leer = aus
```

Erststart und Prüfung:

```bash
sudo -u highground -H sh -eu -c 'cd /opt/highgroup-at/highground && docker compose pull && docker compose up -d --wait --wait-timeout 120'
docker inspect -f '{{.State.Health.Status}}' highground     # erwartet: healthy
```

Danach `STARFIGHT_TAG` aus `.env` entfernen und die automatischen Updates einschalten:

```bash
install -m 0644 deploy/highground-update.service deploy/highground-update.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now highground-update.timer
journalctl -u highground-update.service -n 30 --no-pager
```

### 2. Reverse-Proxy

Caddy braucht die Ports 80 und 443 für sich. Läuft dort schon ein anderer Proxy, zuerst *Umzug von einem anderen Stand* lesen.

```bash
install -d -m 0755 /opt/highgroup-at/caddy/conf/sites
install -m 0644 deploy/caddy/docker-compose.yml /opt/highgroup-at/caddy/
install -m 0644 deploy/caddy/conf/Caddyfile /opt/highgroup-at/caddy/conf/
install -m 0644 deploy/caddy/conf/sites/highground.caddy /opt/highgroup-at/caddy/conf/sites/
cd /opt/highgroup-at/caddy
docker compose run --rm caddy caddy validate --config /etc/caddy/Caddyfile
docker compose up -d
```

Ein weiteres Spiel bekommt einen eigenen Ordner, hängt sich ins Netz `highgroup` und legt eine Datei in `conf/sites/` ab. Neu laden ohne Unterbrechung:

```bash
docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
```

## Umzug von einem anderen Stand

So wurde im Dezember 2026 von `/opt/starfight` und einem Proxy in einem fremden Stack umgestellt. Der alte und der neue Container können nebeneinander laufen, laufende Mehrspieler-Matches brechen nur beim Umschalten des Proxys ab.

1. Bisherigen Stand sichern, auch das Datenvolume des Proxys (Zertifikate). Dann *Einrichtung 1* ausführen und ein vorhandenes `STARFIGHT_TEST_SECRET` übernehmen, sonst gelten andere Testcodes.
2. Den bisherigen Proxy mit dem neuen Netz verbinden: `docker network connect highgroup <proxy-container>`. Das gilt nur, bis der Proxy-Container neu angelegt wird, auch beim Zurückrollen.
3. Im bisherigen Proxy die Adressen aus `deploy/caddy/conf/sites/highground.caddy` eintragen und neu laden. Er holt dabei schon die Zertifikate für neue Adressen. Alles prüfen, auch den Mehrspieler.
4. Den neuen Proxy vorbereiten, aber noch nicht starten:
   - **Alle** Adressen des bisherigen Proxys als Dateien nach `/opt/highgroup-at/caddy/conf/sites/` übernehmen und deren Container ins Netz `highgroup` hängen, sonst sind sie danach nicht mehr erreichbar. Liefert der bisherige Proxy selbst Seiten aus, kann er ohne Host-Ports als interner Container im Netz `highgroup` bleiben.
   - Mit `docker compose create` die Volumes anlegen und die Zertifikate übernehmen, dann entfällt das neue Ausstellen:

     ```bash
     docker run --rm -v <altes-volume>:/from:ro -v highgroup-caddy_data:/to caddy:2-alpine cp -a /from/. /to/
     ```

   - Mit `caddy validate` prüfen.
5. Dem bisherigen Proxy die Host-Ports nehmen und sofort den neuen starten. Die Seiten sind dabei einige Sekunden weg.
6. Den alten Stand stilllegen (Timer ausschalten, Container stoppen, `docker update --restart=no`). Den alten Ordner erst löschen, wenn alles eine Weile läuft.

**Zurück**: Den neuen Proxy stoppen, den alten mit seiner gesicherten Konfiguration starten und wieder mit `highgroup` verbinden. Soll auch das Spiel zurück, im Proxy wieder den alten Container eintragen.
