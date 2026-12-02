# Callgreen Design-Feedback

Feedback-Werkzeug für die Web-Vorschau der App (`mobile/app/preview/`). Tester markieren direkt im laufenden Prototyp, was ihnen auffällt. Jede Rückmeldung wird ein Ticket mit Screenshot, Markierungen und Notizen.

## Teile

| Teil | Ort |
|---|---|
| Overlay (Knopf „Feedback“, Markieren, Senden) | `mobile/components/feedback/feedback-overlay.web.tsx`, eingebunden in `mobile/app/_layout.tsx` (nur Web + `__DEV__`) |
| Inbox | `mobile/app/preview/feedback.tsx` → `/preview/feedback` |
| Server (Tickets, Bilder, Claude-Analyse) | `feedback/src/index.ts`, pm2 `planty-feedback`, Port 8098 |
| Daten | `~/planty-feedback-data/tickets/<id>/` mit `ticket.json`, `shot.png`, `annotated.png` |

## Ablauf

1. Auf einem Vorschau-Screen unten rechts **Feedback** tippen. Der Screen wird eingefroren und als Screenshot gespeichert.
2. Werkzeuge: **Element** (echtes Element anklicken, mit ↑/↓ eine Ebene höher oder tiefer), **Stift** und **Kreis**. Zu jeder Markierung gehört eine Notiz.
3. **Senden** legt das Ticket an. Gespeichert werden die Route, der Viewport, das Farbschema, CSS-Selektoren und die React-Komponentenkette (z. B. `Spotlight ‹ AdaptiveDashboardContent`).
4. In der Inbox gibt es Status (Neu, In Arbeit, Erledigt, Verworfen) und **Mit Claude analysieren**. Das ruft `claude -p` nur mit Lesewerkzeugen (Read, Grep, Glob) im Repo auf. Claude ordnet jede Markierung einer Datei:Zeile zu und schlägt eine Änderung vor, verändert aber nichts.

## Erreichbarkeit

- Direkt: `http://100.86.32.59:8099/preview/7-app`. Die App ruft den Server dann unter `http://<host>:8098/fb-api` auf.
- Über HTTPS (optional, einmalig mit root):
  ```
  sudo tailscale serve --bg --https=443 http://127.0.0.1:8099
  sudo tailscale serve --bg --https=443 --set-path=/fb-api http://127.0.0.1:8098/fb-api
  ```
  Danach ist die Vorschau unter `https://home.tailda2f01.ts.net/preview/7-app` erreichbar, der Server am selben Ursprung unter `/fb-api`.
- Der Server lauscht nur auf `127.0.0.1` und der Tailscale-IP und ist im restlichen LAN nicht erreichbar. Kein Funnel.

## Betrieb

```
cd ~/planty/feedback && npm install
pm2 start "npx tsx src/index.ts" --name planty-feedback --cwd ~/planty/feedback && pm2 save
```

Umgebungsvariablen (optional): `FEEDBACK_PORT`, `FEEDBACK_HOSTS`, `FEEDBACK_DATA_DIR`, `CLAUDE_BIN`.
