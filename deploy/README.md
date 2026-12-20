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
| Spielserver | höchstens 120 Verbindungen, 40 Räume, 64 KiB pro Nachricht, 120 Nachrichten/s pro Client |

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
