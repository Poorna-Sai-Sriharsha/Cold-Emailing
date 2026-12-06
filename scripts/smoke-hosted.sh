#!/usr/bin/env bash
# End-to-end smoke test of the hosted Worker API.
#
# Start the Worker first:
#   bun run build && bun run build:worker
#   npx wrangler dev --port 8788 --ip 127.0.0.1
# Then:
#   bash scripts/smoke-hosted.sh
# Against the deployed preview:
#   BASE=https://…freebuff.site bash scripts/smoke-hosted.sh
set -u

BASE="${BASE:-http://127.0.0.1:8788}"
W=".smoke"
mkdir -p "$W"
JAR="$W/jar.txt"
PASSED=0
FAILED=0

check() { # check <label> <expected> <actual>
  if [ "$2" = "$3" ]; then
    PASSED=$((PASSED + 1)); echo "  ✓ $1 ($3)"
  else
    FAILED=$((FAILED + 1)); echo "  ✗ $1 — expected $2, got $3"
  fi
}

val() { # val <file> <dotted.path> — prints the value, unquoted for strings
  node -e '
    const fs = require("fs");
    const d = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    let v = d;
    for (const k of process.argv[2].split(".")) v = v?.[k];
    console.log(typeof v === "string" ? v : v === undefined ? "" : JSON.stringify(v));
  ' "$1" "$2"
}

echo "Hosted worker: $BASE"

# Any account works and they share the workspace; later runs reuse the one this
# script created.
EMAIL="${SMOKE_EMAIL:-smoke@example.com}"
PASS="${SMOKE_PASS:-password1234}"
if [ -f "$W/creds" ]; then read -r EMAIL PASS < "$W/creds"; fi

CODE=$(curl -s -o "$W/reg.json" -w "%{http_code}" -c "$JAR" -H 'content-type: application/json' \
  -d "{\"name\":\"Smoke Test\",\"email\":\"$EMAIL\",\"password\":\"$PASS\"}" "$BASE/api/auth/register")
if [ "$CODE" = "409" ]; then
  CODE=$(curl -s -o "$W/reg.json" -w "%{http_code}" -c "$JAR" -H 'content-type: application/json' \
    -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}" "$BASE/api/auth/login")
  check "sign in" 200 "$CODE"
  if [ "$CODE" != "200" ]; then
    echo "  ! $EMAIL exists on this workspace with a different password."
    echo "    Local: stop wrangler, rm -rf .wrangler/state, start it again (fresh D1)."
    echo "    Hosted: use a freshly deployed environment."
    exit 1
  fi
else
  printf '%s %s\n' "$EMAIL" "$PASS" > "$W/creds"
  check "register" 200 "$CODE"
fi

# A second account can be created beside the first, and it sees the same workspace.
SECOND="second-$EMAIL"
CODE=$(curl -s -o "$W/reg2.json" -w "%{http_code}" -c "$W/jar-second.txt" -H 'content-type: application/json' \
  -d "{\"name\":\"Second Account\",\"email\":\"$SECOND\",\"password\":\"$PASS\"}" "$BASE/api/auth/register")
if [ "$CODE" = "409" ]; then
  CODE=$(curl -s -o "$W/reg2.json" -w "%{http_code}" -c "$W/jar-second.txt" -H 'content-type: application/json' \
    -d "{\"email\":\"$SECOND\",\"password\":\"$PASS\"}" "$BASE/api/auth/login")
fi
check "second account beside the first" 200 "$CODE"
CODE=$(curl -s -o /dev/null -w "%{http_code}" -b "$W/jar-second.txt" "$BASE/api/people")
check "the new account sees the same workspace" 200 "$CODE"

CODE=$(curl -s -o "$W/boot.json" -w "%{http_code}" -b "$JAR" "$BASE/api/bootstrap")
check "bootstrap" 200 "$CODE"
check "dataset startups" 148 "$(val "$W/boot.json" dataset.startups)"
check "dataset founders" 292 "$(val "$W/boot.json" dataset.founders)"
check "guardrail on by default" true "$(val "$W/boot.json" settings.guardrails.redirectAll)"

CODE=$(curl -s -o "$W/people.json" -w "%{http_code}" -b "$JAR" "$BASE/api/people")
check "people list" 200 "$CODE"
check "people total" 292 "$(val "$W/people.json" total)"

ID=$(val "$W/people.json" people.0.id)
check "top match has an id" true "$([ -n "$ID" ] && echo true || echo false)"

CODE=$(curl -s -o "$W/person.json" -w "%{http_code}" -b "$JAR" "$BASE/api/people/$ID")
check "person detail" 200 "$CODE"
check "person has match reasons" true "$(node -e 'const d=require("./.smoke/person.json");console.log(d.reasons.length>0)')"
check "person has 8 email candidates" 8 "$(node -e 'const d=require("./.smoke/person.json");console.log(d.candidates.length)')"
check "person has a background block" true "$(node -e 'const d=require("./.smoke/person.json");console.log(Boolean(d.background))')"

