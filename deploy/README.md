# Starfight auf jaedenar betreiben

Das Spiel läuft unter **https://sf.jaedenar.mcm.cx** auf jaedenar als ein einzelner Docker-Container hinter Caddy. Ein veröffentlichter **GitHub-Release** (Tag `vX.Y.Z`) baut das Image und legt es in der GitHub Container Registry ab (`ghcr.io/committed-sins/starfight`, als `:vX.Y.Z` und `:latest`). Auf jaedenar prüft ein systemd-Timer alle 2 Minuten, ob es ein neues `:latest` gibt, und startet den Container dann neu.

GitHub braucht dafür **keinen Zugang zum Server**: jaedenar holt sich das Image selbst (nur ausgehende Verbindungen). Pushes, Tags ohne Release, Pre-Releases und Pull Requests erreichen den Server nicht.

```
Release veröffentlichen ─▶ GitHub Actions baut Image ─▶ ghcr.io/committed-sins/starfight:latest
jaedenar: starfight-update.timer (alle 2 min) ─▶ update.sh: pull, bei neuem Image Container neu starten
```

Für die Person oder KI, die jaedenar verwaltet: [HANDOFF.md](HANDOFF.md) beschreibt Aufbau, Installation, Prüfung und Betrieb ausführlich.

## Grenzen des Containers

| Grenze | Wert |
| --- | --- |
| CPU | höchstens 1 Kern, bei Engpass halbe Priorität gegenüber anderen Containern (`cpu_shares: 512`) |
| Arbeitsspeicher | 512 MB, kein Swap |
| Prozesse | höchstens 100 |
| Dateisystem | schreibgeschützt, nur 8 MB `/tmp` im RAM |
| Rechte | kein Root im Container, alle Linux-Capabilities entzogen, `no-new-privileges` |
| Netz | eigenes Docker-Netz `starfight`, Port nur an `127.0.0.1:8090`, öffentlich nur über Caddy |
| Logs | höchstens 2 × 5 MB |
| Spielserver | höchstens 120 Verbindungen, 40 Räume, 64 KB pro Nachricht, 120 Nachrichten/s pro Spieler |

Das Spiel rechnet im Browser der Spieler. Der Container liefert nur Dateien aus und leitet Mehrspieler-Nachrichten weiter; im Test brauchte er unter 20 MB RAM und fast keine CPU.

## Einmalige Einrichtung auf jaedenar

1. **Benutzer und Ordner** (der Benutzer bekommt keinen Login, nur der Timer läuft unter ihm):
   ```bash
   sudo useradd --system --create-home --shell /usr/sbin/nologin starfight
   sudo usermod -aG docker starfight
   sudo mkdir -p /opt/starfight && sudo chown starfight: /opt/starfight
   ```
2. Aus diesem Ordner `docker-compose.yml` und `update.sh` nach `/opt/starfight/` kopieren, `sudo chmod +x /opt/starfight/update.sh`.
3. **Zugriff auf das private Image**: auf GitHub einen Token (classic) **nur** mit `read:packages` erstellen, dann:
   ```bash
   sudo -u starfight -H docker login ghcr.io -u <dein-github-benutzer>
   ```
   (Alternativ das Paket auf GitHub öffentlich stellen, dann entfällt der Token.)
4. **Timer** einrichten:
   ```bash
   sudo cp starfight-update.service starfight-update.timer /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now starfight-update.timer
   ```
5. **Caddy**: den Block aus `Caddyfile.snippet` in die Caddyfile übernehmen und `sudo systemctl reload caddy`. Caddy holt das Zertifikat selbst und reicht WebSockets automatisch durch. Der DNS-Eintrag für `sf.jaedenar.mcm.cx` muss auf jaedenar zeigen; die Firewall muss nur 80/443 offen haben (wie für Caddy schon nötig).

Der Port 8090 ist nur lokal gebunden und braucht keine Firewall-Regel.

## Release erstellen

1. Version in `package.json` anheben und committen, pushen.
2. Auf GitHub *Releases → Draft a new release*, neuen Tag `v0.2.0` auf `main`, **Publish release**.
3. Der Workflow *Release* baut das Image (ca. 1 Minute). Spätestens 2 Minuten danach läuft die neue Version auf jaedenar.

Ein **Pre-Release** baut nur `:vX.Y.Z` und wird nicht automatisch ausgerollt.

## Nützliches auf jaedenar

```bash
systemctl list-timers starfight-update.timer      # wann zuletzt/nächstes Mal geprüft
journalctl -u starfight-update.service -n 20       # Update-Protokoll
docker logs --tail 50 starfight                    # Server-Log
docker stats --no-stream starfight                 # aktueller Verbrauch
```

**Zurückrollen:** in `/opt/starfight/.env` `STARFIGHT_TAG=v0.1.0` eintragen; der Timer startet dann diese Version und bleibt dabei, bis die Zeile wieder entfernt wird.

## Lokal testen

```bash
docker build -t starfight:test .
docker run --rm -p 127.0.0.1:8090:8080 --read-only --cpus 1 --memory 512m starfight:test
# http://localhost:8090
```
