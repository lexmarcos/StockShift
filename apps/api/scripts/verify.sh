#!/usr/bin/env bash
# Smoke test against the real running server (not the test harness):
# migrate, boot, call the routes, check headers and JSON logs, shut down.
# Usage: scripts/verify.sh            exits non-zero on the first failure.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../../../scripts/memory-cap.sh"
cap_memory 6G "$@"
. "$(dirname "${BASH_SOURCE[0]}")/env.sh"

LOG_FILE="$(mktemp -t stockshift-verify.XXXXXX.log)"
# Photos uploaded by this run go to a throwaway directory, not var/media.
MEDIA_TMP="$(mktemp -d -t stockshift-verify-media.XXXXXX)"
BASE_URL="http://${BIND_ADDR}"
SERVER_PID=""

stop_server() {
  [[ -n "$SERVER_PID" ]] && kill "$SERVER_PID" 2>/dev/null && wait "$SERVER_PID" 2>/dev/null || true
  rm -rf "$MEDIA_TMP"
}
trap stop_server EXIT

fail() {
  echo "FAIL: $*" >&2
  echo "--- server log ($LOG_FILE) ---" >&2
  tail -n 30 "$LOG_FILE" >&2
  exit 1
}

expect_status() { # <path> <expected-status>
  local status
  status="$(curl -s -o /dev/null -w '%{http_code}' "$BASE_URL$1")"
  [[ "$status" == "$2" ]] || fail "GET $1 returned $status, expected $2"
  echo "ok   GET $1 -> $status"
}

cargo build -q -p stockshift-server
./target/debug/stockshift-server migrate
# Signups are limited per client IP and every run comes from 127.0.0.1, so
# repeated runs would hit the limit. Like a deployment behind our proxy, the
# server trusts X-Forwarded-For here and each run sends its own client IP.
# Photos stay local, photo reading and payment links stay off whatever .env
# says: a smoke test must never write to the real bucket, pay for a model
# call or make a link in the real InfinitePay account.
TRUST_X_FORWARDED_FOR=true MEDIA_DIR="$MEDIA_TMP" PHOTO_STORAGE=local OPENAI_API_KEY= \
  OPENROUTER_API_KEY= INFINITEPAY_API_KEY= \
  ./target/debug/stockshift-server serve >"$LOG_FILE" 2>&1 &
SERVER_PID=$!

for _ in $(seq 1 50); do
  curl -sf "$BASE_URL/health/live" >/dev/null && break
  kill -0 "$SERVER_PID" 2>/dev/null || fail "server exited during startup"
  sleep 0.1
done

expect_status /health/live 200
expect_status /health/ready 200
expect_status /does-not-exist 404

curl -si "$BASE_URL/health/live" | grep -qi '^x-request-id: ' || fail "response has no x-request-id header"
echo "ok   x-request-id header present"

# --- auth flow, as the browser does it (Origin from ALLOWED_ORIGINS) ---
ORIGIN="${ALLOWED_ORIGINS%%,*}"
[[ -n "$ORIGIN" ]] || fail "ALLOWED_ORIGINS is empty in .env"
RUN_ID="$(date +%s%N)"                  # the dev DB persists between runs
EMAIL="verify-$RUN_ID@stockshift.test"
CLIENT_IP="$(printf '2001:db8::%x:%x:%x:%x' $((RUN_ID >> 48 & 0xffff)) $((RUN_ID >> 32 & 0xffff)) \
  $((RUN_ID >> 16 & 0xffff)) $((RUN_ID & 0xffff)))" # documentation prefix, unique per run
PASSWORD="verify-secret-$RANDOM$RANDOM$RANDOM"
JAR="$(mktemp -t stockshift-verify-jar.XXXXXX)"
SIGNUP_JAR="$(mktemp -t stockshift-verify-jar.XXXXXX)"

write() { # <expected-status> <path> <jar> [json-body]; extra args go to curl
  local expected="$1" path="$2" jar="$3" body="${4:-}" status
  status="$(curl -s -o /dev/null -w '%{http_code}' -X POST -b "$jar" -c "$jar" \
    -H "Origin: $ORIGIN" -H "X-Forwarded-For: $CLIENT_IP" -H 'Content-Type: application/json' \
    ${body:+-d "$body"} "$BASE_URL$path")"
  [[ "$status" == "$expected" ]] || fail "POST $path returned $status, expected $expected"
  echo "ok   POST $path -> $status"
}

me_status() { curl -s -o /dev/null -w '%{http_code}' -b "$1" "$BASE_URL/auth/me"; }

write 201 /auth/signup "$SIGNUP_JAR" \
  "{\"company_name\":\"Verify Co\",\"display_name\":\"Verify\",\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}"
