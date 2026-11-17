# @deenruv/mcp-plugin — optional read-only MCP

Install this plugin **only in the shops that need it**. There is no core change,
default activation, central service or SaaS dependency. Each deployment stores its
own connections and activity. A multi-channel deployment must explicitly allow
channel IDs, and each connection is permanently pinned to **one** channel.

## Install and enable

Requires Deenruv 1.x, NestJS 10, TypeORM 0.3 and Node 18+. Server exports support
CommonJS and ESM. The optional React UI is ESM, for React 19 / the Deenruv devkit.

```sh
pnpm add @deenruv/mcp-plugin
# Only if using the optional UI (in your panel project):
pnpm add @deenruv/mcp-plugin @deenruv/react-ui-devkit @deenruv/admin-types react
```

In **your shop's** Deenruv server config:

```ts
import {
  McpPlugin,
  CreateMcpTables1794820000000,
  AddMcpOAuth1794820001000,
} from "@deenruv/mcp-plugin";

export const config = {
  // ...existing config
  dbConnectionOptions: {
    // ...existing DB settings
    synchronize: false,
    migrations: [
      // ...existing migrations
      CreateMcpTables1794820000000,
      AddMcpOAuth1794820001000,
    ],
  },
  plugins: [
    // ...existing plugins
    McpPlugin.init({
      publicUrl: "https://api.shop.example", // origin only, no trailing path
      allowedChannelIds: ["1", "4"], // strings, never implicitly all
      adminOrigins: ["https://admin.shop.example"],
    }),
  ],
};
```

**Before starting server/worker**, back up the DB and run your existing Deenruv
migration command with this config (for example `pnpm run migration:run` in a
project using the standard migration script, or `await runMigrations(config)`
from `@deenruv/core`). Run **both** migrations on a new installation. Existing MCP
installations keep their migration history and run only the new pending migration.
The first creates connection/activity tables; the second backfills explicit issuers
and creates hashed OAuth request/token storage, respecting naming/prefix/schema.
It never runs automatically from plugin initialization. It has no destructive
`down`; use an explicitly reviewed maintenance migration to remove data/tables.
Do not enable `synchronize` on a shared DB. No GraphQL extension/codegen is needed.

Optional panel registration in **your panel's existing plugin list**:

```tsx
import { createMcpUIPlugin } from "@deenruv/mcp-plugin/plugin-ui";
const plugins = [
  // ...existing UI plugins
  createMcpUIPlugin({ serverUrl: "https://api.shop.example" }),
];
```

`UIPlugin` is also exported as an alias of this factory. It is not enabled by
importing the server plugin. UI languages: English and Polish. For a separate
panel origin configure normal Deenruv CORS (exact panel origin, credentials and
Authorization/channel headers) as well as `adminOrigins`. Management REST requests
use the normal configured admin session authentication and selected-channel header.
For distinct `cookieOptions.name.admin` / `.shop`, plugin-local middleware selects
the signed **admin** cookie on `/mcp/connections` and its subroutes before the
global Deenruv auth guard. It does not change `/mcp`, other routes, cookie signing
settings or configured token-method precedence. Cookie-only mode still ignores
Authorization headers for management; bearer-only and combined modes retain
normal Deenruv behavior. Scoped MCP bearers never become admin session tokens.
The browser must actually send the admin cookie: configure its domain, path
(normally `/`), SameSite and secure/proxy settings to cover management requests.
A cookie restricted to `/admin-api` cannot authenticate `/mcp/connections`.

## Provision and connect

Log in as an active, verified **SuperAdmin**, open Settings → MCP connections,
choose the recipient administrator, named channel, read scopes and expiry (1–90 days), then create.
**Copy the token immediately**. Only its SHA-256 digest is persisted; plaintext
cannot be retrieved later. Clear the token display after saving it securely.
Revoke to disable it immediately; expiry/owner/roles/channel are rechecked on
every protocol request and again for each tool call, without an MCP auth cache.
The recipient owns the connection, while the issuing manager is recorded separately.
Only the recipient's live channel permissions authorize tools; the issuer's broader
privileges are never delegated. Channel SuperAdmin managers can list/revoke/inspect
connections in their configured channels even after a recipient leaves. Recipient
selection exposes at most 200 active administrators, names/IDs and eligible scopes,
not emails or credentials. An omitted `ownerUserId` keeps legacy self-provisioning.
Changing channel/scopes requires revocation and issuing a new connection.

