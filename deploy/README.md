# Starfight auf dem Server betreiben

Zieladresse ist **https://sf.jaedenar.mcm.cx**. Ein Caddy-Reverse-Proxy leitet HTTP und WebSockets im gemeinsamen Docker-Netz an `starfight:8080` weiter. Starfight veröffentlicht auf dem Server keinen Host-Port, und GitHub braucht keinen Zugang zum Server: Der Server holt sich neue Versionen selbst.

## Release und Updates

Ein veröffentlichter GitHub-Release mit Tag `vX.Y.Z` baut das Image `ghcr.io/committed-sins/starfight:vX.Y.Z`. Stabile Releases aktualisieren auch `:latest`. Das Image ist öffentlich, der Server zieht es **ohne Anmeldung und ohne Token** aus GHCR. Der systemd-Timer prüft ungefähr alle zwei Minuten.

Der Updater wartet beim Wechsel auf den Healthcheck und stellt bei einem Fehler die vorige gesunde Version wieder her. Für einen manuellen Rollback einen bekannten funktionierenden Tag in `/opt/starfight/.env` setzen und den Start mit `--wait` wiederholen.

## Testcodes

Der Testmodus (alles freigeschaltet) braucht einen Code, der jeden Montag um 0:00 Uhr Wiener Zeit wechselt. Der Server berechnet ihn aus einem Geheimnis, das nur in `/opt/starfight/.env` steht und nie im Repository oder im Browser landet:

```dotenv
STARFIGHT_TEST_SECRET=<mindestens 12 Zeichen, z. B. aus: node tools/testcode.mjs --new-secret>
```

Danach die aktuelle `docker-compose.yml` nach `/opt/starfight/` kopieren (sie reicht die Variable an den Container weiter) und den Container neu starten. Ohne die Variable sind Testcodes aus. Den Code der Woche zeigt `node tools/testcode.mjs` auf dem eigenen Rechner (fragt nach dem Geheimnis). Falsche Versuche sind auf 10 pro 10 Minuten und Adresse begrenzt.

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
docker logs starfight 2>&1 | grep '\[stats\]'                     # Spielerzahl und Auslastung, eine Zeile pro Minute
docker logs starfight 2>&1 | grep -E '\[(disconnect|overload|refused|start|stop)\]'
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
docker build -t starfight:test .
docker run --rm -p 127.0.0.1:8090:8080 --read-only --cpus 1 --memory 512m starfight:test
# http://localhost:8090
```

Die Loopback-Bindung in `docker-compose.yml` und `Caddyfile.snippet` eignet sich für lokales Testen oder Caddy direkt auf dem Host. Für den Server gilt der Docker-Netzwerkaufbau unter *Einrichtung*.

## Einrichtung

Als Root aus einem Checkout dieses Repositorys:

```bash
useradd --system --create-home --shell /usr/sbin/nologin starfight
usermod -aG docker starfight          # gleichwertig mit Root, Dateien bleiben daher im Besitz von Root
install -d -o root -g starfight -m 0750 /opt/starfight
install -o root -g starfight -m 0640 deploy/docker-compose.yml /opt/starfight/
install -o root -g starfight -m 0750 deploy/update.sh /opt/starfight/
docker network create starfight       # gemeinsames Netz für Starfight und den Reverse-Proxy
```

Wenn der Reverse-Proxy selbst in Docker läuft, entfernt ein Override `/opt/starfight/docker-compose.server.yml` die Portfreigabe und hängt Starfight in das externe Netz:

```yaml
services:
  starfight:
    ports: !reset []

networks:
  starfight:
    name: starfight
    external: true
```

`/opt/starfight/.env` (Rechte wie oben, `0640`):

```dotenv
COMPOSE_FILE=docker-compose.yml:docker-compose.server.yml
STARFIGHT_TAG=v0.0.9        # für den Erststart fest, später entfernen, dann gilt :latest
```

Erststart und Prüfung:

```bash
sudo -u starfight -H sh -eu -c 'cd /opt/starfight && docker compose pull starfight && docker compose up -d --wait --wait-timeout 120 starfight'
docker inspect -f '{{.State.Health.Status}}' starfight      # erwartet: healthy
```

Den Reverse-Proxy mit dem Netz `starfight` verbinden und `reverse_proxy starfight:8080` eintragen (Vorlage: `Caddyfile.snippet`, dort für Caddy direkt auf dem Host). Danach `STARFIGHT_TAG` aus `.env` entfernen und die automatischen Updates einschalten:

```bash
install -m 0644 deploy/starfight-update.service deploy/starfight-update.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now starfight-update.timer
journalctl -u starfight-update.service -n 30 --no-pager
```

### Umstellung von der früheren Anmeldung mit Token

Frühere Installationen haben sich mit `docker login ghcr.io` und einem Token angemeldet. Seit das Image öffentlich ist, ist das nicht mehr nötig:

```bash
sudo -u starfight -H docker logout ghcr.io
sudo -u starfight -H sh -c 'cd /opt/starfight && docker compose pull starfight'
```

Klappt der Pull ohne Anmeldung, kann der Token auf GitHub gelöscht werden.
