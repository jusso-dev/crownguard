import { assertImportBytes, assertImportRows, assertImportText, stripBom } from "./limits";
import { aiAppCategories, type AiAppCategory, type AiKind, type KnownAiApp, type OAuthScope } from "../content/schema";
import { newUseCase } from "../engine/aiRegister";
import type { AiDataKind } from "../format/aiOptions";
import type { AiUseCase } from "../format/schema";
import { parseCsv, readTable, yesNo } from "./csv";

/**
 * Shadow AI discovery: read an app consent inventory the user exports themselves (Microsoft Graph PowerShell or the
 * Google Admin console) and turn it into a list of apps, classified offline against `content/ai-register/known-ai-apps.yaml`.
 *
 * Privacy: the exports name the people who granted consent. This module counts them and drops them. Nothing it
 * returns carries a user principal name or an email address, so none can end up in a saved assessment.
 */

/** Which platform's export a file came from. */
type ConsentSource = "microsoft" | "google";

/** How the app got its access. Admin consent covers the whole tenant; user consent is one person at a time. */
type ConsentType = "admin" | "user" | "both";

/** One app found in a consent export, with counts instead of people. */
export interface FoundApp {
  /** The app's client (application) id. Not personal; used for matching and never written to the assessment. */
  clientId: string;
  /** Display name from the service principal (Microsoft) or the log (Google), falling back to the client id. */
  name: string;
  /** Publisher as the platform records it. */
  publisher?: string;
  /** Microsoft only: the app owner organisation id from the service principal. */
  ownerOrgId?: string;
  consent: ConsentType;
  /** How many distinct people granted it. Counted from the export; the people themselves are dropped. */
  users: number;
  /** Google only: the export said this grant was made by or through an AI agent. */
  byAgent?: boolean;
  /** Permission scopes as the platform writes them. */
  scopes: string[];
  /** Scopes in plain English. */
  scopeSummary: string[];
  /** Holds mail, files, calendar or meeting content, whatever the app is. */
  highReach: boolean;
  /** Data kinds these scopes reach, for "Data it handles" on a register entry. */
  data: AiDataKind[];
  /** AI classification from the curated list, when the app matches one. */
  category?: AiAppCategory;
  /** What matched: a client id or a name pattern. */
  matchedBy?: string;
}

/** What one export holds, ready for the panel. Carries counts and app details, never user identities. */
export interface FoundInventory {
  source: ConsentSource;
  /** What the file was, for the panel heading. */
  label: string;
  apps: FoundApp[];
  /** Consent rows in the file. Counted. */
  grants: number;
  /** Distinct people who granted consent across the file. Counted; never named. */
  users: number;
  /** Google only: the export carried the "By an agent" column. */
  agentColumn?: boolean;
  /** Non-fatal problems worth telling the user. */
  warnings: string[];
}

/** What a register entry says found it. */
const importLabels: Record<ConsentSource, string> = {
  microsoft: "Microsoft consent inventory import",
  google: "Google OAuth log import",
};

/** Short form of an OAuth scope: the last path segment of a URL, otherwise the token as written. */
const shortScope = (token: string) => {
  const t = token.trim();
  if (!t.includes("/")) return t;
  return t.split("/").filter(Boolean).at(-1) ?? t;
};

/**
 * Classify one app against the curated list, offline. Client ids win over names; entries are checked in file order,
 * so a more specific entry (Copilot Studio) is listed before a broader one (Copilot).
 */
function classifyApp(name: string, clientId: string, known: KnownAiApp[]): { app: KnownAiApp; matchedBy: string } | undefined {
  const id = clientId.trim().toLowerCase();
  if (id) {
    const byId = known.find((a) => a.clientIds.some((c) => c.trim().toLowerCase() === id));
    if (byId) return { app: byId, matchedBy: `client id ${clientId}` };
  }
  const lower = name.toLowerCase();
  for (const a of known) {
    const pattern = a.namePatterns.find((p) => lower.includes(p.trim().toLowerCase()));
    if (pattern) return { app: a, matchedBy: `the name matches ${a.name} (${pattern})` };
  }
  return undefined;
}

