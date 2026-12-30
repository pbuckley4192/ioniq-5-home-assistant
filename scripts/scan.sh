#!/bin/sh
# Security and quality checks. Needs only Docker and git. Run it by hand, or before every push with:
#   git config core.hooksPath .githooks
# GitHub Actions runs it too, on every pull request and every push to main.
# Every tool is pinned to an exact image, sees the repo read-only, and sends none of its contents anywhere.
# Some download their rules, or look up package names and versions.
#   scripts/scan.sh          everything
#   scripts/scan.sh secrets  just the steps named: secrets code deps build updates
set -u
cd "$(dirname "$0")/.." || exit 1

NODE=node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
TRUFFLEHOG=trufflesecurity/trufflehog:3.101.0@sha256:690ced359cf0dbb746e191ec3e418e0624aeb7af919944128137ce5220e0bdbf
GITLEAKS=ghcr.io/gitleaks/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f
SEMGREP=semgrep/semgrep:1.189.0@sha256:2408c330d17e5454690bb878ecbe48161ca20dca131c763128f0dc4b01e27d40
ZIZMOR=ghcr.io/zizmorcore/zizmor:1.33.1@sha256:ecd3ffe6158de1322e05a044ed43749bee12b1dccb7e1a7859bc6ac4b2a1c516
OSV=ghcr.io/google/osv-scanner:v2.8.1@sha256:d643fe87a1690564aad3675d994a2b602b03ac8284f54ee832b2222d0c0c2612
# Trivy 0.69.4 to 0.69.6 were malicious (GHSA-69fq-xp46-6x23). Check the advisory before changing this.
TRIVY=aquasec/trivy:0.69.3@sha256:bcc376de8d77cfe086a917230e818dc9f8528e3c852f7b1aff648949b6258d1c
RENOVATE=renovate/renovate:45.60.0@sha256:41acf06e72381aa83a26a8d0f05e5ed37da539b159cc986fadf60bf106280767

steps=${*:-secrets code deps build updates}
failed=
run() {
  name=$1; shift
  printf '\n== %s\n' "$name"
  if "$@"; then echo "ok: $name"; else echo "FAILED: $name"; failed="$failed
  $name"; fi
}
# The repo is mounted read-only at /repo.
box() { docker run --rm --security-opt no-new-privileges --cap-drop ALL --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD:/repo:ro" -w /repo "$@"; }
# A scratch copy with the locked packages installed. None of their install scripts get to run.
node_box() { box "$NODE" sh -ec "mkdir /tmp/w; tar -C /repo --exclude ./node_modules --exclude ./.git -cf - . | tar -C /tmp/w -xf -; cd /tmp/w; npm ci --ignore-scripts --no-audit --no-fund --silent; $1"; }

for step in $steps; do
  case $step in
    secrets)
      # Box's keys are any 32 letters and digits, which the 3D model inside dist/ is bound to contain.
      run 'TruffleHog: secrets in every commit' box "$TRUFFLEHOG" git file:///repo --no-update --no-verification --exclude-detectors=box --fail
      run 'TruffleHog: secrets in the files' box "$TRUFFLEHOG" filesystem /repo --no-update --no-verification --exclude-detectors=box --fail
      run 'Gitleaks: secrets in every commit' box "$GITLEAKS" git --no-banner --redact /repo
      ;;
    code)
      run 'Semgrep: unsafe code' box "$SEMGREP" semgrep scan --metrics=off --disable-version-check --error \
        --config p/default --config p/javascript --config p/security-audit --config p/owasp-top-ten --config p/secrets --config p/xss .
      run 'zizmor: unsafe GitHub Actions workflows' box "$ZIZMOR" --offline --no-progress --persona=pedantic .github
      run 'ESLint: bugs and unescaped HTML' node_box 'npx --no-install eslint .'
      ;;
    deps)
      run 'OSV-Scanner: known vulnerabilities' box "$OSV" scan source -r /repo
      run 'Trivy: vulnerabilities, secrets, misconfiguration' box "$TRIVY" fs --cache-dir /tmp/trivy --quiet --disable-telemetry --skip-version-check \
        --scanners vuln,secret,misconfig --include-dev-deps --skip-dirs node_modules --exit-code 1 /repo
      run 'npm audit: vulnerabilities and registry signatures' node_box 'npm audit && npm audit signatures'
      ;;
    build)
      run 'Tests' node_box 'npm test --silent'
      run 'dist matches the source' node_box 'npm run build --silent 2>/dev/null; for f in dist/*; do cmp "$f" "/repo/$f"; done'
      ;;
    updates)
      run 'Renovate: config is valid' box "$RENOVATE" renovate-config-validator --strict --no-global renovate.json
      ;;
    *) echo "No such step: $step"; exit 2 ;;
  esac
done

if [ -n "$failed" ]; then printf '\nFailed:%s\n' "$failed"; exit 1; fi
printf '\nAll clear.\n'
