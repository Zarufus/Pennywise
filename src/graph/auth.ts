import { ConfidentialClientApplication, type Configuration } from "@azure/msal-node";
import { ManagedIdentityCredential } from "@azure/identity";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import type { AppConfig } from "../config.js";
import type { UserIdentity } from "../core/types.js";

export const GRAPH_SCOPES = [
  "https://graph.microsoft.com/User.Read",
  "https://graph.microsoft.com/Mail.ReadWrite",
  "https://graph.microsoft.com/Mail.Send",
  "https://graph.microsoft.com/Calendars.ReadWrite",
  "https://graph.microsoft.com/Tasks.ReadWrite",
  "https://graph.microsoft.com/Files.Read.All",
  "https://graph.microsoft.com/Sites.Read.All",
];

/**
 * On-Behalf-Of: tauscht das Token, mit dem die Web-App unsere API aufruft, gegen ein
 * delegiertes Graph-Token derselben Person. In Azure ohne Client-Secret: die App-Registrierung
 * vertraut der User-Assigned Managed Identity über ein Federated Identity Credential.
 */
export class OboTokenService {
  private readonly cca: ConfidentialClientApplication;

  constructor(cfg: AppConfig) {
    const auth: Configuration["auth"] = {
      clientId: cfg.CLIENT_ID,
      authority: `https://login.microsoftonline.com/${cfg.TENANT_ID}`,
    };
    if (cfg.CLIENT_AUTH_MODE === "secret") {
      auth.clientSecret = cfg.CLIENT_SECRET;
    } else {
      const mi = new ManagedIdentityCredential({ clientId: cfg.MANAGED_IDENTITY_CLIENT_ID! });
      auth.clientAssertion = async () => (await mi.getToken("api://AzureADTokenExchange/.default")).token;
    }
    this.cca = new ConfidentialClientApplication({ auth });
  }

  async graphToken(userAssertion: string): Promise<string> {
    // MSAL cached Tokens intern (pro Assertion), daher kein eigener Cache nötig
    const res = await this.cca.acquireTokenOnBehalfOf({ oboAssertion: userAssertion, scopes: GRAPH_SCOPES });
    if (!res?.accessToken) throw new Error("OBO-Tokenbezug fehlgeschlagen");
    return res.accessToken;
  }
}

/** Validiert Access Tokens der Web-App (Signatur, Aussteller, Zielgruppe, Scope, Gruppe). */
export class ApiTokenValidator {
  private readonly jwks;

  constructor(private readonly cfg: AppConfig) {
    this.jwks = createRemoteJWKSet(new URL(`https://login.microsoftonline.com/${cfg.TENANT_ID}/discovery/v2.0/keys`));
  }

  async validate(token: string): Promise<UserIdentity> {
    const audiences = [this.cfg.API_AUDIENCE ?? `api://${this.cfg.CLIENT_ID}`, this.cfg.CLIENT_ID];
    const { payload } = await jwtVerify(token, this.jwks, {
      issuer: `https://login.microsoftonline.com/${this.cfg.TENANT_ID}/v2.0`,
      audience: audiences,
    });
    const scopes = String(payload.scp ?? "").split(" ");
    if (!scopes.includes("access_as_user")) throw new Error("Scope access_as_user fehlt");
    assertGroup(payload, this.cfg.ALLOWED_GROUP_ID);
    return identityFromClaims(payload);
  }
}

export function identityFromClaims(p: JWTPayload): UserIdentity {
  const oid = String(p.oid ?? "");
  if (!oid) throw new Error("Token ohne oid");
  return { oid, name: p.name as string | undefined, upn: (p.preferred_username ?? p.upn) as string | undefined };
}

/**
 * Optional: Zugriff nur für Mitglieder einer Entra-Gruppe (z.B. «GL-Mitglieder»).
 * Voraussetzung: App-Registrierung liefert den groups-Claim (Token-Konfiguration, «Security groups»,
 * idealerweise «Groups assigned to the application»).
 */
export function assertGroup(p: JWTPayload, groupId?: string) {
  if (!groupId) return;
  const groups = (p.groups as string[] | undefined) ?? [];
  if (!groups.includes(groupId)) throw new Error("Kein Zugriff: Person ist nicht in der berechtigten Gruppe");
}

/** Liest Claims ohne Signaturprüfung – NUR für Tokens, die bereits von einer vertrauenswürdigen Quelle stammen (Bot-Token-Service). */
export function decodeClaimsUnverified(token: string): JWTPayload {
  const part = token.split(".")[1];
  if (!part) throw new Error("Ungültiges Token");
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}