/**
 * Scopes in plain English, from `content/ai-register/oauth-scopes.yaml`: one line per distinct meaning, with
 * unrecognised scopes listed by name so nothing is hidden.
 */
function summariseScopes(tokens: string[], table: OAuthScope[], source: ConsentSource): { lines: string[]; highReach: boolean; data: AiDataKind[] } {
  const lines: string[] = [];
  const data = new Set<AiDataKind>();
  const seenUnknown = new Set<string>();
  let highReach = false;
  for (const raw of tokens) {
    const token = shortScope(raw);
    if (!token) continue;
    const lower = token.toLowerCase();
    const entry =
      table.find((s) => s.provider === source && s.scope.toLowerCase() === lower) ??
      table.find((s) => s.scope.toLowerCase() === lower);
    if (entry) {
      if (!lines.includes(entry.summary)) lines.push(entry.summary);
      highReach = highReach || entry.highReach;
      for (const d of entry.data) data.add(d);
    } else if (!seenUnknown.has(lower)) {
      seenUnknown.add(lower);
      if (seenUnknown.size <= 5) lines.push(`Other permission: ${token}`);
    }
  }
  const extra = seenUnknown.size - 5;
  if (extra > 0) lines.push(`${extra} more permission${extra === 1 ? "" : "s"} crownguard has no plain-English name for`);
  if (lines.length && data.size === 0) data.add("unknown");
  return { lines, highReach, data: [...data].sort() };
}

/** Group for the panel: known AI first, then anything high-reach, then the rest. Most-granted first in each. */
export function groupApps(apps: FoundApp[]): { known: FoundApp[]; highReach: FoundApp[]; other: FoundApp[] } {
  const byReach = (a: FoundApp, b: FoundApp) => b.users - a.users || a.name.localeCompare(b.name);
  return {
    known: apps.filter((a) => a.category).sort(byReach),
    highReach: apps.filter((a) => !a.category && a.highReach).sort(byReach),
    other: apps.filter((a) => !a.category && !a.highReach).sort(byReach),
  };
}

/** "3 users", "1 user", or "everyone (admin consent)". Counts only; the export's names never survive the parse. */
function userCountText(app: FoundApp): string {
  if (app.consent !== "user" && app.users === 0) return "everyone (admin consent)";
  return `${app.users} user${app.users === 1 ? "" : "s"}`;
}

/** "Admin consent for everyone in the tenant", "User consent from 3 users", or the mix of both. */
export function consentText(app: FoundApp): string {
  const admin = "Admin consent for everyone in the tenant";
  const user = `User consent from ${userCountText(app)}`;
  return app.consent === "both" ? `${admin}, and ${user.toLowerCase()}` : app.consent === "admin" ? admin : user;
}

export const categoryLabel = (category: AiAppCategory) => aiAppCategories[category];

/** What one app looks like while a file is being read. User principal ids are counted here and never leave it. */
interface MutableApp {
  clientId: string;
  name?: string;
  publisher?: string;
  ownerOrgId?: string;
  admin: boolean;
  user: boolean;
  byAgent: boolean;
  scopes: Set<string>;
  /** Counted and dropped: only the size of this ever leaves the parse. */
  principals: Set<string>;
}

/**
 * The tenant id Microsoft's own first-party apps record as their `appOwnerOrganizationId` (Microsoft Services). A
 * service principal with it is Microsoft's, so the app shows Microsoft as publisher even with none recorded.
 */
const MICROSOFT_SERVICES_TENANT = "f8cdef31-a31e-4b4a-93e4-5f571e91255a";

const newApp = (clientId: string): MutableApp => ({ clientId, admin: false, user: false, byAgent: false, scopes: new Set(), principals: new Set() });

/** What a reader counted, before the apps are classified. */
interface Counted extends Omit<FoundInventory, "apps" | "users"> {
  byApp: Map<string, MutableApp>;
  people: Set<string>;
}

