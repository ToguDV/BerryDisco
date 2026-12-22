# 0026 — Metadata enrichment enabled by default

- **Status:** Accepted
- **Amended:** 2026-12-22 by [ADR-0027](0027-automatic-enrichment.md) — enrichment now runs
  automatically in the background worker, still default-on under the same guard and contact.
- **Date:** 2026-12-22
- **Area:** Domain/API
- **Affects:** `packages/config`, `packages/test-utils`, `apps/api`, `.env.example`,
  `docs/SECURITY.md`, `docs/api/openapi.yaml`, `docs/api/API.md`, `docs/ARCHITECTURE.md`,
  `docs/ops/DEPLOYMENT.md`, `docs/product/PRODUCT_SPEC.md`, `docs/product/ROADMAP.md`
- **Amends:** [ADR-0024](0024-metadata-enrichment.md) — the explicit per-entity, cached,
  display-only MusicBrainz lookup stands; its default flips from off to on.
  Also amends the "must be opt-in" clause of [ADR-0006](0006-metadata-and-classification.md):
  enrichment is still never fetched at import and never automatic, but the server enables it by
  default.

## Context

[ADR-0024](0024-metadata-enrichment.md) shipped MusicBrainz enrichment off by default
(`ENABLE_ENRICHMENT=false`) and named its own revisit condition: "operators ask for the feature on
by default (that needs a privacy review and a new default decision)". The owner asked for it to be
on by default. The privacy review is short because the feature's shape did not change: a lookup
still runs only on an explicit user action for one entity, still sends only that entity's stored
names, still caches in `metadata_enrichments`, still never runs at import or on a timer, and still
goes through the guarded client with the allow-list, public-address check, redirect limit, timeout,
response cap and 1 req/s limiter.

One concrete blocker stood in the way of a default flip: ADR-0024 makes a non-empty
`ENRICHMENT_CONTACT` a boot requirement whenever the flag is on. Turning the flag on by default
without a contact would make a stock install refuse to boot, and MusicBrainz requires a real
contact in the `User-Agent` (`BerryDisco/<version> (<contact>)`) so it can reach the operator about
traffic.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| A. Keep `ENABLE_ENRICHMENT=false` by default | No outbound capability until an operator opts in | The revisit condition was met; every install has to edit `.env` to see the Metadata panel |
| B. Default on, `ENRICHMENT_CONTACT` still required | No default contact to maintain | A stock install refuses to boot until the operator sets a contact; `.env.example` carries an empty value and breaks Compose |
| C. Default on, project contact fallback | Stock install boots and works; operators can still set their own contact; MusicBrainz always gets a real contact | The project URL is the contact unless the operator overrides it, so abuse reports reach the project rather than the deployment |
| D. Default on and fetch automatically at import | No action needed | Contradicts ADR-0006/ADR-0024; adds a network dependency and MusicBrainz's 1 req/s limit to every upload; discloses library names without a user action |

## Decision

**Option C: `ENABLE_ENRICHMENT` defaults to `true` and `ENRICHMENT_CONTACT` falls back to the
project URL `https://github.com/ToguDV/BerryDisco` (`DEFAULT_ENRICHMENT_CONTACT` in
`packages/config`).**

1. **Default on.** A server with no enrichment variables advertises `enrichment.musicbrainz`,
   reports `features.externalEnrichment: true`, and the three `POST /artists/{artistId}/enrich`,
   `POST /albums/{albumId}/enrich` and `POST /tracks/{trackId}/enrich` routes answer. The desktop
   detail screens therefore show the Metadata panel by default. Every other rule of ADR-0024 is
   unchanged: explicit per-entity action, stored names only, MusicBrainz `ws/2` JSON only, no
   Cover Art Archive download, cached in `metadata_enrichments`, display-only, no lookup at import
   or on a timer, shared 10/min per-account bucket, guarded client per SECURITY §6.6.
2. **`ENABLE_ENRICHMENT=false` disables it.** The capability is absent,
   `features.externalEnrichment` is `false`, and the three routes answer `404 not_found` with
   `details.reason: enrichment_disabled` before spending quota — identical to ADR-0024's disabled
   state.
3. **Contact resolution.** `ENRICHMENT_CONTACT` unset, empty or whitespace-only resolves to
   `DEFAULT_ENRICHMENT_CONTACT`. An explicit contact is trimmed and validated exactly as before:
   single-line printable ASCII, at most 200 characters after trim, and rejected when it contains a
   placeholder marker while enrichment is enabled.

## Consequences

**Positive**

- A stock install gets the Metadata panel and explicit lookups with no `.env` edit.
- MusicBrainz always receives a real contact, and an operator can point it at their own address
  with one variable.
- Existing deployments that set `ENABLE_ENRICHMENT=false` keep the disabled server unchanged.

**Negative / accepted costs**

- Outbound capability is on by default: the server will accept the enrich routes and can reach
  `musicbrainz.org` on an explicit user action unless the operator sets `ENABLE_ENRICHMENT=false`.
- The default contact is the project repository URL, so a deployment that does not override it
  routes MusicBrainz abuse or rate-limit contact to the project rather than to the operator.
- Docs, OpenAPI descriptions, `.env.example`, tests and the ADR index must state the new default
  (this ADR plus the amendments to ADR-0006 and ADR-0024).

## Revisit if

MusicBrainz objects to the project URL as a contact, an operator wants a per-deployment contact
enforced at boot, or the default-on disclosure is judged too broad for a self-hosted product.