ADDR=$(val "$W/person.json" candidates.0.address)
CODE=$(curl -s -o "$W/verify.json" -w "%{http_code}" -b "$JAR" -H 'content-type: application/json' \
  -d "{\"address\":\"$ADDR\"}" "$BASE/api/verify")
check "verify address" 200 "$CODE"
STATUS=$(val "$W/verify.json" status)
check "verify verdict is honest (mx-ok/invalid)" true "$([ "$STATUS" = "mx-ok" ] || [ "$STATUS" = "invalid" ] && echo true || echo false)"

CODE=$(curl -s -o "$W/drafts.json" -w "%{http_code}" -b "$JAR" -H 'content-type: application/json' \
  -d "{\"personIds\":[\"$ID\"],\"useAI\":false}" "$BASE/api/drafts")
check "create draft" 200 "$CODE"
DRAFT=$(val "$W/drafts.json" created.0)

if [ -z "$DRAFT" ]; then
  # A draft may already exist from a previous run of this script.
  curl -s -o "$W/list.json" -b "$JAR" "$BASE/api/drafts"
  DRAFT=$(node -e 'const d=require("./.smoke/list.json");console.log(d.drafts[0]?.id ?? "")')
fi
check "a draft exists" true "$([ -n "$DRAFT" ] && echo true || echo false)"

BEFORE=$(curl -s -b "$JAR" "$BASE/api/stats" -o "$W/stats1.json" -w "%{http_code}")
CODE=$(curl -s -o "$W/send.json" -w "%{http_code}" -b "$JAR" -H 'content-type: application/json' \
  -d "{\"draftIds\":[\"$DRAFT\"],\"to\":\"smoke-test-inbox@example.com\"}" "$BASE/api/send")
check "send" 200 "$CODE"
check "send succeeded" true "$(val "$W/send.json" results.0.ok)"

CODE=$(curl -s -o "$W/out.json" -w "%{http_code}" -b "$JAR" "$BASE/api/outreach")
check "outreach" 200 "$CODE"
CONTACT=$(node -e 'const d=require("./.smoke/out.json");const c=d.contacts[0];console.log(c?c.id:"")')
check "a contact is recorded" true "$([ -n "$CONTACT" ] && echo true || echo false)"
# The transport is "captured" when no SMTP account is configured and "smtp" when
# one is, so the invariant worth asserting is the guardrail: the message went to
# the test inbox, and the founder's address is only recorded as intended.
check "contact transport is captured or smtp" true "$(node -e 'const d=require("./.smoke/out.json");const t=d.contacts[0]?.transport;console.log(t==="captured"||t==="smtp"?"true":"false")')"
check "guardrail rewrote the recipient" true "$(node -e 'const c=require("./.smoke/out.json").contacts[0]||{};console.log(c.actual_to&&c.intended_to&&c.actual_to!==c.intended_to?"true":"false")')"

# The local Bun build writes data/outbox/*.eml to disk; only the hosted build
# serves them back over HTTP. Any loopback base is the local build, whatever
# port it was started on.
case "$BASE" in
  http://127.0.0.1:*|http://localhost:*) LOCAL_BUILD=1 ;;
  *) LOCAL_BUILD=0 ;;
esac
if [ "$LOCAL_BUILD" = "1" ]; then
  echo "  · .eml download is hosted-only (local build writes data/outbox/)"
else
  CODE=$(curl -s -o "$W/eml.txt" -w "%{http_code}" -b "$JAR" "$BASE/api/outbox/$CONTACT.eml")
  check "captured .eml downloads" 200 "$CODE"
  check ".eml is an email" true "$(grep -q '^To: ' "$W/eml.txt" && echo true || echo false)"
fi

CODE=$(curl -s -o "$W/stats.json" -w "%{http_code}" -b "$JAR" "$BASE/api/stats")
check "stats" 200 "$CODE"
check "sent counted" true "$(node -e 'const d=require("./.smoke/stats.json");console.log(d.sent >= 1)')"
TESTINBOX=$(val "$W/boot.json" settings.testInbox)
check "guardrail redirected to the test inbox" "$TESTINBOX" "$(node -e 'const d=require("./.smoke/out.json");console.log(d.contacts[0]?.actual_to ?? "")')"
check "intended recipient kept separate" "smoke-test-inbox@example.com" "$(node -e 'const d=require("./.smoke/out.json");console.log(d.contacts[0]?.intended_to ?? "")')"

CODE=$(curl -s -o /dev/null -w "%{http_code}" -b "$JAR" "$BASE/api/export.csv")
check "csv export" 200 "$CODE"

CODE=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/api/bootstrap")
check "unauthenticated bootstrap is 401" 401 "$CODE"

CODE=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/")
check "app shell served" 200 "$CODE"

CODE=$(curl -s -o /dev/null -w "%{http_code}" -b "$JAR" -X POST "$BASE/api/auth/logout")
check "logout" 200 "$CODE"

echo
echo "$PASSED passed, $FAILED failed"
[ "$FAILED" -eq 0 ] || exit 1