/** Turn the counted apps into the inventory the panel shows, classifying and summarising each one. */
function assemble({ byApp, people, ...inventory }: Counted, known: KnownAiApp[], scopes: OAuthScope[]): FoundInventory {
  const apps = [...byApp.values()].map((a): FoundApp => {
    const name = a.name ?? a.clientId;
    const match = classifyApp(name, a.clientId, known);
    const summary = summariseScopes([...a.scopes], scopes, inventory.source);
    return {
      clientId: a.clientId,
      name,
      publisher: a.publisher,
      ownerOrgId: a.ownerOrgId,
      consent: a.admin && a.user ? "both" : a.admin ? "admin" : "user",
      users: a.principals.size,
      byAgent: inventory.agentColumn ? a.byAgent : undefined,
      scopes: [...a.scopes].sort(),
      scopeSummary: summary.lines,
      highReach: summary.highReach,
      data: summary.data,
      category: match?.app.category,
      matchedBy: match?.matchedBy,
    };
  });
  return { ...inventory, apps, users: people.size };
}

type JsonObject = Record<string, unknown>;
const lowerKeys = (o: JsonObject): JsonObject => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.toLowerCase(), v]));
const asString = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "");

/** A consent grant from `Get-MgOauth2PermissionGrant`; any other row collected is a service principal. */
const isGrant = (o: JsonObject) =>
  Object.hasOwn(o, "consenttype") || (Object.hasOwn(o, "clientid") && (Object.hasOwn(o, "scope") || Object.hasOwn(o, "principalid")));

/**
 * Collect the grant and service principal rows out of whatever wrapper the file has: a bare array, `{"value": [...]}`
 * (both PowerShell emits depending on version), or an object with several arrays in it.
 */
function collectItems(value: unknown, rows: JsonObject[], depth = 0): void {
  if (depth > 8) return;
  if (Array.isArray(value)) {
    for (const v of value) collectItems(v, rows, depth + 1);
    return;
  }
  if (!value || typeof value !== "object") return;
  const o = lowerKeys(value as JsonObject);
  if (isGrant(o) || Object.hasOwn(o, "appid") || Object.hasOwn(o, "displayname") || Object.hasOwn(o, "appownerorganizationid")) {
    assertImportRows(rows.length + 1, undefined, "Microsoft consent export");
    rows.push(o);
    return;
  }
  for (const v of Object.values(o)) collectItems(v, rows, depth + 1);
}

/**
 * Read a Microsoft consent inventory: the JSON from `Get-MgOauth2PermissionGrant -All | ConvertTo-Json -Depth 5` and
 * `Get-MgServicePrincipal -All | ConvertTo-Json -Depth 5`, saved as one file or picked together. Grants carry the
 * client id, consent type (`AllPrincipals` or `Principal`), scopes and the consenting user; the service principals
 * name the app and its publisher. The users are counted and dropped.
 */
