# Release through the GitLab tag pipeline

**Deenruv publication runs in CI, not on the operator's machine.** For this
release, prepare and verify the coordinated `1.0.17-dev.50` source commit,
push its source branch, then push the annotated **`v1.0.17-dev.50`** Git tag.
Do not run a local publisher or `npm login`. Local npm authentication is not a
release prerequisite; CI owns registry authentication.

## Verified pipeline contract

The repository's `.gitlab-ci.yml` is the source of truth:

| Evidence | Confirmed behavior |
|---|---|
| Lines 1–3 | Includes `ci/templates/node` → `pnpm-publish-public.yml`. |
| Lines 50–57 | `publish` extends `.common`, uses stage `deploy`, and has version-tag rules. `v1.0.17-dev.50` matches the full-release rule at line 54. |
| Lines 59–65 | Resolves `PUBLISH_SCOPE`, uses CI's `NPM_AUTH_TOKEN`, runs `pnpm --if-present build`, and selects the public npm registry. |
| Lines 66–71 | A prerelease Git tag selects `NPM_PUBLISH_TAG="--tag dev"` automatically. |
| Lines 73–79 | For a workspace, derives `PKGS` from the Git tag and publishes the scope filter. For the unprefixed full tag, `PKGS` is empty and the filter is `"${PUBLISH_SCOPE}/*"`. |

The public `@deenruv/mcp-plugin` is covered automatically when its workspace
manifest is included in the release and the resolved scope is `@deenruv`;
there is no hardcoded plugin publish list to update in this job. Verify the
effective CI scope without exposing credentials.

The included template has **not** been inspected here. Do not infer its install,
test, job dependency, protected-tag, approval or runner requirements from the
include alone. Inspect the actual pipeline/merged configuration when needed.
No `.gitlab-ci.yml` change is required for the verified tag-triggered workflow.

## Candidate preparation and final local gates

Work in `/tmp/opencode/deenruv-mcp-ui-dev49`, based on `v1.0.17-dev.49`
(`990b7a35d5bb1211c7a8a2463098b2bb34db0ced`). Preserve the original dirty
workspace; do not reset, stash, clean, revert or overwrite it.

1. Include only the reviewed responsive MCP connection management UI, English
   and Polish guidance, dashboard theme correction and two adjacent test files.
   Rebuild panel CSS with `@deenruv/mcp-plugin/plugin-ui/styles.css` in the same
   Tailwind entry as the dashboard stylesheet when using MCP. Preserve all API,
   authentication and data behavior. Coordinate all 50 root/public/private-app
   manifests at **`1.0.17-dev.50`**, along with the existing UI/MCP version constants and the
   two docs npm lockfile version records. Do not change dependency versions or
   unversioned nested manifests. Review workspace substitutions, exports and
   compiled entrypoints. No automatic candidate increment.
2. Write changelog notes against `v1.0.17-dev.49` and the reviewed working diff.
   Do not relist earlier catalog counts, ListTable or OAuth changes as new.
3. Run and record the agreed frozen-lockfile installation, affected typechecks/
   tests, full sequential build, non-fixing lint, and full release/import/type
   checks on the final candidate. Reuse passing evidence only for unchanged
   scope/revision; do not hide redundant builds or `lint:fix` inside publication.
4. Recheck exact `1.0.17-dev.50` registry availability for **all 46 public
   workspaces**, including MCP, using read-only public registry metadata.
   Authentication/network errors are not evidence of absence. If any candidate
   version exists, stop and reconcile CI/registry state; do not silently skip,
   republish or increment. Check again immediately before the release tag push.
5. Inspect `git status`, `git diff --check`, exact diffs and staged contents.
   Stage only explicit reviewed release paths, **never `git add -A`**.
   Commit only after the controller's verification gate. Verify the committed
   manifests/changelog/source, not just the working files.

### Preserve but exclude generated tooling state

These exact existing paths are **outside this release**. Leave their contents
uncommitted in the worktree; do not delete, revert or discard them:

- `packages/admin-dashboard/tsconfig.tsbuildinfo`
- `packages/react-ui-devkit/tsconfig.tsbuildinfo`

Do not run a legacy local release publisher or the root `version` lifecycle.

