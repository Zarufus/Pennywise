# Einrichtung und Betrieb

Reihenfolge: 1) App-Registrierung → 2) Sprachmodell → 3) Azure-Ressourcen → 4) Verknüpfungen → 5) Deployment → 6) Teams-App.

## 1. Entra-ID-App-Registrierung «Pennywise»

Eine App-Registrierung (Single Tenant) dient als Bot-Identität, Web-API und OBO-Client.

1. **App-Registrierung anlegen**, unterstützte Kontotypen: *Nur dieses Organisationsverzeichnis*.
2. **Application ID URIs** (Manifest `identifierUris`):
   - `api://<CLIENT_ID>` – für die Web-API
   - `api://botid-<CLIENT_ID>` – für Teams-SSO (muss `webApplicationInfo.resource` im Teams-Manifest entsprechen)
3. **Scope** freigeben: `access_as_user` (Admins und Benutzer). Vorautorisierte Clients für Teams-SSO:
   - `1fec8e78-bce4-4aaf-ab1b-5451cc387264` (Teams Desktop/Mobile)
   - `5e3ce6c0-2b1f-4285-8d4b-75ee78787346` (Teams Web)
4. **Plattformen:**
   - *Single-page application*: `https://<APP_HOST>/` und `http://localhost:5173/`
   - *Web*: `https://token.botframework.com/.auth/web/redirect` (OAuth-Verbindung des Bots)
5. **API-Berechtigungen (delegiert, Microsoft Graph)** – Admin-Zustimmung erteilen:
   `User.Read`, `Mail.ReadWrite`, `Mail.Send`, `Calendars.ReadWrite`, `Tasks.ReadWrite`, `Files.Read.All`, `Sites.Read.All`, `offline_access`, `openid`, `profile`
   > Keine Anwendungsberechtigungen (application permissions) – die Assistentin greift nie tenantweit zu.
6. **Zugriff einschränken:** Unternehmensanwendung → *Eigenschaften* → **Zuweisung erforderlich = Ja**, dann die Gruppe der GL-Mitglieder zuweisen. Damit erhalten nur diese Personen überhaupt ein Token (wirkt für Teams und Web).
   Optional zusätzlich für die Web-API: Token-Konfiguration → *groups*-Claim und `ALLOWED_GROUP_ID` setzen.
7. **Federated Identity Credential** (nach Schritt 3, wenn die Managed Identity existiert):
   Zertifikate & Geheimnisse → *Verbundanmeldeinformationen* → *Managed Identity* → `<namePrefix>-id` auswählen.
   ```bash
   az ad app federated-credential create --id <CLIENT_ID> --parameters '{
     "name": "pennywise-mi",
     "issuer": "https://login.microsoftonline.com/<TENANT_ID>/v2.0",
     "subject": "<managedIdentityPrincipalId>",
     "audiences": ["api://AzureADTokenExchange"]
   }'
   ```
   Lokal kann stattdessen ein kurzlebiges Client-Secret verwendet werden (`CLIENT_AUTH_MODE=secret`) – nie in Azure.

## 2. Sprachmodell

### Claude über Microsoft Foundry (Standard)
1. Im Azure-Portal/Foundry eine Foundry-Ressource anlegen und **Claude Opus 5.5** bereitstellen (Abrechnung über Azure Marketplace). Deployment-Name = `CLAUDE_MODEL` (Standard `claude-opus-5-5`).
2. Optional ein zweites Deployment als Fallback bei Ablehnungen (z.B. `claude-opus-4-8`) und `CLAUDE_FALLBACK_MODEL` setzen.
3. Der Managed Identity die Rolle **Azure AI User** auf der Foundry-Ressource geben:
   ```bash
   az role assignment create --assignee-object-id <managedIdentityPrincipalId> \
     --assignee-principal-type ServicePrincipal --role "Azure AI User" --scope <foundry-resource-id>
   ```
4. Datenschutz klären: Region/Hosting des Deployments (*Hosted on Azure* vs. *Hosted on Anthropic*) und die vertraglichen Bedingungen mit der Rechtsabteilung bzw. dem DSB abstimmen.

### Azure OpenAI (Alternative)
`deployAzureOpenAI=true` und `llmProvider=azure-openai` in den Bicep-Parametern setzen – Account, Deployment (Data Zone) und Rollenzuweisung werden mitbereitgestellt. Oder ein bestehendes Deployment via `AZURE_OPENAI_ENDPOINT`/`AZURE_OPENAI_DEPLOYMENT` verwenden.