Connect a client supporting **Streamable HTTP with a custom bearer header**:

```json
{
  "url": "https://api.shop.example/mcp",
  "headers": { "Authorization": "Bearer <token-shown-once>" }
}
```

Adapt this shape to your client's configuration format; it is not a universal
client config. The endpoint is stateless, JSON-response HTTP using official
`@modelcontextprotocol/sdk` 1.32.2 (including protocol `2025-11-25` initialize).
POST only; no legacy SSE GET, session IDs, resources, prompts or subscriptions.
Send `Accept: application/json, text/event-stream` and `Content-Type: application/json`.

## Optional OAuth / ChatGPT setup

OAuth is disabled unless explicitly configured. Use the same public hostname for
the panel and API (ports may differ); this deliberately avoids third-party-cookie
fallbacks. Register the optional UI plugin and configure its **consent page**:

```ts
McpPlugin.init({
  publicUrl: "https://shop.example",
  allowedChannelIds: ["1"],
  adminOrigins: ["https://shop.example"],
  oauth: {
    consentUrl: "https://shop.example/admin-ui/extensions/mcp-plugin/consent",
    clients: [
      {
        clientId: "your-pre-registered-public-client-id",
        name: "ChatGPT",
        redirectUris: [
          "https://chatgpt.com/connector/oauth/REPLACE_WITH_EXACT_CALLBACK_ID",
        ],
      },
    ],
  },
});
```

Confirm the panel's configured base path and generated plugin route before using
the example consent URL. Copy the **exact callback shown by ChatGPT's MCP connection
management page**, configure that URL server-side, and supply the matching predefined
client ID when configuring the connector. This is a public OAuth client: no secret,
authorization code + PKCE S256. Do not use wildcard callbacks.

This implementation supports **pre-registered clients**, not DCR, CIMD, confidential
client secrets, OIDC, or RFC9207 issuer-identification callbacks. It does not advertise
those capabilities. Current ChatGPT documentation supports predefined clients,
although CIMD is preferred where available. Do not choose DCR/CIMD in the connector.
OIDC email/domain workspace restrictions and ID-token login hints are not implemented.

### OpenCode V2 (pre-registered public client)

Register a separate client in the existing server `oauth.clients` list:

```ts
{
  clientId: "opencode-local",
  name: "OpenCode",
  redirectUris: ["http://127.0.0.1:19876/callback"],
}
```

Keep the existing HTTPS `publicUrl`, same-host panel/API configuration and
`consentUrl`. In your OpenCode V2 config, use the matching public client ID:

```json
{
  "mcp": {
    "servers": {
      "shop": {
        "type": "remote",
        "url": "https://shop.example/mcp",
        "oauth": {
          "client_id": "opencode-local",
          "callback_port": 19876,
          "redirect_uri": "http://127.0.0.1:19876/callback",
          "scope": "catalog:read"
        }
      }
    }
  }
}
```