TOKEN="$(awk '$6 == "stockshift_session" { print $7 }' "$SIGNUP_JAR")"
[[ ${#TOKEN} == 43 ]] || fail "signup set no session cookie"
ME_EMAIL="$(curl -s -b "$SIGNUP_JAR" "$BASE_URL/auth/me" | jq -r .email)"
[[ "$ME_EMAIL" == "$EMAIL" ]] || fail "GET /auth/me returned email $ME_EMAIL, expected $EMAIL"
echo "ok   GET /auth/me -> $ME_EMAIL"

write 204 /auth/login "$JAR" "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}"
[[ "$(me_status "$JAR")" == 200 ]] || fail "login session can't reach /auth/me"
cp "$JAR" "$JAR.before-logout"
write 204 /auth/logout "$JAR"
[[ "$(me_status "$JAR.before-logout")" == 401 ]] || fail "session still valid after logout"
echo "ok   logged-out session answers 401"

# --- password change, as on a first login with a temporary password ---
NEW_PASSWORD="verify-new-secret-$RANDOM$RANDOM$RANDOM"
OTHER_JAR="$(mktemp -t stockshift-verify-jar.XXXXXX)"
write 204 /auth/login "$OTHER_JAR" "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}"
OTHER_TOKEN="$(awk '$6 == "stockshift_session" { print $7 }' "$OTHER_JAR")"
[[ ${#OTHER_TOKEN} == 43 ]] || fail "login set no session cookie"
DB_URL_REST="${DATABASE_URL#*://}"
DB_USER="${DB_URL_REST%%[:@]*}"
DB_NAME="${DB_URL_REST##*/}"
DB_NAME="${DB_NAME%%\?*}"
docker compose -p stockshift exec -T postgres psql -U "$DB_USER" -d "$DB_NAME" -qtAc \
  "UPDATE users SET must_change_password = true WHERE email = '$EMAIL'" >/dev/null \
  || fail "could not flag $EMAIL for a password change"
must_change() { curl -s -b "$1" "$BASE_URL/auth/me" | jq -r .must_change_password; }
[[ "$(must_change "$SIGNUP_JAR")" == true ]] || fail "/auth/me does not report the pending change"
write 422 /auth/password "$SIGNUP_JAR" \
  "{\"current_password\":\"wrong-$PASSWORD\",\"new_password\":\"$NEW_PASSWORD\"}"
write 204 /auth/password "$SIGNUP_JAR" \
  "{\"current_password\":\"$PASSWORD\",\"new_password\":\"$NEW_PASSWORD\"}"
[[ "$(must_change "$SIGNUP_JAR")" == false ]] || fail "password change left must_change_password set"
echo "ok   password change kept this session and cleared must_change_password"
[[ "$(me_status "$OTHER_JAR")" == 401 ]] || fail "another session survived the password change"
echo "ok   the user's other session answers 401"
write 401 /auth/login "$OTHER_JAR" "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}"
write 204 /auth/login "$OTHER_JAR" "{\"email\":\"$EMAIL\",\"password\":\"$NEW_PASSWORD\"}"
NEW_TOKEN="$(awk '$6 == "stockshift_session" { print $7 }' "$OTHER_JAR")"
[[ ${#NEW_TOKEN} == 43 ]] || fail "login with the new password set no session cookie"
rm -f "$OTHER_JAR"

# --- user management: create -> temporary password -> forced change -> disable ---
api() { # <method> <expected-status> <path> <jar> [json-body]; prints the response body
  local method="$1" expected="$2" path="$3" jar="$4" body="${5:-}" out status
  out="$(mktemp -t stockshift-verify-body.XXXXXX)"
  status="$(curl -s -o "$out" -w '%{http_code}' -X "$method" -b "$jar" -c "$jar" \
    -H "Origin: $ORIGIN" -H "X-Forwarded-For: $CLIENT_IP" -H 'Content-Type: application/json' \
    ${body:+-d "$body"} "$BASE_URL$path")"
  [[ "$status" == "$expected" ]] || { rm -f "$out"; fail "$method $path returned $status, expected $expected"; }
  echo "ok   $method $path -> $status" >&2
  cat "$out"
  rm -f "$out"
}
MEMBER_EMAIL="verify-member-$RUN_ID@stockshift.test"
MEMBER_JAR="$(mktemp -t stockshift-verify-jar.XXXXXX)"
SELLER_ROLE="$(api GET 200 /roles "$SIGNUP_JAR" | jq -r '.[] | select(.system_key == "seller") | .id')"
CREATED="$(api POST 201 /users "$SIGNUP_JAR" \
  "{\"email\":\"$MEMBER_EMAIL\",\"display_name\":\"Member\",\"role_ids\":[\"$SELLER_ROLE\"]}")"
MEMBER_ID="$(jq -r .user.id <<<"$CREATED")"
TEMP_PASSWORD="$(jq -r .temporary_password <<<"$CREATED")"
[[ "$TEMP_PASSWORD" =~ ^[a-z2-9]{4}(-[a-z2-9]{4}){3}$ ]] || fail "POST /users returned no temporary password"
write 204 /auth/login "$MEMBER_JAR" "{\"email\":\"$MEMBER_EMAIL\",\"password\":\"$TEMP_PASSWORD\"}"
MEMBER_TOKEN="$(awk '$6 == "stockshift_session" { print $7 }' "$MEMBER_JAR")"
[[ "$(must_change "$MEMBER_JAR")" == true ]] || fail "a temporary password did not require a change"
api GET 403 /roles "$MEMBER_JAR" | jq -e '.detail == "password change required"' >/dev/null \
  || fail "a pending password change did not block the member"
MEMBER_PASSWORD="verify-member-secret-$RANDOM$RANDOM$RANDOM"
write 204 /auth/password "$MEMBER_JAR" \
  "{\"current_password\":\"$TEMP_PASSWORD\",\"new_password\":\"$MEMBER_PASSWORD\"}"
[[ "$(me_status "$MEMBER_JAR")" == 200 && "$(must_change "$MEMBER_JAR")" == false ]] \
  || fail "the member's session did not survive the forced change"
echo "ok   member replaced the temporary password and kept the session"
# --- company settings: everyone reads them, settings.manage changes them ---
[[ "$(api GET 200 /company/settings "$MEMBER_JAR" | jq -r .units_per_roll_label)" == 1 ]] \
  || fail "a new company does not print 1 unit per roll label"
api PATCH 403 /company/settings "$MEMBER_JAR" '{"units_per_roll_label":2}' >/dev/null
api PATCH 422 /company/settings "$SIGNUP_JAR" '{"units_per_roll_label":3}' >/dev/null
api PATCH 200 /company/settings "$SIGNUP_JAR" '{"units_per_roll_label":2}' >/dev/null
[[ "$(api GET 200 /company/settings "$MEMBER_JAR" | jq -r .units_per_roll_label)" == 2 ]] \
  || fail "the owner's choice of 2 per roll label did not reach the seller"
echo "ok   company settings: a seller reads them, only the owner changes them"
# --- company logo: sent by the owner, printed by everyone ---
LOGO_FILE="$MEDIA_TMP/logo.png"
printf '\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR\x00\x00\x00\x06\x00\x00\x00\x03\x08\x06\x00\x00\x00\x00\x00\x00\x00' >"$LOGO_FILE"
send_logo() { # <jar> <file>; prints the body, then the status
  curl -s -w '\n%{http_code}' -X POST -b "$1" -H "Origin: $ORIGIN" -H "X-Forwarded-For: $CLIENT_IP" \
    -F "file=@$2;type=application/octet-stream" "$BASE_URL/company/logo"
}
[[ "$(send_logo "$MEMBER_JAR" "$LOGO_FILE" | tail -n1)" == 403 ]] || fail "a seller could send the company's logo"
LOGO="$(send_logo "$SIGNUP_JAR" "$LOGO_FILE")"
[[ "$(tail -n1 <<<"$LOGO")" == 200 ]] || fail "sending the logo returned $(tail -n1 <<<"$LOGO"), expected 200"
LOGO_URL="$(api GET 200 /company/settings "$MEMBER_JAR" | jq -r .logo.url)"
LOGO_HEADERS="$(curl -s -D - -o "$MEDIA_TMP/served-logo.png" -b "$MEMBER_JAR" "$BASE_URL$LOGO_URL" | tr -d '\r')"
grep -qi '^content-type: image/png$' <<<"$LOGO_HEADERS" || fail "logo served without Content-Type image/png"
cmp -s "$LOGO_FILE" "$MEDIA_TMP/served-logo.png" || fail "the served logo differs from the one sent"
[[ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE_URL$LOGO_URL")" == 401 ]] || fail "the logo was served without a session"
api DELETE 204 /company/logo "$SIGNUP_JAR" >/dev/null
api GET 404 "$LOGO_URL" "$MEMBER_JAR" >/dev/null
echo "ok   company logo: the owner sends and removes it, a seller gets the same bytes"
api POST 204 "/users/$MEMBER_ID/disable" "$SIGNUP_JAR" >/dev/null
[[ "$(me_status "$MEMBER_JAR")" == 401 ]] || fail "a disabled member's session still works"
echo "ok   disabled member's session answers 401"
write 401 /auth/login "$MEMBER_JAR" "{\"email\":\"$MEMBER_EMAIL\",\"password\":\"$MEMBER_PASSWORD\"}"
api POST 204 "/users/$MEMBER_ID/enable" "$SIGNUP_JAR" >/dev/null
[[ "$(me_status "$MEMBER_JAR")" == 401 ]] || fail "enabling revived the old session"
# Lock the member out (the disabled login above already counted once), then
# a reset must let them in at once: guesses at a replaced password don't count.
for attempt in $(seq 1 10); do
  status="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "Origin: $ORIGIN" -H "X-Forwarded-For: $CLIENT_IP" \
    -H 'Content-Type: application/json' -d "{\"email\":\"$MEMBER_EMAIL\",\"password\":\"wrong-$MEMBER_PASSWORD\"}" \
    "$BASE_URL/auth/login")"
  [[ "$status" == 429 ]] && break
  [[ "$status" == 401 ]] || fail "wrong-password login $attempt returned $status, expected 401 or 429"
done
[[ "$status" == 429 ]] || fail "the member was never locked out"
write 429 /auth/login "$MEMBER_JAR" "{\"email\":\"$MEMBER_EMAIL\",\"password\":\"$MEMBER_PASSWORD\"}"
echo "ok   member locked out, even for the right password"
RESET_PASSWORD="$(api POST 200 "/users/$MEMBER_ID/password-reset" "$SIGNUP_JAR" | jq -r .temporary_password)"
write 204 /auth/login "$MEMBER_JAR" "{\"email\":\"$MEMBER_EMAIL\",\"password\":\"$RESET_PASSWORD\"}"
echo "ok   a reset lifted the lockout"
RESET_TOKEN="$(awk '$6 == "stockshift_session" { print $7 }' "$MEMBER_JAR")"
[[ "$(must_change "$MEMBER_JAR")" == true ]] || fail "a reset password did not require a change"
echo "ok   reset issued a new temporary password"
rm -f "$MEMBER_JAR"

# --- peer takeover (strip a peer manager's roles, then reset them): both 403 ---
MANAGER_ROLE="$(api GET 200 /roles "$SIGNUP_JAR" | jq -r '.[] | select(.system_key == "manager") | .id')"
new_manager() { # <email>; prints "<id> <temporary password>"
  api POST 201 /users "$SIGNUP_JAR" \
    "{\"email\":\"$1\",\"display_name\":\"Manager\",\"role_ids\":[\"$MANAGER_ROLE\"]}" \
    | jq -r '"\(.user.id) \(.temporary_password)"'
}
read -r _ PEER_TEMP_PASSWORD <<<"$(new_manager "verify-max-$RUN_ID@stockshift.test")"
read -r PEER_ID _ <<<"$(new_manager "verify-mia-$RUN_ID@stockshift.test")"
PEER_JAR="$(mktemp -t stockshift-verify-jar.XXXXXX)"
write 204 /auth/login "$PEER_JAR" \
  "{\"email\":\"verify-max-$RUN_ID@stockshift.test\",\"password\":\"$PEER_TEMP_PASSWORD\"}"
PEER_PASSWORD="verify-peer-secret-$RANDOM$RANDOM$RANDOM"
write 204 /auth/password "$PEER_JAR" \
  "{\"current_password\":\"$PEER_TEMP_PASSWORD\",\"new_password\":\"$PEER_PASSWORD\"}"
api PATCH 403 "/users/$PEER_ID" "$PEER_JAR" '{"role_ids":[]}' | jq -e '.status == 403' >/dev/null \
  || fail "stripping a peer's roles was not a problem+json 403"
api POST 403 "/users/$PEER_ID/password-reset" "$PEER_JAR" >/dev/null
[[ "$(api GET 200 "/users/$PEER_ID" "$SIGNUP_JAR" | jq -r '.roles[0].id')" == "$MANAGER_ROLE" ]] \
  || fail "the refused demotion changed the peer's roles"
echo "ok   a manager can neither demote nor reset a peer manager"
rm -f "$PEER_JAR"

# --- catalog: product with 2 variants + barcode, photo, barcode search, price history ---
EAN="40063813$(printf '%04d' $((RUN_ID % 10000)))"  # 12 digits, check digit below
EAN_SUM=0
for i in $(seq 0 11); do
  digit="${EAN:$i:1}"
  (( i % 2 == 0 )) && EAN_SUM=$((EAN_SUM + digit)) || EAN_SUM=$((EAN_SUM + 3 * digit))
done
EAN="$EAN$(( (10 - EAN_SUM % 10) % 10 ))"
PRODUCT="$(api POST 201 /catalog/products "$SIGNUP_JAR" "{\"name\":\"Kaiak Aventura\",\"tags\":[\"Amadeirado\"],
  \"variants\":[{\"label\":\"100 ml\",\"sale_price_cents\":15990,\"barcodes\":[\"$EAN\"]},
                {\"label\":\"50 ml\",\"sale_price_cents\":9990}]}")"
PRODUCT_ID="$(jq -r .id <<<"$PRODUCT")"
VARIANT_ID="$(jq -r '.variants[] | select(.label == "100 ml") | .id' <<<"$PRODUCT")"
[[ "$(jq '.variants | length' <<<"$PRODUCT")" == 2 ]] || fail "product was not created with 2 variants"
api POST 409 /catalog/products "$SIGNUP_JAR" \
  "{\"name\":\"Outro\",\"variants\":[{\"sale_price_cents\":1,\"barcodes\":[\"$EAN\"]}]}" \
  | jq -e --arg ean "$EAN" '.detail | contains($ean) and contains("Kaiak Aventura")' >/dev/null \
  || fail "a duplicate barcode was not a 409 naming the barcode and the product"
PHOTO_FILE="$MEDIA_TMP/upload.png"
printf '\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR\x00\x00\x00\x02\x00\x00\x00\x03\x08\x06\x00\x00\x00\x00\x00\x00\x00' >"$PHOTO_FILE"
PHOTO="$(curl -s -w '\n%{http_code}' -X POST -b "$SIGNUP_JAR" -H "Origin: $ORIGIN" -H "X-Forwarded-For: $CLIENT_IP" \
  -F "file=@$PHOTO_FILE;type=application/octet-stream" "$BASE_URL/catalog/products/$PRODUCT_ID/photos")"
[[ "$(tail -n1 <<<"$PHOTO")" == 201 ]] || fail "photo upload returned $(tail -n1 <<<"$PHOTO"), expected 201"
PHOTO_URL="$(head -n1 <<<"$PHOTO" | jq -r .url)"
[[ "$(head -n1 <<<"$PHOTO" | jq -r '"\(.content_type) \(.width)x\(.height)"')" == "image/png 2x3" ]] \
  || fail "the photo was not read as a 2x3 PNG"
echo "ok   POST /catalog/products/{id}/photos -> 201 (image/png 2x3)"
PHOTO_HEADERS="$(curl -s -D - -o "$MEDIA_TMP/served.png" -b "$SIGNUP_JAR" "$BASE_URL$PHOTO_URL" | tr -d '\r')"
grep -q '^HTTP/1.1 200' <<<"$PHOTO_HEADERS" || fail "GET $PHOTO_URL did not answer 200"
grep -qi '^content-type: image/png$' <<<"$PHOTO_HEADERS" || fail "photo served without Content-Type image/png"
grep -qi '^cache-control: private, max-age=86400$' <<<"$PHOTO_HEADERS" || fail "photo served without the private cache header"
cmp -s "$PHOTO_FILE" "$MEDIA_TMP/served.png" || fail "the served photo differs from the uploaded one"
[[ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE_URL$PHOTO_URL")" == 401 ]] || fail "a photo was served without a session"
echo "ok   GET $PHOTO_URL -> same bytes, image/png, private cache; 401 without a session"
# The server runs without OPENAI_API_KEY and OPENROUTER_API_KEY (both forced
# blank at startup): reading
# is off, with the fixed detail the web hides the feature on. Never a paid call.
READING="$(curl -s -w '\n%{http_code}' -X POST -b "$SIGNUP_JAR" -H "Origin: $ORIGIN" -H "X-Forwarded-For: $CLIENT_IP" \
  -F "photo=@$PHOTO_FILE;type=image/png" "$BASE_URL/catalog/photo-readings")"
[[ "$(tail -n1 <<<"$READING")" == 503 ]] || fail "photo reading returned $(tail -n1 <<<"$READING"), expected 503"
[[ "$(head -n1 <<<"$READING" | jq -r .detail)" == "photo reading is not configured" ]] \
  || fail "the 503 detail is not the one the web recognizes"
grep -q '"photo reading off: OPENAI_API_KEY and OPENROUTER_API_KEY are not set"' "$LOG_FILE" \
  || fail "startup did not log that photo reading is off"
echo "ok   POST /catalog/photo-readings -> 503 photo reading is not configured (no key)"
FOUND="$(api GET 200 "/catalog/products?search=$EAN" "$SIGNUP_JAR")"
[[ "$(jq -r '.items[0].id' <<<"$FOUND")" == "$PRODUCT_ID" && "$(jq -r '.items[0].cover_photo.url' <<<"$FOUND")" == "$PHOTO_URL" ]] \
  || fail "searching by barcode did not find the product with its cover photo"
[[ "$(api GET 200 "/catalog/barcodes/$EAN" "$SIGNUP_JAR" | jq -r .variant.id)" == "$VARIANT_ID" ]] \
  || fail "the barcode lookup did not return the 100 ml variant"
api PATCH 200 "/catalog/variants/$VARIANT_ID" "$SIGNUP_JAR" '{"sale_price_cents":14990}' >/dev/null
[[ "$(api GET 200 "/catalog/variants/$VARIANT_ID/prices" "$SIGNUP_JAR" | jq -c '[.[].sale_price_cents]')" == "[14990,15990]" ]] \
  || fail "the price change is not in the history, newest first"
echo "ok   barcode search, scanner lookup and price history"

# --- inventory: store, entry with 2 units, lookup by QR payload, write-off, stock view ---
STORE_ID="$(api POST 201 /stores "$SIGNUP_JAR" "{\"name\":\"Loja $RUN_ID\"}" | jq -r .id)"
ENTRY_BODY="{\"store_id\":\"$STORE_ID\",\"idempotency_key\":\"$(cat /proc/sys/kernel/random/uuid)\",
  \"items\":[{\"variant_id\":\"$VARIANT_ID\",\"lot_code\":\"L-$RUN_ID\",\"expires_on\":\"2030-01-31\",
               \"quantity\":2,\"unit_cost_cents\":7990}]}"
ENTRY="$(api POST 201 /stock/entries "$SIGNUP_JAR" "$ENTRY_BODY")"
mapfile -t UNIT_CODES < <(jq -r '.items[0].unit_codes[]' <<<"$ENTRY")
CODE_RE='^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{7}$'
[[ ${#UNIT_CODES[@]} == 2 && "${UNIT_CODES[0]}" =~ $CODE_RE && "${UNIT_CODES[1]}" =~ $CODE_RE ]] \
  || fail "the entry did not return 2 unit codes"
[[ "$(api POST 200 /stock/entries "$SIGNUP_JAR" "$ENTRY_BODY" | jq -r .id)" == "$(jq -r .id <<<"$ENTRY")" ]] \
  || fail "repeating the entry's idempotency key did not return the same entry"
echo "ok   entry -> 2 unit codes; the same key again -> the same entry (200)"
api GET 200 "/stock/units/SS1:${UNIT_CODES[0]}" "$SIGNUP_JAR" \
  | jq -e --arg code "${UNIT_CODES[0]}" '.code == $code and .status == "in_stock" and .expired == false
      and .history[0].kind == "received" and .lot.expires_on == "2030-01-31"' >/dev/null \
  || fail "looking a unit up by its QR payload did not return it in stock with its history"
api GET 422 "/stock/units/${UNIT_CODES[0]:0:6}$([[ ${UNIT_CODES[0]:6} == 2 ]] && echo 3 || echo 2)" "$SIGNUP_JAR" >/dev/null
WRITE_OFF_BODY="{\"idempotency_key\":\"$(cat /proc/sys/kernel/random/uuid)\",\"store_id\":\"$STORE_ID\",
  \"unit_codes\":[\"${UNIT_CODES[1]}\"],\"reason\":\"damaged\"}"
api POST 201 /stock/write-offs "$SIGNUP_JAR" "$WRITE_OFF_BODY" >/dev/null
api POST 409 /stock/write-offs "$SIGNUP_JAR" \
  "{\"idempotency_key\":\"$(cat /proc/sys/kernel/random/uuid)\",\"store_id\":\"$STORE_ID\",
    \"unit_codes\":[\"${UNIT_CODES[1]}\"],\"reason\":\"lost\"}" \
  | jq -e --arg code "${UNIT_CODES[1]}" '.detail | contains($code) and contains("already written off")' >/dev/null \
  || fail "writing a unit off twice was not a 409 naming the unit"
api GET 200 "/stock/variants/$VARIANT_ID" "$SIGNUP_JAR" \
  | jq -e --arg store "$STORE_ID" '.stores[] | select(.store.id == $store) | .in_stock == 1 and (.lots | length) == 1' >/dev/null \
  || fail "the stock view does not count 1 unit left in the store"
api GET 200 "/stock/products?product_ids=$PRODUCT_ID" "$SIGNUP_JAR" \
  | jq -e --arg id "$PRODUCT_ID" '. == [{"product_id": $id, "in_stock": 1, "lots": 1}]' >/dev/null \
  || fail "the product list's stock does not count 1 unit in 1 lot"
api GET 200 "/stock/last-costs?variant_ids=$VARIANT_ID" "$SIGNUP_JAR" \
  | jq -e --arg id "$VARIANT_ID" '. == [{"variant_id": $id, "unit_cost_cents": 7990}]' >/dev/null \
  || fail "the variant's last recorded cost is not the entry's 7990"
echo "ok   unit lookup by SS1: code, typo -> 422, write-off once (then 409), stock view counts 1, product stock 1 un. / 1 lot, last cost 7990"

# --- transfer: 2 units to a second store, 1 received, the other returned on completion ---
JANDUIS_ID="$(api POST 201 /stores "$SIGNUP_JAR" "{\"name\":\"Janduís $RUN_ID\"}" | jq -r .id)"
MOVE_ENTRY="$(api POST 201 /stock/entries "$SIGNUP_JAR" "{\"store_id\":\"$STORE_ID\",
  \"idempotency_key\":\"$(cat /proc/sys/kernel/random/uuid)\",\"kind\":\"opening\",
  \"items\":[{\"variant_id\":\"$VARIANT_ID\",\"quantity\":2,\"unit_cost_cents\":7990}]}")"
[[ "$(jq -r .kind <<<"$ENTRY") $(jq -r .kind <<<"$MOVE_ENTRY")" == "purchase opening" ]] \
  || fail "an entry is a purchase unless it says it was already owned"
mapfile -t MOVE_CODES < <(jq -r '.items[0].unit_codes[]' <<<"$MOVE_ENTRY")
TRANSFER_ID="$(api POST 201 /stock/transfers "$SIGNUP_JAR" \
  "{\"idempotency_key\":\"$(cat /proc/sys/kernel/random/uuid)\",\"from_store_id\":\"$STORE_ID\",
    \"to_store_id\":\"$JANDUIS_ID\",\"unit_codes\":[\"${MOVE_CODES[0]}\",\"${MOVE_CODES[1]}\"]}" \
  | jq -r 'select(.status == "in_transit" and ([.units[].state] == ["in_transit", "in_transit"])) | .id')"
[[ -n "$TRANSFER_ID" ]] || fail "the transfer did not put its 2 units in transit"
api GET 200 "/stock/units/${MOVE_CODES[0]}" "$SIGNUP_JAR" \
  | jq -e '.status == "in_transit" and .store == null and .history[-1].kind == "transferred_out"' >/dev/null \
  || fail "a unit in transit is not shown as such"
api POST 200 "/stock/transfers/$TRANSFER_ID/receive" "$SIGNUP_JAR" "{\"unit_codes\":[\"SS1:${MOVE_CODES[0]}\"]}" \
  | jq -e '[.units[] | select(.state == "received")] | length == 1' >/dev/null \
  || fail "receiving 1 unit did not mark it received"
api POST 200 "/stock/transfers/$TRANSFER_ID/complete" "$SIGNUP_JAR" '{"missing":"return"}' \
  | jq -e '.status == "completed" and ([.units[].state] | sort) == ["received", "returned"]' >/dev/null \
  || fail "completing with return did not settle the unit still in transit"
api POST 409 "/stock/transfers/$TRANSFER_ID/complete" "$SIGNUP_JAR" '{"missing":"lost"}' >/dev/null
api GET 200 "/stock/units/${MOVE_CODES[0]}" "$SIGNUP_JAR" \
  | jq -e --arg store "$JANDUIS_ID" '.status == "in_stock" and .store.id == $store
      and ([.history[].kind] == ["received", "transferred_out", "transferred_in"])' >/dev/null \
  || fail "the received unit is not in stock at the destination with its history"
api GET 200 "/stock/units/${MOVE_CODES[1]}" "$SIGNUP_JAR" \
  | jq -e --arg store "$STORE_ID" '.status == "in_stock" and .store.id == $store
      and .history[-1].kind == "transfer_returned"' >/dev/null \
  || fail "the unit never received is not back in stock at the origin"
echo "ok   transfer of 2 units: 1 received at the destination, 1 back at the origin on completion (then 409)"

# --- count: one scan, close keeping what is missing ---
COUNT_ID="$(api POST 201 /stock/counts "$SIGNUP_JAR" \
  "{\"store_id\":\"$STORE_ID\",\"idempotency_key\":\"$(cat /proc/sys/kernel/random/uuid)\"}" | jq -r .id)"
api POST 200 "/stock/counts/$COUNT_ID/scans" "$SIGNUP_JAR" "{\"unit_codes\":[\"${MOVE_CODES[1]}\"]}" \
  | jq -e '.scanned_count == 1 and .expected_count == 2 and .missing_count == 1 and .scanned[0].expected' >/dev/null \
  || fail "the scan was not counted against the 2 units in stock"
api POST 200 "/stock/counts/$COUNT_ID/close" "$SIGNUP_JAR" '{"missing":"keep","bring_here":false}' \
  | jq -e --arg code "${UNIT_CODES[0]}" '.status == "closed" and .closing.missing == "keep"
      and ([.missing[].code] == [$code]) and .unexpected == []' >/dev/null \
  || fail "closing the count did not record the missing unit"
api POST 409 "/stock/counts/$COUNT_ID/scans" "$SIGNUP_JAR" "{\"unit_codes\":[\"${UNIT_CODES[0]}\"]}" >/dev/null
api GET 200 "/stock/units/${UNIT_CODES[0]}" "$SIGNUP_JAR" | jq -e '.status == "in_stock"' >/dev/null \
  || fail "keep wrote the missing unit off"
echo "ok   count: 1 scan of 2 expected, closed keeping the missing one (then read-only)"

# --- sales: customer, scan, sale (discount, 2 payments), replay, fiado without customer 422, cancel with refund ---
CUSTOMER_ID="$(api POST 201 /customers "$SIGNUP_JAR" '{"name":" Maria José ","phone":"+55 (84) 99876-5432"}' \
  | jq -r 'select(.name == "Maria José" and .phone == "84998765432") | .id')"
[[ -n "$CUSTOMER_ID" ]] || fail "the customer was not stored trimmed with the phone as digits"
api POST 409 /customers "$SIGNUP_JAR" '{"name":"Outra","phone":"084 99876 5432"}' \
  | jq -e '.detail | contains("84998765432")' >/dev/null || fail "a duplicate phone was not a 409 naming it"
api GET 200 "/sales/units/SS1:${UNIT_CODES[0]}?store_id=$STORE_ID" "$SIGNUP_JAR" \
  | jq -e '.sellable and .price_cents == 14990 and .cost_cents == 7990 and .refusal == null' >/dev/null \
  || fail "the selling screen's lookup did not show the unit sellable at 149,90"
SALE_BODY="{\"store_id\":\"$STORE_ID\",\"idempotency_key\":\"$(cat /proc/sys/kernel/random/uuid)\",
  \"unit_codes\":[\"SS1:${UNIT_CODES[0]}\",\"${MOVE_CODES[1]}\"],\"customer_id\":\"$CUSTOMER_ID\",
  \"discount\":{\"cents\":980},\"payments\":[{\"method\":\"pix\",\"amount_cents\":20000},
  {\"method\":\"credit_card\",\"amount_cents\":9000,\"card_installments\":3}]}"
SALE="$(api POST 201 /sales "$SIGNUP_JAR" "$SALE_BODY")"
jq -e '.subtotal_cents == 29980 and .discount_cents == 980 and .total_cents == 29000
    and .profit_cents == 13020 and .customer.name == "Maria José" and (.lines | length) == 2
    and [.payments[].card_installments] == [null, 3]' <<<"$SALE" >/dev/null \
  || fail "the sale was not priced 2 x 149,90 - 9,80 = 290,00 with its profit"
SALE_ID="$(jq -r .id <<<"$SALE")"
[[ "$(api POST 200 /sales "$SIGNUP_JAR" "$SALE_BODY" | jq -r .id)" == "$SALE_ID" ]] \
  || fail "repeating the sale's idempotency key did not return the same sale"
api POST 422 /sales "$SIGNUP_JAR" "{\"store_id\":\"$STORE_ID\",\"idempotency_key\":\"$(cat /proc/sys/kernel/random/uuid)\",
  \"unit_codes\":[\"${UNIT_CODES[0]}\"],\"payments\":[{\"method\":\"credit_card\",\"amount_cents\":14990}]}" \
  | jq -e '.detail | startswith("payments[0].card_installments is required")' >/dev/null \
  || fail "a credit card without its installments was not refused with a 422"
api POST 422 /sales "$SIGNUP_JAR" "{\"store_id\":\"$STORE_ID\",\"idempotency_key\":\"$(cat /proc/sys/kernel/random/uuid)\",
  \"unit_codes\":[\"${UNIT_CODES[0]}\"],\"payments\":[{\"method\":\"fiado\",\"amount_cents\":14990,
  \"installments\":{\"count\":2,\"first_due_on\":\"2099-01-01\"}}]}" \
  | jq -e '.detail == "fiado needs a customer: set customer_id"' >/dev/null \
  || fail "fiado without a customer was not refused with a 422"
api GET 200 "/stock/units/${UNIT_CODES[0]}" "$SIGNUP_JAR" \
  | jq -e --arg sale "$SALE_ID" '.status == "sold" and .history[-1].reference == {"kind": "sale", "id": $sale}' >/dev/null \
  || fail "the sold unit does not name its sale"
echo "ok   sale of 2 units: 290,00 after the discount, profit 130,20; same key -> same sale; fiado without customer -> 422"
api POST 200 "/sales/$SALE_ID/cancel" "$SIGNUP_JAR" '{"refunds":[{"method":"pix","amount_cents":29000}],"reason":"Desistiu"}' \
  | jq -e '.status == "cancelled" and .cancellation.refunds == [{"method":"pix","amount_cents":29000}]
      and ([.lines[].returned] == [true, true])' >/dev/null \
  || fail "cancelling did not record the refund and give the units back"
api POST 409 "/sales/$SALE_ID/cancel" "$SIGNUP_JAR" '{"refunds":[{"method":"pix","amount_cents":29000}]}' >/dev/null
api GET 200 "/stock/units/${UNIT_CODES[0]}" "$SIGNUP_JAR" \
  | jq -e '.status == "in_stock" and .history[-1].kind == "returned"' >/dev/null \
  || fail "the cancelled sale's unit is not back in stock"
echo "ok   cancel: refund recorded, units back in stock (then 409)"

# --- a sale typed in 3 days late: its day comes back, orders the list and is refused ahead of today ---
LATE_DAY="$(TZ=America/Fortaleza date -d '3 days ago' +%F)"
late_sale() { # <sold_on>; prints a sale body for the first unit
  printf '{"store_id":"%s","idempotency_key":"%s","unit_codes":["%s"],"sold_on":"%s",
    "payments":[{"method":"pix","amount_cents":14990}]}' \
    "$STORE_ID" "$(cat /proc/sys/kernel/random/uuid)" "${UNIT_CODES[0]}" "$1"
}
api POST 422 /sales "$SIGNUP_JAR" "$(late_sale "$(TZ=America/Fortaleza date -d '2 days' +%F)")" \
  | jq -e '.detail | startswith("sold_on is ")' >/dev/null || fail "a sale dated ahead was not a 422 about sold_on"
LATE_ID="$(api POST 201 /sales "$SIGNUP_JAR" "$(late_sale "$LATE_DAY")" \
  | jq -er --arg day "$LATE_DAY" 'select(.sold_on == $day and (.sold_at[:10] > $day)) | .id')" \
  || fail "the late sale did not keep its day apart from the instant it was recorded"
api GET 200 /sales "$SIGNUP_JAR" \
  | jq -e --arg id "$LATE_ID" '.items[-1].id == $id and ([.items[].sold_on] | . == (sort | reverse))' >/dev/null \
  || fail "the list does not put the late sale under its own day"
api POST 200 "/sales/$LATE_ID/cancel" "$SIGNUP_JAR" '{"refunds":[{"method":"pix","amount_cents":14990}]}' >/dev/null
echo "ok   sale typed in 3 days late: sold_on kept, listed under its day; a day ahead -> 422"

# --- fiado: 3 installments, a partial payment, the late list, a cancel refunding what was received ---
TODAY="$(TZ=America/Fortaleza date +%F)" # the server's clock is the real one
FIADO="$(api POST 201 /sales "$SIGNUP_JAR" "{\"store_id\":\"$STORE_ID\",
  \"idempotency_key\":\"$(cat /proc/sys/kernel/random/uuid)\",\"unit_codes\":[\"${UNIT_CODES[0]}\"],
  \"customer_id\":\"$CUSTOMER_ID\",\"payments\":[{\"method\":\"pix\",\"amount_cents\":2990},
  {\"method\":\"fiado\",\"amount_cents\":12000,\"installments\":{\"count\":3,\"first_due_on\":\"$TODAY\"}}]}")"
FIADO_ID="$(jq -r .id <<<"$FIADO")"
jq -e --arg today "$TODAY" '([.fiado.installments[] | [.number, .amount_cents, .state]]
    == [[1, 4000, "open"], [2, 4000, "open"], [3, 4000, "open"]])
    and .fiado.installments[0].due_on == $today and .fiado.open_cents == 12000' <<<"$FIADO" >/dev/null \
  || fail "the fiado sale did not get 3 open installments of 40,00 from today"
PAYMENT_BODY="{\"store_id\":\"$STORE_ID\",\"idempotency_key\":\"$(cat /proc/sys/kernel/random/uuid)\",
  \"method\":\"pix\",\"amount_cents\":5000,\"note\":\"Pagou parte\"}"
RECEIPT="$(api POST 201 "/customers/$CUSTOMER_ID/payments" "$SIGNUP_JAR" "$PAYMENT_BODY")"
jq -e '[.allocations[] | [.number, .amount_cents]] == [[1, 4000], [2, 1000]]' <<<"$RECEIPT" >/dev/null \
  || fail "a payment of 50,00 did not settle the first installment and 10,00 of the second"
[[ "$(api POST 200 "/customers/$CUSTOMER_ID/payments" "$SIGNUP_JAR" "$PAYMENT_BODY" | jq -r .id)" == "$(jq -r .id <<<"$RECEIPT")" ]] \
  || fail "repeating the payment's idempotency key did not return the same receipt"
api POST 422 "/customers/$CUSTOMER_ID/payments" "$SIGNUP_JAR" "{\"store_id\":\"$STORE_ID\",
  \"idempotency_key\":\"$(cat /proc/sys/kernel/random/uuid)\",\"method\":\"cash\",\"amount_cents\":7001}" \
  | jq -e '.detail == "a payment of 7001 cents is more than the 7000 cents the customer owes"' >/dev/null \
  || fail "paying more than owed was not a 422 naming both amounts"
api GET 200 "/customers/$CUSTOMER_ID/account" "$SIGNUP_JAR" \
  | jq -e '.balance_cents == 7000 and .late_cents == 0
      and ([.installments[].installment.state] == ["paid", "open", "open"]) and (.payments | length) == 1' >/dev/null \
  || fail "the account does not show 70,00 owed with the first installment paid"
echo "ok   fiado sale in 3 installments; 50,00 paid oldest first (same key -> same receipt); 70,01 -> 422"
api GET 200 /receivables/late "$SIGNUP_JAR" | jq -e '.items == []' >/dev/null \
  || fail "something is late on the day it was sold"
# Nothing can be late on the real clock yet: move this sale's due dates
# 100 days back, as the superuser (the app role can't touch installments).
docker compose -p stockshift exec -T postgres psql -U "$DB_USER" -d "$DB_NAME" -qtAc \
  "UPDATE sale_installments SET due_on = due_on - 100 WHERE sale_id = '$FIADO_ID'" >/dev/null \
  || fail "could not move the installments' due dates back"
api GET 200 /receivables/late "$SIGNUP_JAR" \
  | jq -e --arg id "$CUSTOMER_ID" '.items == [.items[] | select(.customer.id == $id)]
      and .items[0].late_cents == 7000 and .items[0].late_installments == 2 and .items[0].days_late > 60' >/dev/null \
  || fail "the late list does not show the customer with 70,00 late in 2 installments"
echo "ok   late list: empty on the day of the sale; 70,00 in 2 installments once their dates passed"
api POST 422 "/sales/$FIADO_ID/cancel" "$SIGNUP_JAR" '{"refunds":[{"method":"pix","amount_cents":2990}]}' \
  | jq -e '.detail == "refunds add up to 2990 cents but 7990 cents were received"' >/dev/null \
  || fail "a refund leaving out what the customer paid was not refused"
api POST 200 "/sales/$FIADO_ID/cancel" "$SIGNUP_JAR" \
  '{"refunds":[{"method":"pix","amount_cents":2990},{"method":"cash","amount_cents":5000}]}' \
  | jq -e '.status == "cancelled" and ([.fiado.installments[].state] == ["voided", "voided", "voided"])' >/dev/null \
  || fail "cancelling the fiado sale did not void its installments"
api GET 200 "/customers/$CUSTOMER_ID/account" "$SIGNUP_JAR" | jq -e '.balance_cents == 0' >/dev/null \
  || fail "the customer still owes after the sale was cancelled"
echo "ok   cancel: 29,90 + 50,00 received refunded, installments voided, nothing owed"

# --- card charge: created, returned by a browser with no session, approved, pays one sale ---
CHARGE_BODY="{\"store_id\":\"$STORE_ID\",\"idempotency_key\":\"$(cat /proc/sys/kernel/random/uuid)\",
  \"method\":\"credit_card\",\"amount_cents\":14990,\"installments\":3}"
CHARGE="$(api POST 201 /card-charges "$SIGNUP_JAR" "$CHARGE_BODY")"
CHARGE_ID="$(jq -r .id <<<"$CHARGE")"
CHARGE_REF="$(jq -r .order_ref <<<"$CHARGE")"
[[ "$CHARGE_REF" =~ ^ss-[2-9a-kmnp-z]{19}$ ]] || fail "the charge has no order_ref of our shape"
[[ "$(api POST 200 /card-charges "$SIGNUP_JAR" "$CHARGE_BODY" | jq -r .order_ref)" == "$CHARGE_REF" ]] \
  || fail "repeating the charge's idempotency key did not return the same charge"
CHARGE_NSU="$(cat /proc/sys/kernel/random/uuid)"
CHARGE_AUT="VERIFY$RANDOM$RANDOM"
NO_JAR=/dev/null # Safari's return: our origin, no cookie
charge_return() { # <order_ref> <aut>; prints the JSON body
  printf '{"order_ref":"%s","nsu":"%s","aut":"%s","card_brand":"visa"}' "$1" "$CHARGE_NSU" "$2"
}
write 204 /card-charge-returns "$NO_JAR" "$(charge_return "$CHARGE_REF" "$CHARGE_AUT")"
write 204 /card-charge-returns "$NO_JAR" "$(charge_return "$CHARGE_REF" "AGAIN1")"
write 204 /card-charge-returns "$NO_JAR" "$(charge_return "ss-2222222222222222222" "$CHARGE_AUT")"
write 422 /card-charge-returns "$NO_JAR" "$(charge_return "$CHARGE_REF" "$CHARGE_AUT;")"
api GET 200 "/card-charges/$CHARGE_ID" "$SIGNUP_JAR" \
  | jq -e --arg nsu "$CHARGE_NSU" --arg aut "$CHARGE_AUT" '.status == "open" and .codes.nsu == $nsu
      and .codes.aut == $aut and .codes.card_brand == "visa" and .sale_id == null' >/dev/null \
  || fail "the charge does not show the first return's codes, still open"
echo "ok   card charge: public return without a session keeps the first codes; unknown ref -> the same 204; still open"
charge_sale() { # prints a sale body for the unit, paid with the charge
  printf '{"store_id":"%s","idempotency_key":"%s","unit_codes":["%s"],"payments":[{"method":"credit_card","amount_cents":14990,"charge_id":"%s"}]}' \
    "$STORE_ID" "$(cat /proc/sys/kernel/random/uuid)" "$1" "$CHARGE_ID"
}
api POST 409 /sales "$SIGNUP_JAR" "$(charge_sale "${UNIT_CODES[0]}")" \
  | jq -e --arg id "$CHARGE_ID" '.detail == "card charge \($id) can\u0027t pay this sale: it wasn\u0027t approved yet"' >/dev/null \
  || fail "a charge nobody approved paid a sale"
charge_listed() { # <expected JSON>: [status, aut] of each charge without a sale
  api GET 200 "/card-charges?store_id=$STORE_ID&unused=true" "$SIGNUP_JAR" \
    | jq -e --argjson expected "$1" '[.items[] | [.status, .codes.aut]] == $expected' >/dev/null
}
charge_listed "[[\"open\",\"$CHARGE_AUT\"]]" || fail "a charge nobody answered is not listed with its codes"
for step in approve:approved decline:declined approve:approved; do # a wrong answer, undone
  api POST 200 "/card-charges/$CHARGE_ID/${step%%:*}" "$SIGNUP_JAR" \
    | jq -e --arg status "${step##*:}" '.status == $status' >/dev/null || fail "${step%%:*} did not leave the charge ${step##*:}"
  [[ "$step" != decline:* ]] || charge_listed '[]' || fail "a declined charge is listed as money without a sale"
done
charge_listed "[[\"approved\",\"$CHARGE_AUT\"]]" || fail "the approved charge is not listed as money without a sale"
CHARGE_SALE="$(api POST 201 /sales "$SIGNUP_JAR" "$(charge_sale "${UNIT_CODES[0]}")")"
CHARGE_SALE_ID="$(jq -r .id <<<"$CHARGE_SALE")"
jq -e --arg id "$CHARGE_ID" --arg aut "$CHARGE_AUT" '.payments[0].charge.id == $id
    and .payments[0].charge.aut == $aut and .payments[0].charge.installments == 3' <<<"$CHARGE_SALE" >/dev/null \
  || fail "the sale's payment does not show its card charge"
api POST 409 /sales "$SIGNUP_JAR" "$(charge_sale "${MOVE_CODES[1]}")" \
  | jq -e --arg sale "$CHARGE_SALE_ID" '.detail | endswith("it already paid sale \($sale)")' >/dev/null \
  || fail "one charge paid two sales"
for undo in refund decline; do
  api POST 409 "/card-charges/$CHARGE_ID/$undo" "$SIGNUP_JAR" \
    | jq -e --arg sale "$CHARGE_SALE_ID" '.detail | endswith("it paid sale \($sale)")' >/dev/null \
    || fail "a charge that paid a sale took a $undo"
done
charge_listed '[]' || fail "a charge that paid a sale is still listed as unused"
echo "ok   card charge: listed while open and approved, a wrong answer undone, pays one sale (a second, a refund, a decline -> 409)"

# --- reports: they agree with the sales, the late list and the stock this run made ---
MONTH="$(api GET 200 /reports/month "$SIGNUP_JAR")"
PERIOD="from=$(jq -r .current.period.from <<<"$MONTH")&to=$(jq -r .current.period.to <<<"$MONTH")"
MONTH_SOLD="$(api GET 200 /sales "$SIGNUP_JAR" | jq --argjson month "$MONTH" '[.items[]
  | select(.status == "completed" and .sold_on >= $month.current.period.from) | .total_cents] | add')"
jq -e --argjson sold "$MONTH_SOLD" '.current.sold_cents == $sold and .current.sold_cents > 0
    and .today.sold_cents > 0 and .current.received.by_card_cents >= 14990
    and (.current.received | .total_cents == .from_sales_cents + .from_fiado_cents - .refunded_cents)' \
  <<<"$MONTH" >/dev/null || fail "the month report does not add up the run's sales"
for by in brand product; do
  api GET 200 "/reports/sales-by-$by?$PERIOD&order_by=profit" "$SIGNUP_JAR" \
    | jq -e --argjson month "$MONTH" '.total.net_cents == $month.current.sold_cents
        and .total.profit_cents == $month.current.profit_cents
        and ([.items[].sold.units] | add) == .total.units' >/dev/null \
    || fail "the sales by $by do not add up to the month"
done
api GET 200 /reports/fiado "$SIGNUP_JAR" \
  | jq -e '.balance_cents == 0 and .items == []' >/dev/null || fail "a voided fiado is still in the report"
STOCKED="$(api GET 200 /stock/overview "$SIGNUP_JAR" | jq '[.items[].in_stock] | add')"
api GET 200 /reports/stock-value "$SIGNUP_JAR" \
  | jq -e --argjson units "$STOCKED" '.total | .sellable.units + .expired.units == $units
      and .sellable.cost_cents > 0' >/dev/null || fail "the stock value does not count the units in stock"
api GET 200 "/reports/losses?$PERIOD" "$SIGNUP_JAR" \
  | jq -e '.lost.units == ([.reasons[] | select(.is_loss) | .total.units] | add)
      and .lost.units + .given_or_used.units > 0' >/dev/null || fail "the run's write-off is not in the losses"
api GET 200 /reports/expiring "$SIGNUP_JAR" \
  | jq -e '[.groups[].group] == ["expired", "within_30_days", "within_60_days", "within_90_days"]' >/dev/null \
  || fail "the expiry report does not have its four groups"
api GET 200 "/reports/running-low?store_id=$STORE_ID" "$SIGNUP_JAR" \
  | jq -e 'all(.items[]; .sold_units >= 2 and 2 * (.available_units + .incoming_units) <= .sold_units)' >/dev/null \
  || fail "something not running low is listed"
api GET 404 "/reports/month?store_id=$(cat /proc/sys/kernel/random/uuid)" "$SIGNUP_JAR" >/dev/null
api GET 422 "/reports/losses?from=2020-01-01&to=2026-01-01" "$SIGNUP_JAR" >/dev/null
api GET 401 /reports/month "$NO_JAR" >/dev/null
echo "ok   reports: month = its sales = by brand = by product; fiado, stock value, losses, expiry, running low"

# --- payment links: off ---
# The server runs without INFINITEPAY_API_KEY (forced blank at startup):
# charging by link is off, as the web reads it.
api GET 200 /payment-links/availability "$SIGNUP_JAR" \
  | jq -e '. == {"available": false, "automatic": false}' >/dev/null \
  || fail "payment links are not reported as off"
api POST 503 /payment-links "$SIGNUP_JAR" \
  "{\"store_id\":\"$STORE_ID\",\"idempotency_key\":\"$(cat /proc/sys/kernel/random/uuid)\",
    \"unit_codes\":[\"${MOVE_CODES[1]}\"]}" \
  | jq -e '.detail == "payment links are not configured"' >/dev/null \
  || fail "the 503 detail is not the one the web recognizes"
grep -q '"payment links off: INFINITEPAY_API_KEY is not set"' "$LOG_FILE" || fail "startup did not log that payment links are off"
api GET 200 "/payment-links?store_id=$STORE_ID" "$SIGNUP_JAR" \
  | jq -e '. == {"items": [], "next_cursor": null}' >/dev/null || fail "a refused payment link was stored"
echo "ok   payment links: off without a key, 503 payment links are not configured"

status="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Origin: https://evil.test' \
  -H 'Content-Type: application/json' -d '{}' "$BASE_URL/auth/login")"
[[ "$status" == 403 ]] || fail "cross-origin POST /auth/login returned $status, expected 403"
echo "ok   cross-origin write -> 403"

OWNER_ROLE="$(api GET 200 /roles "$SIGNUP_JAR" | jq -r '.[] | select(.system_key == "owner") | .id')"
api PATCH 409 "/roles/$OWNER_ROLE" "$SIGNUP_JAR" '{"permissions":[]}' | jq -e '.status == 409' >/dev/null \
  || fail "emptying the owner role's permissions was not a problem+json 409"

# An unusable X-Forwarded-For falls back to the peer and is logged, truncated.
# Malformed email: answered 401 without recording an attempt for 127.0.0.1.
BAD_FORWARDED="not-an-ip-$(printf 'x%.0s' $(seq 1 200))"
status="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "Origin: $ORIGIN" -H "X-Forwarded-For: $BAD_FORWARDED" \
  -H 'Content-Type: application/json' -d '{"email":"not-an-email","password":"x"}' "$BASE_URL/auth/login")"
[[ "$status" == 401 ]] || fail "login with an invalid X-Forwarded-For returned $status, expected 401"
jq -e 'select(.level == "WARN" and .fields.entry_len? == 210 and (.fields.entry | length) == 64
  and .fields.peer == "127.0.0.1")' "$LOG_FILE" >/dev/null \
  || fail "no truncated warning for the invalid X-Forwarded-For entry"
grep -qF "$BAD_FORWARDED" "$LOG_FILE" && fail "the full X-Forwarded-For entry reached the log"
echo "ok   invalid X-Forwarded-For -> peer fallback, warning with a truncated entry"

# Signup limit: this run's signup already counts; invalid signups (422, no
# hashing) count too, until the limit answers 429 with Retry-After.
INVALID_SIGNUP='{"company_name":"Verify Co","display_name":" ","email":"x@stockshift.test","password":"verify-secret-0000"}'
for attempt in $(seq 1 30); do
  headers="$(curl -s -o /dev/null -D - -X POST -H "Origin: $ORIGIN" -H "X-Forwarded-For: $CLIENT_IP" \
    -H 'Content-Type: application/json' -d "$INVALID_SIGNUP" "$BASE_URL/auth/signup" | tr -d '\r')"
  status="$(awk 'NR == 1 { print $2 }' <<<"$headers")"
  [[ "$status" == 429 ]] && break
  [[ "$status" == 422 ]] || fail "invalid signup $attempt returned $status, expected 422 or 429"
done
[[ "$status" == 429 ]] || fail "signup limit never answered 429"
grep -qi '^retry-after: 3600$' <<<"$headers" || fail "signup 429 has no Retry-After: 3600"
echo "ok   signup limit -> 429 after $((attempt - 1)) invalid signups (422), Retry-After 3600"
rm -f "$JAR" "$JAR.before-logout" "$SIGNUP_JAR"

# Graceful shutdown (ctrl-c) stops the background pruning task cleanly.
kill -INT "$SERVER_PID"
wait "$SERVER_PID" || fail "server exited with status $? after SIGINT"
SERVER_PID=""
jq -e 'select(.fields.message? == "pruned old auth attempts")' "$LOG_FILE" >/dev/null \
  || fail "no startup run of the attempt pruning task in the log"
jq -e 'select(.fields.message? == "pruned old card charge returns")' "$LOG_FILE" >/dev/null \
  || fail "the pruning task did not prune card charge returns"
jq -e 'select(.fields.message? == "attempt pruning stopped")' "$LOG_FILE" >/dev/null \
  || fail "attempt pruning task did not stop on shutdown"
echo "ok   attempt pruning ran at startup and stopped on shutdown"

while IFS= read -r line; do
  jq -e . >/dev/null 2>&1 <<<"$line" || fail "log line is not JSON: $line"
done <"$LOG_FILE"
echo "ok   every log line is JSON ($(wc -l <"$LOG_FILE") lines)"

jq -e 'select(.span.request_id? and .fields.status?)' "$LOG_FILE" >/dev/null \
  || fail "no request log line carrying request_id and status"
echo "ok   request logs carry request_id and status"

jq -e 'select(.span.uri? == "/auth/me" and .span.tenant_id? and .span.user_id? and .fields.status?)' "$LOG_FILE" >/dev/null \
  || fail "authenticated request log lines lack tenant_id/user_id"
echo "ok   authenticated request logs carry tenant_id and user_id"

grep -qF -e "$PASSWORD" -e "$NEW_PASSWORD" -e "$TOKEN" -e "$OTHER_TOKEN" -e "$NEW_TOKEN" \
  -e "$TEMP_PASSWORD" -e "$RESET_PASSWORD" -e "$MEMBER_PASSWORD" -e "$MEMBER_TOKEN" -e "$RESET_TOKEN" \
  -e "$PEER_TEMP_PASSWORD" -e "$PEER_PASSWORD" \
  "$LOG_FILE" && fail "server log contains a password (temporary ones included) or a session token"
echo "ok   no password, temporary password or session token in the logs"

grep -qF -e "$CHARGE_REF" -e "$CHARGE_NSU" -e "$CHARGE_AUT" "$LOG_FILE" \
  && fail "server log contains a card charge's reference or codes"
echo "ok   no card charge reference or code in the logs"

rm -f "$LOG_FILE" # kept only on failure, for diagnosis
echo "verify: all checks passed"