Umschalten zwischen den Modellen: App Setting `LLM_PROVIDER` ändern, App neu starten.

## 3. Azure-Ressourcen

```bash
az group create -n rg-pennywise-prod -l switzerlandnorth
az deployment group what-if -g rg-pennywise-prod -f infra/main.bicep -p infra/main.parameters.json
az deployment group create  -g rg-pennywise-prod -f infra/main.bicep -p infra/main.parameters.json
```

Erstellt: App Service (Linux, Node 22), User-Assigned Managed Identity, Azure Bot inkl. Teams-Kanal, Key Vault, Log Analytics, Application Insights, optional Azure OpenAI.

## 4. OAuth-Verbindung des Azure Bot (Teams-SSO)

Azure Bot → *Konfiguration* → *OAuth-Verbindungseinstellungen hinzufügen*:

| Feld | Wert |
|---|---|
| Name | `graph` (= `BOT_OAUTH_CONNECTION_NAME`) |
| Dienstanbieter | *Azure Active Directory v2* (bzw. *… with Federated Credentials*, falls verfügbar) |
| Client-ID / Mandant | `<CLIENT_ID>` / `<TENANT_ID>` |
| Token Exchange URL | `api://botid-<CLIENT_ID>` |
| Bereiche | `User.Read Mail.ReadWrite Mail.Send Calendars.ReadWrite Tasks.ReadWrite Files.Read.All Sites.Read.All offline_access openid profile` |

Mit *Verbindung testen* prüfen.

## 5. Deployment der Anwendung

```bash
npm ci && npm test && npm run build
npm ci --omit=dev
zip -r app.zip dist node_modules package.json
az webapp deploy -g rg-pennywise-prod -n <webAppName> --src-path app.zip --type zip
```

Empfehlung für die Produktion: GitHub Actions mit OIDC-Anmeldung (Federated Credential) statt manueller Deployments; die CI-Pipeline unter `.github/workflows/ci.yml` baut und testet bereits.

## 6. Teams-App

```bash
CLIENT_ID=<CLIENT_ID> APP_HOST=<webAppHost> COMPANY_NAME="v.FISCHER INVESTAS" npm run package:teams
```

`appPackage/build/pennywise-teams.zip` im Teams Admin Center hochladen und per **App-Setup-Richtlinie** nur der GL-Gruppe zur Verfügung stellen (oder anheften). Eigene Icons: `appPackage/color.png` (192×192) und `outline.png` (32×32, weiss/transparent) ablegen.

## Betrieb

- **Health-Check:** `GET /health`
- **Audit:** Log Analytics → `AppServiceConsoleLogs | where ResultDescription has '"audit":true'`
  Beispiel: Nutzung pro Werkzeug, bestätigte Versände, Fehlerraten.
- **Kosten:** Token-Verbrauch pro Anfrage steht im Audit-Ereignis `type=chat` (`inputTokens`, `outputTokens`). Systemprompt und Werkzeugdefinitionen werden bei Claude gecacht.
- **Konfiguration** (Auswahl): `CLAUDE_EFFORT` (low/medium/high – Qualität vs. Latenz/Kosten), `MAX_TOOL_ITERATIONS`, `CONVERSATION_TTL_MINUTES`.

## Ausbauideen

1. **Proaktives Morgenbriefing** (z.B. werktags 07:30 per Teams-Nachricht) – Azure Functions Timer + proaktive Bot-Nachricht; benötigt gespeicherte Konversationsreferenzen und Offline-Token (Datenschutzabklärung).
2. **Delegation an menschliche Assistenz:** Zugriff auf freigegebene Postfächer/Kalender (`/users/{id}/…`) für Direktionsassistenzen.
3. **Persistenter Zustand** (Redis/Cosmos DB) für mehrere Instanzen und Neustarts.
4. **Streaming** der Antworten in Teams und Web.
5. **M365-Copilot-Integration:** denselben Agenten als Custom Engine Agent in Microsoft 365 Copilot bereitstellen.
6. **Teams-Besprechungen:** Transkript-Zusammenfassungen und Pendenzenlisten nach Meetings (`OnlineMeetingTranscript.Read.All`, separate Freigabe).
