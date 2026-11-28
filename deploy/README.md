# Starfight auf Jaedenar betreiben

Zieladresse ist **https://sf.jaedenar.mcm.cx**. Ein Caddy-Reverse-Proxy leitet HTTP und WebSockets im gemeinsamen Docker-Netz an `starfight:8080` weiter. Starfight veröffentlicht keinen Host-Port.

Die [Schritt-für-Schritt-Anleitung](HANDOFF.md) beschreibt den internen Erststart mit festem Release-Tag, die Anbindung an Caddy und die Prüfung vor dem Einschalten der automatischen Updates.

## Release und Updates

Ein veröffentlichter GitHub-Release mit Tag `vX.Y.Z` baut das Image `ghcr.io/committed-sins/starfight:vX.Y.Z`. Stabile Releases aktualisieren auch `:latest`. Der für den automatischen Betrieb vorgesehene systemd-Timer prüft ungefähr alle zwei Minuten. Jaedenar zieht das Image selbst aus GHCR.

Das vorhandene Update-Skript wartet bei einem Wechsel noch nicht auf einen erfolgreichen Healthcheck und hat keinen automatischen Rollback. Bis das abgesichert ist, bleibt der beim Erststart geprüfte Tag gesetzt. Für einen manuellen Rollback einen bekannten funktionierenden Tag in `/opt/starfight/.env` setzen und den Start mit `--wait` wiederholen.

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