export function readGraphConsent(text: string | string[], known: KnownAiApp[], scopes: OAuthScope[]): FoundInventory {
  const files = Array.isArray(text) ? text : [text];
  let bytes = 0;
  for (const file of files) {
    bytes += assertImportText(file, "consent export selection");
    assertImportBytes(bytes, "consent export selection");
  }
  const rows: JsonObject[] = [];
  for (const file of files) {
    let json: unknown;
    try {
      json = JSON.parse(stripBom(file));
    } catch {
      throw new Error("this isn't a Microsoft consent export: it isn't JSON. Look for the Get-MgOauth2PermissionGrant and Get-MgServicePrincipal output");
    }
    collectItems(json, rows);
  }
  const grants = rows.filter(isGrant);
  const sps = rows.filter((o) => !isGrant(o));
  if (!grants.length && !sps.length)
    throw new Error("this isn't a Microsoft consent export: no OAuth2 permission grants or service principals in it. Look for the Get-MgOauth2PermissionGrant and Get-MgServicePrincipal output");
  if (!grants.length)
    throw new Error("this export has service principals but no consent grants. Pick the Get-MgOauth2PermissionGrant export too (both files can be selected together)");

  const byApp = new Map<string, MutableApp>();
  const people = new Set<string>();
  let validGrants = 0;
  for (const g of grants) {
    const clientId = asString(g.clientid).trim();
    if (!clientId) continue;
    validGrants++;
    const key = clientId.toLowerCase();
    const app = byApp.get(key) ?? newApp(clientId);
    byApp.set(key, app);
    if (/^allprincipals$/i.test(asString(g.consenttype).trim())) app.admin = true;
    else app.user = true;
    for (const t of asString(g.scope).split(/[\s,]+/)) if (t.trim()) app.scopes.add(shortScope(t));
    const principal = asString(g.principalid).trim();
    if (principal) {
      app.principals.add(principal);
      people.add(principal);
    }
  }
  if (!validGrants)
    throw new Error("this Microsoft consent export has no consent grants with a clientId");

  const named = new Set<MutableApp>();
  for (const sp of sps) {
    // Real Microsoft Graph `oAuth2PermissionGrant.clientId` is the ServicePrincipal object `id`, not `appId`.
    // Match `sp.id` first, falling back to `sp.appId` for exports already keyed by application id.
    const spIdKey = asString(sp.id).trim().toLowerCase();
    const spAppId = asString(sp.appid).trim();
    const spAppIdKey = spAppId.toLowerCase();
    const app = (spIdKey ? byApp.get(spIdKey) : undefined) ?? (spAppIdKey ? byApp.get(spAppIdKey) : undefined);
    if (!app) continue;
    named.add(app);
    if (spAppId) app.clientId = spAppId;
    const displayName = asString(sp.displayname).trim();
    const verified =
      sp.verifiedpublisher && typeof sp.verifiedpublisher === "object" && !Array.isArray(sp.verifiedpublisher)
        ? lowerKeys(sp.verifiedpublisher as JsonObject)
        : {};
    const publisher = asString(verified.displayname).trim() || asString(sp.publishername).trim();
    const ownerOrgId = asString(sp.appownerorganizationid).trim();
    if (displayName) app.name = displayName;
    if (publisher) app.publisher = publisher;
    if (ownerOrgId) {
      app.ownerOrgId = ownerOrgId;
      if (ownerOrgId.toLowerCase() === MICROSOFT_SERVICES_TENANT && !app.publisher) app.publisher = "Microsoft";
    }
  }
  const unnamed = [...byApp.values()].filter((a) => !named.has(a)).length;
  const warnings: string[] = [];
  if (unnamed)
    warnings.push(
      `${unnamed} ${unnamed === 1 ? "app has" : "apps have"} no matching service principal entry, so ${unnamed === 1 ? "it shows" : "they show"} the app id instead of a name. Pick the Get-MgServicePrincipal export alongside the grants export to name them.`,
    );

  return assemble({ source: "microsoft", label: "Microsoft consent export", byApp, people, grants: validGrants, warnings }, known, scopes);
}

/** Google's CSV column names, mapped to what crownguard calls them. */
const googleColumns = {
  name: ["APPLICATION NAME", "APP NAME"],
  id: ["APPLICATION ID", "CLIENT ID", "OAUTH CLIENT ID"],
  scope: ["SCOPE", "SCOPES", "PERMISSION SCOPE"],
  event: ["EVENT", "EVENT NAME", "EVENT DESCRIPTION"],
  user: ["USER", "USER ID", "USER EMAIL", "USER PRINCIPAL NAME"],
  byAgent: ["BY AN AGENT"],
};

/**
 * Read the CSV the Google Admin console exports from Reporting > Audit and investigation > OAuth log events. The
 * header can sit below preamble lines, and the newer "By an agent" column is picked up where present. User names and
 * emails are counted and dropped here.
 */
