# Starfight auf Jaedenar betreiben

Zieladresse ist **https://sf.jaedenar.mcm.cx**. Ein Caddy-Reverse-Proxy leitet HTTP und WebSockets im gemeinsamen Docker-Netz an `starfight:8080` weiter. Starfight veröffentlicht keinen Host-Port.

Die [Schritt-für-Schritt-Anleitung](HANDOFF.md) beschreibt den internen Erststart mit festem Release-Tag, die Anbindung an Caddy und die Prüfung vor dem Einschalten der automatischen Updates.

## Release und Updates

Ein veröffentlichter GitHub-Release mit Tag `vX.Y.Z` baut das Image `ghcr.io/committed-sins/starfight:vX.Y.Z`. Stabile Releases aktualisieren auch `:latest`. Der für den automatischen Betrieb vorgesehene systemd-Timer prüft ungefähr alle zwei Minuten. Jaedenar zieht das Image selbst aus GHCR.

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

Die Loopback-Bindung in `docker-compose.yml` und `Caddyfile.snippet` eignet sich für lokales Testen oder Caddy direkt auf dem Host. Für Jaedenar gilt der Docker-Netzwerkaufbau im [Handoff](HANDOFF.md).
