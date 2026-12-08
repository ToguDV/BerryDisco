# Security policy

> Status: Accepted (2026-12-07). The threat model, the hardening checklist and the controls
> themselves live in [`docs/SECURITY.md`](docs/SECURITY.md); this page is the reporting policy
> GitHub shows in the Security tab.

## Supported versions

BerryDisco is `0.x` until M2 exit, which means a minor version may include a breaking change to
the API and the database schema. Security fixes land on `main` and on the newest release tag only;
older tags are not patched.

| Version | Supported |
| --- | --- |
| newest `v0.x` tag and `main` | Yes |
| anything older | No — upgrade first ([`docs/ops/DEPLOYMENT.md`](docs/ops/DEPLOYMENT.md) §8) |

## Reporting a vulnerability

**Do not open a public issue.** Use GitHub's private reporting:

1. Go to <https://github.com/ToguDV/BerryDisco/security/advisories/new>.
2. Describe the impact, the affected version, and the smallest reproduction you have: the request
   or the UI path, the config that matters (`TRUST_PROXY`, `LIBRARY_SCAN_ROOTS`, the proxy in
   front), and what you expected instead.

A proof of concept is welcome. Keep it small and synthetic: **never attach a real library file, a
real token, a password, or a filesystem path from someone else's machine.** The fixture audio
under `test/fixtures/` is the right shape to imitate.

There is no bug bounty and no paid triage. This is a single-maintainer project: expect an initial
response within about a week, and an embargo until a fix ships. You will be credited in the
advisory and in `CHANGELOG.md` unless you ask not to be.

## In scope

Anything an unauthenticated or authenticated client can reach over the network, in the shipped
stack (`deploy/docker-compose.yml` + `deploy/Dockerfile`):

- Authentication: the login throttle, refresh-token rotation and reuse detection, session
  revocation, the bootstrap account created on first boot.
- Authorization: the single-user model. Any read or write that another device of the same user
  should not see is not a bug — anything that a *different* origin or an unauthenticated caller can
  reach, is.
- Path handling in uploads, imports and streaming (`data/` traversal, sidecar and cover paths).
- The upload allow-list and size limits: bypasses of `ALLOWED_CODECS`, `MAX_UPLOAD_MB`,
  `MAX_TRACK_DURATION_SEC`, or a decompression/cover bomb that costs the worker unbounded memory.
- Streaming: `Range`/`ETag` handling that leaks bytes outside the requested range or the wrong
  file.
- The container hardening in the shipped compose file: escaping `read_only`, the dropped
  capabilities, the loopback-only API port, database isolation.

## Out of scope

- A single-user server exposed to the internet with a weak `ADMIN_PASSWORD`, no TLS, or
  `TRUST_PROXY` set the wrong way — that is documented misconfiguration
  ([`docs/ops/DEPLOYMENT.md`](docs/ops/DEPLOYMENT.md) §3–§5), not a vulnerability.
- Anything that requires shell access to the host, or write access to `data/` as the host user.
- The **documented** gaps: no CSP on API responses, no HSTS from the API itself (the proxy adds
  it), no MFA, no multi-user roles, no rate limit that survives a dedicated attacker with a botnet
  ([`docs/SECURITY.md`](docs/SECURITY.md) §2 lists them).
- Findings in a dependency with no fixed version and no exploit path through BerryDisco's use of
  it. Report them anyway; they go in the release notes rather than blocking a release.
- Automated scanner output with no demonstrated impact.

## What a good report contains

- Affected component (`api`, `worker`, desktop main/renderer, Android) and version.
- The failing request with the `X-Request-Id` from the response if you have it.
- The relevant log lines with secrets removed.
- Whether the attacker needs only network access, or also a valid session.
