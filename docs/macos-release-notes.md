# macOS release notes

How CrewAXI.app is published, and why Intel, Developer ID, and bundling are deferred.

The app is a **standalone SwiftUI wrapper**. It launches `crew-axi config ui` from the login-shell `PATH`. It does not embed Node, the CLI, Factory, font binaries, or an auto-updater. OPPO Sans 4.0 is referenced by family name only.

Packaging lives in `macos/build-app.sh` and `macos/package-dmg.sh`. GitHub Actions:

| Workflow | When | Output |
|---|---|---|
| `.github/workflows/ci.yml` | PR / push to `main` | Node checks + arm64 DMG artifact (not a GitHub Release) |
| `.github/workflows/release.yml` | Push to `main`, `v*` tags, or `workflow_dispatch` | Apple Silicon DMG + `SHA256SUMS.txt` on a GitHub Release |

Two **independent** release channels (a publish to one never creates, edits, or deletes the other):

- **Preview** — tag `preview`, `prerelease: true`, never marked latest. Overwritten in place on each successful `main` publish. [releases/tag/preview](https://github.com/TreeTreeDi/crew-axi/releases/tag/preview)
- **Formal** — one release per `v*` tag, `prerelease: false`, kept forever for rollback. [releases/latest](https://github.com/TreeTreeDi/crew-axi/releases/latest)

Build + verify (Node checks, DMG, checksum) finish **before** any GitHub Release is touched, so a failed build leaves the previous working assets in place.

---

## (a) Intel Mac (`x86_64` / universal binary)

**Current:** `build-app.sh` requires Apple Silicon (`uname -m == arm64`), compiles with `swift build --arch arm64`, and names the image `CrewAXI-<version>-arm64.dmg`. CI uses `macos-15` (arm64). GitHub has retired Intel-hosted macOS images.

**Cost of adding Intel:**

| Approach | Work | Trade-off |
|---|---|---|
| Universal binary (`lipo` of arm64 + x86_64) | Extra `swift build --arch x86_64` on the same `macos-15` runner, `lipo -create`, drop `-arm64` from the DMG name | Moderate script change. Larger DMG. x86_64 can be *compiled* on Apple Silicon; it cannot be *run* there without Rosetta, and there is no remaining GitHub-hosted Intel Mac to smoke-test the slice. |
| Separate `x86_64` DMG | Second artifact + release asset | Doubles CI time and user-facing download matrix. Same unverifiable-on-CI problem. |
| Rosetta-only (arm64 DMG on Intel) | None | Impossible: Rosetta translates x86_64 → arm64, not the other way. Intel Macs cannot run an arm64-only app. |

macOS 14 is the wrapper's minimum (`LSMinimumSystemVersion`). The Intel Macs that still run that OS are a shrinking set, and later macOS releases are Apple Silicon–only.

**Recommendation:** stay arm64-only until there is concrete demand. A universal binary is a small, reversible follow-up (`--arch x86_64` + `lipo`) once someone can test on real Intel hardware. Do not add a second GHA runner for it.

---

## (b) Apple Developer ID code signing + notarization

**Current:** ad-hoc signature (`codesign --sign -`). `build-app.sh` already accepts `CODESIGN_IDENTITY` / `--identity` and passes `--options runtime` (Hardened Runtime) when a real identity is set.

Ad-hoc signed apps downloaded from the internet trip Gatekeeper. The supported workaround is right-click → Open, or `xattr -cr /Applications/CrewAXI.app`. That is acceptable for Preview and early stable releases.

**To notarize** (no Gatekeeper prompt):

1. Apple Developer Program membership (~$99/year) and a **Developer ID Application** certificate.
2. Export the certificate as a `.p12`.
3. An App Store Connect API key (`.p8`) for `notarytool` (`altool` is deprecated).
4. CI: import the cert into a throwaway keychain → `codesign --options runtime --sign "Developer ID Application: …"` → `xcrun notarytool submit --wait` → `xcrun stapler staple` on the app or DMG.

**GitHub Secrets required** (never commit these):

| Secret | Value |
|---|---|
| `APPLE_CERTIFICATE_P12` | Base64-encoded Developer ID `.p12` |
| `APPLE_CERTIFICATE_PASSWORD` | Password for that `.p12` |
| `APPLE_API_KEY` | Contents of `AuthKey_<id>.p8` |
| `APPLE_API_KEY_ID` | Key ID |
| `APPLE_API_ISSUER` | Issuer UUID from App Store Connect |
| `APPLE_TEAM_ID` | 10-character Team ID |
| `CODESIGN_IDENTITY` | e.g. `Developer ID Application: Name (TEAMID)` |

Optional: a dedicated keychain password secret if the import step should not use a run-scoped random password.

WKWebView + loopback HTTP should not need extra entitlements beyond Hardened Runtime. Confirm with a notarization dry run before adding an entitlements plist.

**Recommendation:** keep ad-hoc signing until a Developer ID cert and the secrets above exist. Then wire identity into `macos/package-dmg.sh --identity` and add a notarize/staple step **after** DMG verify and **before** `publish`. Do not introduce Sparkle or any in-app auto-updater in this phase; Preview overwrite + versioned tags are the update channels.

---

## (c) External `node` + `crew-axi` vs bundling

**Current:** the app resolves login-shell `PATH`, requires Node.js 20+ and `crew-axi` on that PATH, and shows a native install prompt (`brew install node`, `npm install -g crew-axi`) when they are missing. Pueue / `acpx` are still required to actually dispatch jobs (`crew-axi doctor`).

| Strategy | DMG size (order of magnitude) | Pros | Cons |
|---|---|---|---|
| External runtime (current) | ~2 MB | Matches CLI-first design; CLI updates independently of the wrapper; startup prompt already covers the missing-dep case | Two extra installs; PATH quirks on GUI apps (already mitigated via login-shell PATH) |
| Bundle Node only | tens of MB | Predictable Node version | Still need the CLI; two Node copies if the user also has Homebrew Node; version skew vs globally installed `crew-axi` |
| Bundle Node + `crew-axi` (`dist/` + `node_modules`) | tens–100+ MB | Double-click works offline for the UI | Wrapper releases must ship every CLI change; then an auto-updater becomes tempting (explicitly out of scope); native addons and `pueue`/`acpx` still external |
| Compile the CLI to a native binary (`pkg` / similar) | large, brittle | One file | High maintenance for a YAML/Node CLI; still does not replace Pueue/`acpx` |

**Recommendation:** keep Node + `crew-axi` external. The wrapper's job is a window and a PATH-aware launcher, not a distribution of the toolchain. Revisit bundling only if first-run drop-off is clearly caused by the two prerequisites, and even then bundle a pinned Node + CLI snapshot rather than Electron.

---

## Local packaging

```bash
./macos/package-dmg.sh --output-dir release-artifacts
# → release-artifacts/CrewAXI-<version>-arm64.dmg
```

`--dry-run` compiles and stages `CrewAXI.app` + an `/Applications` symlink without `hdiutil`. Output is gitignored; do not commit `.dmg`, `.woff`, `.ttf`, or other font binaries.