export function readGoogleConsent(text: string, known: KnownAiApp[], scopes: OAuthScope[]): FoundInventory {
  assertImportText(text, "Google consent export");
  const src = stripBom(text);
  if (!src.trim()) throw new Error("this isn't a Google OAuth log export: the file is empty");
  const lines = src.split(/\r\n|\r|\n/);
  // The header can sit below preamble lines, and the preamble can carry punctuation (a ";" throws the delimiter
  // sniffing off) or mention column names in prose, so parse candidate lines to find the actual header row first.
  let headerAt = -1;
  for (let r = 0; r < Math.min(lines.length, 50); r++) {
    const line = lines[r];
    if (!line.trim()) continue;
    const { found } = readTable(parseCsv(line, { stopAfter: 1, label: "Google consent export" }), googleColumns);
    if (found.has("name") && (found.has("scope") || found.has("event"))) {
      headerAt = r;
      break;
    }
  }
  if (headerAt < 0)
    throw new Error("this isn't a Google OAuth log export: no header row with an Application name column. Export from Reporting > Audit and investigation > OAuth log events");

  const { found, records } = readTable(parseCsv(lines.slice(headerAt).join("\n"), { label: "Google consent export" }), googleColumns);
  const agentColumn = found.has("byAgent");

  const byApp = new Map<string, MutableApp>();
  const people = new Set<string>();
  let grants = 0;
  for (const row of records) {
    const event = row.event.trim();
    if (/revok|remov|delet|block/i.test(event)) continue;
    const name = row.name.trim();
    const clientId = row.id.trim();
    if (!name && !clientId) continue;
    grants++;
    const key = (clientId || name).toLowerCase();
    const app = byApp.get(key) ?? newApp(clientId || name);
    byApp.set(key, app);
    if (name) app.name = name;
    // An administrator granting for the whole domain is logged as an admin or domain-wide event; anything else is one
    // user consenting for themselves.
    if (/admin|domain/i.test(event)) app.admin = true;
    else app.user = true;
    for (const t of row.scope.split(/[\s,]+/)) if (t.trim()) app.scopes.add(shortScope(t));
    const user = row.user.trim();
    if (user) {
      app.principals.add(user);
      people.add(user);
    }
    // An unfamiliar value in the column is read as yes: a grant possibly made by an agent is worth a look.
    if (yesNo(row.byAgent) !== false) app.byAgent = true;
  }
  if (!byApp.size) throw new Error("this Google OAuth log export has no grant rows in it");

  const warnings: string[] = [];
  if (!agentColumn) warnings.push(`This export has no "By an agent" column. Add that attribute to the OAuth log events report to see which grants an AI agent made.`);
  return assemble({ source: "google", label: "Google OAuth log export", byApp, people, grants, warnings, agentColumn }, known, scopes);
}

/** Parse one or two Microsoft Graph JSON exports, or one Google OAuth log CSV export, into a classified inventory. */
export function readConsentExport(texts: string[], known: KnownAiApp[], scopes: OAuthScope[]): FoundInventory {
  if (!texts.length) throw new Error("choose at least one consent export file");
  let bytes = 0;
  for (const file of texts) {
    bytes += assertImportText(file, "consent export selection");
    assertImportBytes(bytes, "consent export selection");
  }
  const sniffed = texts.map(stripBom);
  if (sniffed.some((t) => !t.trim())) {
    throw new Error("this consent export file is empty");
  }
  const json = sniffed.every((t) => /^\s*[[{]/.test(t));
  const csv = sniffed.length === 1 && /^\s*[^[{]/.test(sniffed[0]);
  if (!json && !csv) {
    throw new Error("pick either the Microsoft Graph export (one or two JSON files) or the Google OAuth log export (one CSV file)");
  }
  const result = json ? readGraphConsent(texts, known, scopes) : readGoogleConsent(texts[0], known, scopes);
  if (!result.apps.length) throw new Error("no apps with consent grants were found in that file");
  return result;
}

/** What a register entry created from the panel carries. Never a readiness answer, never a user identity. */
export function importedUseCase(kind: AiKind, id: string, app: FoundApp, source: ConsentSource): AiUseCase {
  const who =
    app.consent === "user"
      ? `${userCountText(app)} granted it, one person at a time`
      : app.consent === "both"
        ? `an admin granted it for everyone, and ${userCountText(app)} also granted it individually`
        : "an admin granted it for everyone in the tenant";
  const description = `Found by the ${importLabels[source]}. Publisher: ${app.publisher ?? "not recorded in the export"}. ${who.charAt(0).toUpperCase()}${who.slice(1)}. It holds: ${app.scopeSummary.join("; ") || "no permissions crownguard could name"}.`;
  return {
    ...newUseCase(kind, id),
    name: app.name.slice(0, 200),
    product: app.name.slice(0, 200),
    access: app.consent === "user" ? "delegated" : "org-wide",
    data: [...app.data],
    description: description.slice(0, 4000),
    foundBy: importLabels[source],
    answers: {},
    notes: {},
  };
}
