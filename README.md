# np-servicerequest.org

This repo is based on the local `vitesse-nuxt` monorepo template, which itself was adapted from [antfu/vitesse-nuxt](https://github.com/antfu/vitesse-nuxt).

## Structure

- `front-end`: Nuxt 4 app derived from the Vitesse Nuxt base
- `back-end`: separate Express API package
- root `package.json`: npm workspace entrypoint
- root `tsconfig.base.json`: shared TypeScript settings
- `deploy/systemd` and `deploy/nginx`: direct production service, release, rollback, and edge contracts
- root `netlify.toml`: static front-end preview configuration

## Scripts

- Node.js `26.13.1`
- npm `12.2.3` through the independently locked `webops-locked-npm-v1` build profile

```sh
export PATH="$(node scripts/build-toolchain.mjs --print-bin):$PATH"
npm ci --include=optional --strict-allow-scripts
```

Bootstrap uses the selected Node's existing npm only to install the reviewed,
locked build-tool graph. Application installation and checks use the repaired
profile. The private installation survives application `npm ci`, and global
tools remain unchanged. The bootstrap-only graph accepts the stock Node 26.13.1
npm 11.20.0 seed; application and release commands still require the verified
npm 12.2.3 profile. Bootstrap reuses a private installation only when its complete
dependency payload matches the source-reviewed `build-toolchain/PAYLOAD.json`
digest, its paired Node matches the selected executable, and current full,
production and signature audits pass. A cache receipt alone never qualifies it.
`NPM_CONFIG_CACHE` places profiles under that cache's `_site-toolchains/reuse-v1`,
otherwise they stay in repository-owned scratch. Identical concurrent requests
wait for the existing bootstrap outcome. Three fixed slots bound retained
profiles; reaching capacity or finding failed/interrupted creation stops with
the evidence path. Retire a slot and its matching identity directory only after
reviewing their outcome and proving no process, worktree or consumer uses them.
Legacy profiles are preserved, not automatically imported or evicted.
Use a relocatable Node distribution; a dynamically linked executable without
its required libraries cannot qualify after copying.
Windows and hosted-editor execution require their own acceptance; source CI
and direct release acceptance target Linux, with local macOS validation.
Verification binds regular-file checks and reads to one no-follow, nonblocking
file descriptor, and parses the integrity-verified byte snapshots. Platforms
without those open capabilities fail explicitly rather than omitting protection.

When changing the independent lock, reproduce the payload digest from a fresh
locked installation with scripts disabled and optional packages included, after
both audits and registry provenance pass. Review `inspectToolchainPayload` output
and update `build-toolchain/PAYLOAD.json` and the artifact contract together.
Run `npm run test:build-toolchain` for cold/warm, dependency/Node tampering,
concurrency, interrupted creation and retention regressions.

Use the repository root for all package operations. The committed npm lockfile includes optional native packages for Linux ARM64 glibc and musl deployments, and npm rejects unreviewed dependency install scripts.

npm uses the explicit hoisted install strategy, with native bindings checked against their actual dependency ancestry. Direct build-time type and lint dependencies are declared explicitly rather than relying on accidental hoisting.

```bash
npm ci
npm run dev
npm run server
```

Useful root commands:

- `npm run build`: generate the front-end and compile the back-end
- `npm run typecheck`: run front-end and back-end typechecks
- `npm run lint`: lint both workspaces
- `npm run test:e2e`: build the site and run the Playwright browser suite
- `npm run smoke:backend-runtime`: exercise the built production-only Node runtime locally
- `npm run audit`: check all root and workspace dependencies, including development tools
- `npm run audit:production`: check the production dependency graph

Release checks require both audits to pass at every severity, along with the
signature, dependency-graph, native-install, application, and runtime gates.
Root overrides apply to the whole monorepo; workspace-specific overrides are
not used. The guarded `deepmerge` replacement and its upstream replacement
criteria are documented in [`vendor/deepmerge/README.md`](vendor/deepmerge/README.md).

Nuxt's `unimport` dependency is temporarily pinned to `7.0.1`: npm advertises
provenance for `7.0.2`, but its attestation endpoint returns 404. The preceding
patch has verifiable provenance; `7.0.2` only changes declaration-class export
deduplication. Remove this scoped pin after registry verification is restored
and the application checks pass. Signature and provenance checks remain required.

## Front-End

The Nuxt app lives in `front-end` and currently uses Nuxt `srcDir` layout:

- `front-end/src`
- `front-end/public`
- `front-end/nuxt.config.ts`

The landing page now exposes:

- a live board with service, borrowing, and lending lanes
- public board replies that work with or without an account
- optional account registration/login for repeat participants
- a separate `/admin` review page that uses an admin key instead of a board account login
- a `/service-directory` page for curated nationwide and regional service links
- a separate `/service-search` page for location-aware local matching plus optional live provider-backed search
- on-demand contact reveal actions instead of embedding contact details directly in the page

The board and intake forms call the separate back-end API instead of relying on inline Nuxt routes or static form hosting.
The previous PWA/service-worker runtime is intentionally disabled right now so clients do not keep serving stale cached form logic across deploys.
The live board and admin review filters now stay in the URL query string so refresh, back/forward navigation, and shared links preserve the current view. The optional account page also supports `?tab=login`.
Each public board post now uses a canonical detail path at `/posts/<boardItemId>`, while the older `/post?id=<boardItemId>` route remains as a compatibility path. Static hosts that serve the generated front-end directly should keep a SPA-style fallback to `200.html` for direct loads of unknown `/posts/...` paths.
New posts and replies now collect structured contact details instead of one free-text field, so contributors can explicitly choose email or phone and optionally add a short contact note.
The board filters open posts before computing counts and pagination. The search, sort, and filter controls preserve the current view when opening a post and returning to the board. Nearby sorting uses approximate distances from the supplied location to city reference points. Browser coordinates stay in the current tab's session storage, are restorable for 30 minutes, and are sent in a guarded request body, not the shareable board URL or API request URL. Clear location removes the saved origin. A shared nearby-sort link without a current-tab origin falls back to recent activity; visitors can choose their own location. Legacy board links containing `lat` or `lng` are stripped from browser history before analytics loads. The dedicated submission pages save drafts in local browser storage and offer per-post reply notifications when email delivery is configured. The public post page includes report actions for posts and replies.

The posting forms and local service search share the city suggestions in `back-end/src/places.ts`. Additional metro Atlanta coordinates use the [2025 Census Georgia places gazetteer](https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2025_Gazetteer/2025_gaz_place_13.txt), rounded to four decimal places. A recognized city sets a radius rather than requiring the city name in every matched listing. Other queries are keyword searches.

Production uses the same-origin `/api` path by default. Set
`NUXT_PUBLIC_API_BASE_URL` only when the front-end intentionally targets a
different API host; use a full API base such as
`https://np-servicerequest.org/api`.

## Back-End

The API lives in `back-end` and exposes:

- `GET /api/health`
- `GET /api/readyz`
- `GET /api/pageview`
- `GET /api/service-directory/search`
- `POST /api/service-directory/search` for location-bearing browser searches
- `GET /api/board/bootstrap`
- `GET /api/board/items`
- `POST /api/board/items` for location-bearing browser searches
- `GET /api/board/items/:itemId`
- `POST /api/submissions/service-request`
- `POST /api/submissions/item-request`
- `POST /api/submissions/item-lending`
- `POST /api/board/items/:itemId/claim-management`
- `POST /api/board/items/:itemId/interactions`

Minimal unauthenticated `GET`/`HEAD /healthz` and `GET`/`HEAD /readyz` monitor
probes are documented in [`HEALTHCHECKS.md`](HEALTHCHECKS.md). Release identity
remains separate from those probes.
- `POST /api/board/items/:itemId/contact`
- `POST /api/board/items/:itemId/report`
- `POST /api/board/items/:itemId/resolution`
- `POST /api/board/items/:itemId/interactions/:interactionId/contact`
- `POST /api/board/items/:itemId/interactions/:interactionId/report`
- `DELETE /api/board/items/:itemId`
- `DELETE /api/board/items/:itemId/interactions/:interactionId`
- `POST /api/board/account/register`
- `POST /api/board/account/login`
- `POST /api/board/account/logout`
- `GET /api/admin/submissions`
- `POST /api/admin/submissions/:kind/:id/review`

Listing endpoints now support server-side filtering and pagination:

- `GET /api/board/items?kind=all|service-request|item-request|item-lending&query=ladder&sort=recent-activity|newest|oldest&page=1&pageSize=12`
- `POST /api/board/items` with JSON body `{"sort":"nearby","lat":"33.749","lng":"-84.388","page":"1","pageSize":"12"}`
- `GET /api/admin/submissions?review=all|pending|approved|needs-follow-up|rejected&kind=all|service-request|item-request|item-lending&submissionsPage=1&submissionsPageSize=20&activityCategory=all|posts|replies|moderation|deletions|reports&activityPage=1&activityPageSize=40`
- `GET /api/service-directory/search?provider=idealist&query=food%20pantry&radiusMiles=40&page=1&pageSize=12`
- `POST /api/service-directory/search` with JSON body `{"provider":"idealist","lat":"33.749","lng":"-84.388","radiusMiles":"40"}`

Public board lists return reply counts without reply bodies. Item detail returns
the newest 20 visible replies and an `interactionPage` object. When `hasMore` is
true, request `GET /api/board/items/:itemId?after=<nextCursor>` to load the next
page. The cursor is opaque; use the returned value unchanged. Older replies
remain available through successive pages. Public board reads have per-client,
global, and concurrent request budgets; excess requests return HTTP 429 with
`Retry-After`. The public read index is rebuilt before the API starts serving
and updated when posts or replies change, so public reads do not rescan all
stored records.

The existing GET forms remain available for API compatibility. The site uses
same-origin-guarded POST bodies for precise browser coordinates to avoid putting
them in shareable links, request URLs, or URL-based error details.

Local-development default port: `3006`. The reviewed production listener remains
`127.0.0.1:3016` so it does not collide with other installed services.

Form submissions are written under `SUBMISSIONS_DATA_DIR` when it is set. When it is not set, the back-end falls back to an OS temp directory under `np-servicerequest/submissions`, which is suitable for local development but not durable production storage.

Production page views are sent to the private
`analytics.np-servicerequest.org` instance and the owner-visible central
`analytics.jacobdanderson.net` dashboard. Set `DISABLE_ANALYTICS=true` to omit
both trackers from a build.
The live board, optional accounts, and session files are stored under a `_board` subdirectory beneath that same root.
Live service-directory provider caches are stored under `_service-directory` beneath that same root.

Submission and reply payloads accept either the legacy `contact` field or the newer structured contact fields:

- `contact_method=email|phone`
- `contact_value=<email-or-phone>`
- `contact_note=<optional extra instruction>`
- `notification_preference=none|email`
- `notification_email=<optional reply-notification email>`

The server still accepts legacy `contact` input for backward compatibility, but new UI flows use the structured fields by default.

### Live Service Directory Provider

The `/service-search` page supports a real provider-backed search path through Idealist when the server is configured with an API key.
The back-end keeps a cached local index of volunteer listings, then filters and paginates those results for the front-end.

- `IDEALIST_API_KEY` enables live Idealist syncing
- `IDEALIST_LISTINGS_API_KEY` and `SERVICE_DIRECTORY_IDEALIST_API_KEY` are also accepted
- `IDEALIST_INITIAL_SYNC_DAYS` controls how far back the first sync looks and defaults to `45`
- `IDEALIST_SYNC_TTL_MINUTES` controls how long cached data is kept before a fresh sync is attempted and defaults to `360`
- `IDEALIST_MIN_REFRESH_MINUTES` enforces the minimum interval between all provider attempts and defaults to `15`; failed attempts back off for at least `30` minutes

This implementation uses the official Idealist listings API feed and maintains a local search index on the host instead of scraping public pages.

### Email Notifications And Management Links

The back-end includes an SMTP notification pipeline for new board items and replies, but it is intentionally off by default.
Anonymous posters who use an email address can also receive a management link that restores delete access from another browser.
Those emails now point to the dedicated post detail page, where owners can recover delete access and manage the post in place.
Posts can also opt into owner reply emails on a per-post basis without turning on the admin mailbox notifications.

- `ENABLE_BOARD_EMAIL_NOTIFICATIONS=false` keeps notifications disabled
- `ENABLE_BOARD_MANAGEMENT_EMAILS=true` keeps owner management-link emails enabled when SMTP is configured
- `ENABLE_BOARD_REPLY_NOTIFICATION_EMAILS=true` keeps per-post owner reply emails enabled when SMTP is configured
- `BOARD_NOTIFICATION_EMAIL_TO` defaults to `servicerequest@jacobdanderson.net`
- `BOARD_NOTIFICATION_EMAIL_FROM` overrides the sender address
- `BOARD_PUBLIC_WEB_URL` sets the site URL used in emailed management links and defaults to `https://np-servicerequest.org`
- `BOARD_EMAIL_CAPTURE_DIR` writes outgoing emails to JSON files instead of SMTP, which is useful for local development and browser E2E tests
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, and `SMTP_PASS` configure delivery when notifications are enabled

### Account Roles

Public registration always creates a member account. Email addresses are not
verified identity and cannot select an account for promotion. A signed-in user
can provide the account UUID shown on the account page through a separate
trusted channel. Operators then preview and explicitly apply promotion or
demotion with `npm run roles:account`; the role epoch changes, existing sessions
are revoked, and a non-PII audit record is written. See
[`SECURITY.md`](SECURITY.md) for the exact workflow.
Administrators can delete any board post or reply directly from the live board.

### Board Resolution States

Public board visibility and board completion are now separate states.
Visible posts can stay on the public board while being marked `open`, `fulfilled`, or `closed`.
Fulfilled and closed posts remain shareable and readable, but new public replies are blocked until the owner or an admin reopens them.

### Admin Review API

The dedicated admin review UI at `/admin` does not use the normal board account
session flow. It exchanges an administrator key once for an eight-hour
server-side session held in a secure, `HttpOnly`, `SameSite=Strict` cookie. The
key is not stored by browser code, and logout revokes the server-side session.
Rejected submissions are now soft-hidden from the public board instead of being destructively removed, and the admin UI exposes an activity log for posts, replies, reports, moderation actions, and deletions so review history stays auditable.

The back-end accepts the admin key from the first configured value found in:

- `BOARD_ADMIN_KEY`
- `BOARD_ADMIN_KEYS` (comma-separated)
- `ADMIN_API_KEY`
- `NP_SERVICE_REQUEST_ADMIN_KEY`
- `SERVICEREQUEST_ADMIN_KEY`

Production administrator keys must contain at least 32 characters. Browser
requests cannot authorize by sending `x-admin-key`; that compatibility path is
limited to deliberate non-browser operator clients.

### Bot Protection

The board currently layers several bot-friction measures:

- hidden honeypot fields on every write action
- signed anti-bot challenge tokens with minimum/maximum age checks
- route-specific IP rate limits for submissions, replies, account actions, and contact reveals
- deliberate contact reveal endpoints so emails/phones are not embedded in the board markup

## Production deployment

Production runs directly as the confined `np-servicerequest` systemd service
behind host Nginx. Node listens only on `127.0.0.1:3016`; durable single-writer
data remains at `/var/lib/np-servicerequest/data`, outside atomic release
checkouts. The repository has no production Docker path. See
[`DEPLOYMENT.md`](DEPLOYMENT.md) for host setup, data migration, preparation,
promotion, automatic rollback, and dual-stack verification.

## Git Remotes

`antfu/vitesse-nuxt` is configured as the `upstream` remote so this repo can still track the original template lineage.
