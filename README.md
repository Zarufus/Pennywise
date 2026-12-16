# Pennywise – Persönliche KI-Assistentin für die Geschäftsleitung

Pennywise unterstützt Mitglieder der Geschäftsleitung im Microsoft-365-Alltag – in **Microsoft Teams** und in einer **Web-Oberfläche**. Die Assistentin arbeitet ausschliesslich mit den **eigenen Berechtigungen** der angemeldeten Person (delegierter Zugriff via Microsoft Graph) und führt Aktionen mit Aussenwirkung **nur nach ausdrücklicher Bestätigung** aus.

![Web-Oberfläche: Tagesbriefing](docs/screenshots/chat.png)

<sub>Beispieldaten fiktiv. Weitere Ansichten: [Antwortvorschlag mit Anfrage](docs/screenshots/antwortvorschlag.png) · [Anmeldung](docs/screenshots/login.png) · [Bestätigung vor Versand](docs/screenshots/bestaetigung.png)</sub>

## Funktionen (MVP)

| Bereich | Beispiele | Werkzeuge |
|---|---|---|
| **Tagesbriefing** | «Was steht heute an?» – Termine, ungelesene Mails (Mo: seit Freitag), offene Aufgaben, priorisiert | `daily_briefing` |
| **Mail-Triage & Entwürfe** | «Welche Mails brauchen meine Antwort?», «Entwirf eine Antwort an …» – Anfrage und Antwortvorschlag werden nebeneinander angezeigt, mit *Senden*, *In Outlook bearbeiten*, *Entwurf löschen* | `list_mails`, `search_mails`, `get_mail`, `create_reply_draft`, `create_draft`, `delete_draft`, `send_draft`* |
| **Kalender & Sitzungsvorbereitung** | «Finde nächste Woche 60 Min. mit …», «Bereite mich auf das 14-Uhr-Meeting vor» | `get_calendar`, `get_event`, `find_meeting_times`, `create_event`*, `prepare_meeting` |
| **Aufgaben & Dokumente** | «Erinnere mich Freitag an …», «Wo ist die aktuelle Strategiepräsentation?» | `list_tasks`, `create_task`, `search_documents` |

\* bestätigungspflichtig (Adaptive Card in Teams bzw. Schaltfläche im Web). Entwürfe und Aufgaben werden direkt angelegt, weil sie nur für die Person sichtbar und jederzeit löschbar sind.

## Architektur

```mermaid
flowchart LR
  subgraph M365[Microsoft 365]
    T[Teams-Client]
    G[(Microsoft Graph<br/>Mail · Kalender · To Do · SharePoint)]
  end
  B[Azure Bot Service<br/>+ OAuth-Verbindung SSO]
  W[Web-Oberfläche<br/>MSAL.js]
  subgraph AS[Azure App Service – Switzerland North]
    S[Pennywise-Server<br/>Node 22 / TypeScript]
    A[Assistant-Kern<br/>Werkzeuge · Bestätigungen · Audit]
  end
  L1[Claude via Microsoft Foundry]
  L2[Azure OpenAI]
  T --> B --> S
  W -- Access Token --> S
  S --> A
  A -- delegiertes Token<br/>SSO / On-Behalf-Of --> G
  A -- LLM_PROVIDER --> L1
  A -. alternativ .-> L2
  S -. Managed Identity .-> L1 & L2
```

- **Ein Server, zwei Kanäle:** `/api/messages` (Teams über das Microsoft 365 Agents SDK) und `/api/web/*` (REST für die Web-Oberfläche).
- **Austauschbares Sprachmodell:** `LLM_PROVIDER=claude-foundry` (Claude Opus 5.5 über Microsoft Foundry, Standard) oder `azure-openai`. Beide laufen über Ihr Azure-Abonnement und werden mit Managed Identity angesprochen.
- **Keine Secrets in Azure:** Bot, OBO und LLM-Zugriff authentisieren sich über eine User-Assigned Managed Identity (Federated Identity Credential).
- **Keine dauerhafte Speicherung von Inhalten:** Gesprächsverläufe liegen nur im Arbeitsspeicher (Standard-TTL 8 h). Das Audit-Log enthält nur Metadaten (wer, wann, welches Werkzeug, Ergebnis).

Details: [docs/einrichtung.md](docs/einrichtung.md) · [docs/sicherheit-datenschutz.md](docs/sicherheit-datenschutz.md)

## Projektstruktur

```
src/
  config.ts                 Konfiguration (Umgebungsvariablen, validiert)
  server.ts, index.ts       Express-Server: Teams-Endpunkt, Web-API, statische Web-App
  core/                     Assistant-Kern: Gesprächsführung, Bestätigungen, Audit, Systemprompt
  llm/                      Provider: Claude (Foundry) und Azure OpenAI
  graph/                    Graph-Client, OBO-Token, Token-Validierung
  tools/                    Werkzeuge: Kalender, Mail, Aufgaben, Suche, Briefing
  channels/teams|web/       Kanal-Adapter
web/                        Web-Oberfläche (Vite + MSAL.js)
appPackage/                 Teams-App-Manifest und Paket-Builder
infra/                      Azure-Infrastruktur (Bicep)
test/                       Unit-Tests (Vitest)
```

## Klickbare Demo

`npm run build:demo` erzeugt `dist/demo/pennywise-demo.html`: die Web-Oberfläche mit denselben Darstellungsbausteinen, aber simulierten Antworten und fiktiven Daten (keine Anmeldung, kein Microsoft 365, kein Sprachmodell). Die Datei läuft ohne Server direkt im Browser – geeignet, um das Bedienkonzept mit GL-Mitgliedern zu besprechen.

## Lokale Entwicklung

```bash
npm install
cp .env.example .env          # Werte eintragen (lokal: CLIENT_AUTH_MODE=secret, API-Keys erlaubt)
npm run dev                   # Server auf :3978
npm run dev:web               # Web-Oberfläche auf :5173 (Proxy auf :3978)
npm test                      # Unit-Tests
npm run build                 # dist/server + dist/web
```

Für Teams lokal: Dev Tunnel (`devtunnel host -p 3978 --allow-anonymous`) und den Messaging-Endpunkt des Azure Bot auf `https://<tunnel>/api/messages` setzen.

## Status / Grenzen der ersten Version

- Gesprächszustand im Arbeitsspeicher → **eine Instanz**. Für Skalierung `ConversationStore`/`PendingActionStore` auf Azure Cache for Redis oder Cosmos DB umstellen.
- Teams-Antworten werden nicht gestreamt (Tippindikator während der Verarbeitung).
- Kein proaktives Morgenbriefing (z.B. 07:30 per Teams) – siehe Ausbauideen in [docs/einrichtung.md](docs/einrichtung.md#ausbauideen).
- Die Bicep-Vorlage wurde nicht gegen ein Azure-Abonnement getestet; vor dem ersten produktiven Deployment `az deployment group what-if` ausführen.