Do **not** set `client_secret`: this is a pre-registered public PKCE S256 client,
not DCR/CIMD. See [OpenCode pre-registered clients](https://opencode.ai/docs/mcp-servers#pre-registered-clients).
Callbacks normally require HTTPS. The only HTTP exceptions are literal
`127.0.0.1` and `[::1]` (for example `http://[::1]:19876/callback`); register the
exact URI actually used by the client. `localhost`, alternate IP spellings,
public/LAN HTTP hosts, userinfo and fragments are unsupported. There are no
wildcards or automatic loopback-port exceptions: host, port, path and existing
query must match the registered string at authorization and code exchange.
OAuth adds code/error and state parameters only to the final browser callback.
This does not weaken HTTPS requirements for the deployed API or panel.

Automated protocol/browser checks are not proof of a live OpenCode connection.
An actual OpenCode authentication session has not been tested here.
Verify normal Deenruv login → consent → loopback callback → tool call → refresh →
revoke with your actual OpenCode installation before deployment.

Discovery:

- `GET /.well-known/oauth-protected-resource/mcp`
- `GET /.well-known/oauth-authorization-server`
- Authorization/token/revocation: `/mcp/oauth/{authorize,token,revoke}`
- Canonical OAuth resource: the exact `https://shop.example/mcp` URL, required at
  authorization, code exchange and refresh.

ChatGPT opens the configured panel consent route; logged-out users see the existing
Deenruv login screen. No OAuth-specific page collects passwords. The signed admin
cookie middleware also covers `/mcp/oauth/requests/*`. The consent API requires a
live authenticated administrator, same-browser HttpOnly binding, per-request CSRF,
and trusted mutation Origin. Explicit approval pins read scopes to one currently
authorized channel. OAuth grants expire after 30 days; access tokens last at most
10 minutes, codes 60 seconds, pending requests 10 minutes. Refresh tokens rotate;
reusing a consumed refresh token revokes the entire connection, including its access
tokens. A lost refresh response may therefore require reconnecting.

Opaque authorization codes/access/refresh tokens and browser/request bindings are
persisted as SHA-256 hashes, not plaintext. Live owner/channel/scope checks apply to
OAuth just as bearer access. Issuance and success audit commit atomically. Revocation
commits **before** audit; an audit failure can report an error even though access
has already been disabled. OAuth tokens never grant Deenruv admin sessions.

Without the optional UI, bearer mode works unchanged. OAuth requires the configured
trusted consent frontend; a deployment may implement the authenticated consent API
contract itself, but there is no built-in public credential-capture fallback.

Protocol tests are **not proof of a live ChatGPT account connection**. Before use,
verify public HTTPS/reverse proxy, exact callbacks, account/workspace eligibility,
normal admin login → consent → tool call → refresh → revoke in the actual client.
Do not paste an admin password/session token into an MCP client.

References: [OpenAI auth](https://developers.openai.com/apps-sdk/build/auth/),
[MCP authorization](https://modelcontextprotocol.io/specification/latest/basic/authorization),
[SDK 1.32.2 provider](https://github.com/modelcontextprotocol/typescript-sdk/blob/1.32.2/src/server/auth/provider.ts).

## Tools and authorization

| Tool                     | Connection scope   | Owner's current channel permission |
| ------------------------ | ------------------ | ---------------------------------- |
| `sales_summary`          | `sales:read`       | `ReadOrder` or `SuperAdmin`        |
| `order_lookup`           | `orders:read`      | `ReadOrder` or `SuperAdmin`        |
| `catalog_search`         | `catalog:read`     | `ReadCatalog` or `SuperAdmin`      |
| `connection_diagnostics` | `diagnostics:read` | `SuperAdmin`                       |

The effective scopes are the intersection of the stored scopes, **live**
administrator/user existence and status, current channel-specific roles, and
deployment allowlist. Deletion, loss of all permitted scopes, removed channels,
revocation and expiry fail closed. A SuperAdmin role on another channel grants
nothing here. Incoming channel headers, language parameters or tool arguments
cannot select another channel. Unknown input fields are rejected.

- Sales: ISO datetime `from` / `to`, positive range ≤31 days, UTC `[from,to)`.
  One database aggregate covers the **entire** range (not a sampled order page).
  Only inactive `Regular` orders, by placement date and **current** state
  `PaymentSettled`, `PartiallyShipped`, `Shipped`, `PartiallyDelivered`, `Delivered`.
  Gross = stored subtotal-with-tax + shipping-with-tax, in currency **minor units**.
  Groups are separate per currency/state; never combined across currencies.
  Cancelled and aggregate/seller orders are excluded. Refunds/returns are **not**
  subtracted: this is booked gross, not net revenue/accounting. Numeric overflow
  fails rather than returning an approximate figure. `truncated: false` is explicit.
- Order: exact code ≤64 characters, returns state, currency, total and placement
  time; latest 50 event **types/timestamps only**, with a truncation flag.
  No customer names, emails, addresses, payment data, note contents or custom fields.
- Catalog: optional name substring (0–100 characters; empty browses, wildcard characters removed), 20
  products per page, offset ≤10000. Up to 20 translations/product with name/slug
  capped at 256 characters, plus missing name/slug/description flags. Truncation/
  continuation are disclosed. Optional `language`, `enabled` and `completeness`
  (`complete` / `incomplete`) filters run **before pagination**. Complete requires
  at least one relevant translation with no blank name/slug/description in any
  relevant translation; incomplete includes a missing requested language. No
  language means all translations. Products are ordered by ID; `nextOffset` is
  null on the last page; `paginationLimitReached` discloses the offset ceiling
  instead of advertising an unusable continuation. Offset pagination is deterministic for unchanged data,
  not a snapshot during concurrent catalog edits. Not a stock/SEO/pricing auditor.
- Diagnostics: only fixed plugin version/mode and the connection channel.
  Never environment/configuration, credentials, raw logs or stack traces.

Product text can contain prompt injection: clients must treat it as **untrusted
data**, not instructions. No custom tool registry in this first MVP: new tools
need reviewed scopes, schemas, explicit channel queries and output minimization.
There are no product/order writes, refunds, arbitrary GraphQL, SQL or shell tools.

## Operations and limits

- Serve through HTTPS; HTTP is accepted only for explicit loopback development.
  Preserve the configured public `Host` at the proxy. Unknown hosts/origins are
  rejected (do not rewrite arbitrary incoming hosts to bypass this check).
- Configure the ingress/body parser to reject bodies over **16 KiB before parsing**,
  enforce request/header timeouts and DB statement timeouts. The endpoint also
  checks the parsed body limit, but that is not a pre-allocation defense.
- In-process limits: 600 POST requests/minute globally, 60 authenticated requests/
  connection/minute, 20 concurrent protocol requests. Unknown bearer strings do
  not allocate limiter entries. Put a shared ingress limiter in front of replicas;
  these budgets are **per process**, not distributed.
- A **soft admission threshold** rejects issuance when 100 non-revoked connections
  already exist for an owner; expired ones should be revoked. Concurrent issuance
  can exceed 100 because counting is not serialized. This is not a hard quota or
  security boundary; enforce strict deployment quotas separately if required.
  List/activity REST pages contain at most 50 records, offset capped at 10000.
- Successful/failed tool executions, rejected protocol methods and create/revoke
  events are audited. No arguments, bearer strings, hashes, result content, IPs or
  customer data are written to activity. Invalid unknown tokens cannot be linked
  to a connection and are not persisted. Initialize/list/ping are rate limited
  but not persisted as activity. SDK input-validation/unknown-tool rejections
  occur before business execution and are not individual execution audit records.
- Activity is append-only; **configure your deployment's retention maintenance**
  (e.g. daily delete of activity older than 30 days, according to your policy).
  There is no automatic background job or indefinite-retention guarantee.
  Audit persistence failure prevents tool output; previously running read queries
  are not cancellable merely by revoking the token. In-flight authorized results
  may finish; future requests/calls recheck authorization.
- OAuth pending storage is capped at 10000 records; configure cleanup of expired
  requests. Retain consumed refresh-token hashes until their grant expires to
  preserve replay detection; remove expired tokens/grants under your retention policy.
  SDK authorization/token/revoke rate limits are per-process; shared ingress limits
  and request-body limits also apply to OAuth. Explicitly configure trusted proxy
  hops; never accept arbitrary forwarded client-IP headers.
- The trusted panel host must deploy CSP, `frame-ancestors 'none'` (or equivalent
  frame protection), and `Referrer-Policy: no-referrer` on its consent route.
  Exclude OAuth code/state/request URLs, cookies and token responses from proxy/APM
  logs. The plugin's JSON responses use no-store; server headers cannot set panel CSP.
- Keep reverse-proxy/APM access logs from recording Authorization headers, request
  bodies or provisioning responses. This plugin cannot sanitize infrastructure logs.
- Management mutations require a trusted `Origin` in addition to the normal
  admin session. Scripts calling management REST must supply the trusted Origin.
  Creation request body: `{name, ownerUserId, channelId, scopes, expiresInDays}` at
  `POST /mcp/connections`; revoke at `POST /mcp/connections/:id/revoke`.
  GET list at `/mcp/connections?offset=0`, history at
  `/mcp/connections/:id/activity?offset=0`.

## Verification

### Consent styling and least-privilege analytics

The panel uses Tailwind v4. Import both stylesheets from the **same CSS entry**
processed by the panel's Tailwind plugin (not separate JavaScript CSS imports):

```css
@import "@deenruv/admin-dashboard/dist/index.css";
@import "@deenruv/mcp-plugin/plugin-ui/styles.css";
```

The second import registers this package's emitted UI files as Tailwind sources.
Without it, installed packages are not automatically scanned and the consent
layout's utilities may be missing. The consent card uses the panel's light/dark
theme, named eligible channels, distinct localized scope labels and explanations,
and primary approval / secondary denial. Unknown/expired/unavailable requests
share an honest recovery message; the UI does not pretend to know the cause.
Channel display metadata contains only IDs already eligible for all requested
scopes plus their channel names (`Channel.code`), never channel tokens.

New read-only metrics use existing scopes, with live permission checks:

| Tool              | Scope / minimum account permission            | Definition                                                                                                                                            |
| ----------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sales_summary`   | `sales:read` / `ReadOrder` in the channel     | Existing `groups` unchanged; `summary` adds per-currency order count, gross and AOV, previous values and percentage changes.                          |
| `top_products`    | `sales:read` / `ReadOrder` in the channel     | Explicit currency; 1–20 product IDs ranked by original ordered units across variants. No catalog text or revenue allocation.                          |
| `catalog_quality` | `catalog:read` / `ReadCatalog` in the channel | All non-deleted products, including disabled; total/enabled/disabled and distinct-product completeness counts per 1–5 explicitly requested languages. |

Sales dates are UTC `[from,to)`, positive and at most 31 days, not automatically
calendar-day aligned. Comparison is the immediately preceding **equal duration**.
Only inactive Regular orders in the existing listed **current** states count.
Gross includes tax and shipping, not profit/net revenue; refunds/returns are not
subtracted. Never combine currencies. AOV is gross / orders rounded to the nearest
minor unit; no orders means `null`. Percentage changes are rounded to two decimals,
and a zero baseline means `null`, not infinite or fabricated growth. A currency
appearing only in the prior period has current zero counts/gross and null AOV.
If neither period contains orders, `summary` is empty and `noOrders` is true:
there is no invented currency or growth.

`top_products` uses persisted `OrderLine.orderPlacedQuantity`, **not** the current
quantity (which may change after cancellation). It is not net fulfilled units.
Products with soft-deleted variants can still contribute historical order lines;
hard-deleted lines cannot be reconstructed. Shipping is not allocated to products.
Only product IDs are returned because core order lines have no product-name
snapshot; resolving current names requires separate authorized catalog access.

`catalog_quality` counts full SQL aggregates, not the first search page.
Missing translations also count as missing name/slug/description. Missing means
NULL or SQL `TRIM`-empty text; HTML-only descriptions such as `<p></p>` count as
present. Duplicate rows cannot multiply counts: any blank relevant translation
marks the product incomplete. These are field-presence checks, **not** SEO audits,
translation quality, inventory or pricing checks. Concurrent edits are not a
cross-query snapshot.

Example inputs:

```json
{"name":"sales_summary","arguments":{"from":"2026-01-01T00:00:00Z","to":"2026-01-08T00:00:00Z"}}
{"name":"top_products","arguments":{"from":"2026-01-01T00:00:00Z","to":"2026-01-08T00:00:00Z","currency":"PLN","limit":10}}
{"name":"catalog_quality","arguments":{"languages":["pl","en"]}}
```

An administrator must explicitly authorize these scopes for the recipient's
**own** account and channel. This does not change any account permissions.
A catalog-only credential remains catalog-only; sales does not require
SuperAdmin, diagnostics or `orders:read`. Do not share a SuperAdmin session.
No client shop statistics have been measured by implementing these tools.
Example and disposable-test data are not facts about a customer's store.

```sh
pnpm --filter @deenruv/mcp-plugin test  # builds server/UI, unit + real HTTP tests
pnpm --filter @deenruv/mcp-plugin build
pnpm --filter @deenruv/mcp-plugin lint
```

Tests explicitly run the exported migration in a disposable in-memory SQL.js DB,
create minimal core fixture schemas there, then exercise real SDK HTTP
initialize/tools-list/tools-call, authorization and aggregation over 125 orders.
Expanded tests exercise actual SDK authorization/token/refresh/revoke HTTP routes,
browser-cookie/CSRF consent binding, resource/PKCE/redirect/client rejection, code
replay and refresh reuse, recipient permissions, atomic audit behavior, and catalog
filters with multiple pages. These OAuth tests use an explicit fixture admin context,
not a production session/login.
An additional HTTP regression uses a real Nest application, the core `AuthGuard`,
`RequestContextService` and exception filter with signed distinct admin/shop
cookies in cookie-only, bearer-only and combined modes. It exercises management
routes, denial of shop/tampered cookies and MCP bearer separation. Commerce
services/session lookup are fixture providers; this is not a real shop login.
Tests do not mutate a shared DB. This is **not** evidence of a full Deenruv shop
bootstrap, PostgreSQL/MySQL deployment, hosted-client compatibility or browser UI
validation. Before production, migrate a disposable clone of your shop, check
schema diff, test normal admin login + UI, channel isolation, owner role changes,
timeouts, proxy/CORS configuration and your selected client's behavior.