Check `git diff --cached --name-only` before committing and ensure none is staged.
After committing, verify that remaining local differences are exactly the
reviewed exclusions/generated artifacts, not omitted release sources.
Do not require destructive cleanup merely to obtain a clean working tree.

## Push reviewed source, then the annotated release tag

The following commands describe the **controller-gated release actions**;
writing this runbook does not execute them.

First inspect local and remote tags without force:

```sh
git show-ref --verify --quiet refs/tags/v1.0.17-dev.50
git ls-remote --tags origin \
  refs/tags/v1.0.17-dev.50 'refs/tags/v1.0.17-dev.50^{}'
```

A missing local ref is expected for a new release. For the remote check, require
a successful command with no matching refs before creating a new tag. A remote
connection/permission failure is not absence. If the tag exists, inspect its
target and pipeline rather than recreating/moving it; never force-push a tag.

Verify the intended committed revision and branch before proceeding:

```sh
RELEASE_COMMIT="$(git rev-parse HEAD)"
git show --stat --oneline "$RELEASE_COMMIT"
git diff --cached --name-only
```

After all gates pass, push the reviewed source branch (the isolated release
branch should be `release/1.0.17-dev.50` after the controller's Git gate), then
create and push its annotated tag:

```sh
git push -u origin HEAD:refs/heads/release/1.0.17-dev.50
git tag -a v1.0.17-dev.50 "$RELEASE_COMMIT" \
  -m "Release 1.0.17-dev.50"
git push origin refs/tags/v1.0.17-dev.50
git ls-remote --tags origin \
  refs/tags/v1.0.17-dev.50 'refs/tags/v1.0.17-dev.50^{}'
```

Compare the remote annotated tag's peeled `^{}` commit to `RELEASE_COMMIT`.
Do not use `--force`, push unrelated tags, or substitute a package-prefixed tag:
this is the full coordinated release. **The tag push triggers CI; it does not
prove that npm publication succeeded.**

## Verify the pipeline and registry outcome

1. Open the tag pipeline through available authorized GitLab tooling or browser
   access. Match the exact tag and commit SHA; inspect build/test/lint/publish
   status and actual job logs. If tooling/access is unavailable, report pipeline
   verification pending with the tag/SHA; do not invent an API endpoint, token,
   template behavior or success result.
2. CI uses `NPM_AUTH_TOKEN`; diagnose CI authentication/permissions in the
   approved GitLab environment, without reading/exporting credentials or
   copying tokens into logs. Do not replace CI publication with a local login
   or local publish.
3. After the publish job succeeds, verify every expected public package at
    **`1.0.17-dev.50`**, its artifact integrity and `dev` dist-tag. Confirm all
   `latest` pointers match the preflight baseline (MCP was already `dev.45`;
   other public packages were `1.0.16`). Check MCP explicitly, including
   package-scope permissions. A green tag-push command or partial
   registry inventory is not whole-release success.
4. Reuse the recorded isolated source-candidate runtime checks below; after
   publication, verify the published artifacts and run the exact-candidate create
   smoke with strict peers and the public registry. Use
    **`@deenruv/create@1.0.17-dev.50`**, never `latest`.

### Source-candidate runtime evidence and remaining boundaries

The dev.50 UI review used synthetic data in Chrome, including English and Polish
connection views, narrow and wide layouts, and dashboard themes that differ from
system preferences. See `/tmp/opencode/mcp-ui-checks` for the fixture and
`/tmp/opencode/dev50-final-checks/REVIEW.md` for release checks, pretag script,
paths and hashes. These checks do not establish a live shop integration or
published-artifact behavior. The following evidence belongs to prior releases.

The reviewed dev.49 catalog-quality fix passed all eight regression cases on
disposable PostgreSQL 16 (six failed before the fix). The isolated fixture used
the emitted MCP service and checked that one blank description no longer marks
all 22 fixture products incomplete. This was not a store bootstrap, browser run,
or MySQL test. See `/tmp/opencode/mcp-catalog-quality-runtime/README.md` for
method and results, and `/tmp/opencode/dev49-final-checks/REVIEW.md` for the final
candidate checks, pretag script, and explicit staging paths and hashes.

The dev.47 source implementation passed 113 tests across seven files, build,
zero-warning lint, strict touched-test checks, packed CJS/ESM imports and real
Tailwind CSS processing. Browser checks covered English/Polish, light/dark,
mobile and keyboard behavior. Normal Deenruv SQL.js consent with actual
IPv4/IPv6 literal loopback listeners covered PKCE, MCP initialize/list/call,
the metrics, refresh rotation and revocation. This was not a PostgreSQL/MySQL
rerun or an actual OpenCode/ChatGPT client test. The flows are unchanged by
coordinated version metadata updates; prior candidate checks are recorded in
`/tmp/opencode/dev47-final-checks/REVIEW.md`. These are prior-release evidence,
not a new dev.48 MCP browser or integration pass. Dev.48 checks and explicit source
paths/hashes are recorded in `/tmp/opencode/dev48-final-checks/REVIEW.md`.

Dev.48 ListTable checks use the actual component and current table atoms with
synthetic records, not a production API. Browser measurements keep typical rows
at 45px through 10 → 50 → 10 and 600/1400px fixture heights; partial pages contain
3/2/1 records, selection works, and native scrolling preserves the sticky header
and pinned first column. Existing padding/content remains intrinsic; 30px is a
CSS minimum, not a forced height. Component tests preserve the six prior
loading/semantics cases and add pagination regression coverage. See
`/tmp/opencode/dev48-final-checks/browser/RESULTS.md` for geometry and console/
automation limitations; this is not a blanket clean-console claim.

Prior dev.45 evidence: the disposable PostgreSQL 16 harness passed 12 checkpoints: real Deenruv
bootstrap with synchronization disabled after applying both MCP migrations,
admin/recipient logins with signed split cookies, shop-session rejection,
recipient-owned connections and manager revocation, OAuth HTTP consent/PKCE/
resource validation, code replay and refresh-family revocation, live permission
changes and administrator deletion. Code and refresh compare-and-swap checks
used independent PostgreSQL connections. The recorded result is
`/tmp/opencode/mcp-dev45-runtime/results-runtime_run5.json`; the containers were
removed afterward.

This is HTTP/database integration evidence, **not** an actual browser, public
HTTPS or ChatGPT interoperability test. The Node 24 runtime harness used a
supported scrypt password strategy because the native bcrypt binding was
unavailable; default bcrypt operation and Node 18 runtime compatibility are not
established by that run. Published-artifact/create smoke and external integration
checks remain separate from the passing source-candidate checks.

### Isolate the post-publication smoke

Create's CI defaults are `localhost:5432`, database/user `deenruv`, empty password
and product population (`packages/create/src/gather-user-responses.ts:125–135`).
Its bootstrap sets `synchronize: true` and populates data
(`packages/create/src/create-deenruv-app.ts:358–384`). Never run it against a
shared/developer database.

Use a dedicated disposable Docker network/PostgreSQL container with no host
ports, and a separate Node runner sharing **that container's** network namespace
(`--network container:<disposable-postgres>`). Then CI's localhost resolves only
the disposable PostgreSQL. Keep generated artifacts under `/tmp/opencode`;
provide registry egress without host networking or credentials in logs.
For a full-shop harness, use isolated supporting services/configuration:
`apps/server/dev-config.ts` otherwise references localhost Redis/MinIO and enables
schema synchronization. Do not accidentally attach the harness to shared services.
Provisioning and smoke execution require their own verification; the presence of
Docker alone does not prove runtime compatibility.

## Failed or partial pipeline publication

Multi-package publication is not atomic. Stop on pipeline failure and reconcile
the exact commit, CI job artifacts/logs, existing package versions, integrities
and dist-tags. Existing versions are immutable: never overwrite/unpublish them,
force-move the release tag, or automatically increment the requested candidate.

Retry/recover only through a reviewed CI-supported procedure after determining
what actually published and whether retry is safe. The visible YAML alone does
not establish idempotent partial-release recovery; its shell fallback is not proof
of success. If safe recovery is unclear, report the blocker and obtain the
necessary pipeline evidence/decision. Do not run the excluded local publisher,
perform local npm login/publication, rewrite Git history or discard dirty work.
