#!/usr/bin/env bash
set -euo pipefail
umask 077

input=${1:?expected a directory with the NSH packages}
output=${2:?expected an output directory}
keys=$(mktemp -d)
trap 'rm -rf "$keys"' EXIT
printf '%s' "${ANDROID_KEYSTORE_BASE64:?}" | openssl base64 -d -A > "$keys/release.p12"
printf '%s' "${ANDROID_UPLOAD_KEYSTORE_BASE64:?}" | openssl base64 -d -A > "$keys/upload.p12"
printf '%s' "${ANDROID_KEYSTORE_PASSWORD:?}" > "$keys/release.pass"
printf '%s' "${ANDROID_UPLOAD_KEYSTORE_PASSWORD:?}" > "$keys/upload.pass"
unset ANDROID_KEYSTORE_BASE64 ANDROID_UPLOAD_KEYSTORE_BASE64 ANDROID_KEYSTORE_PASSWORD ANDROID_UPLOAD_KEYSTORE_PASSWORD

mkdir "$output"
apk="$output/OxideChat.apk"
bundle="$output/OxideChat.aab"
apksigner sign --ks "$keys/release.p12" --ks-type PKCS12 --ks-key-alias "${ANDROID_KEY_ALIAS:?}" \
    --ks-pass "file:$keys/release.pass" --v4-signing-enabled false --out "$apk" "$input/OxideChat.apk"
zipalign -c -P 16 4 "$apk"
signers=$(apksigner verify --print-certs "$apk" | sed -n 's/^Signer #[0-9]* certificate SHA-256 digest: //p')
if [[ "$signers" != "${ANDROID_CERT_SHA256:?}" ]]; then
    echo 'Unexpected APK signing certificate' >&2
    exit 1
fi

cp "$input/OxideChat.aab" "$bundle"
zip -qd "$bundle" 'META-INF/MANIFEST.MF' 'META-INF/*.SF' 'META-INF/*.RSA' 'META-INF/*.DSA' 'META-INF/*.EC'
store=(-keystore "$keys/upload.p12" -storetype PKCS12 -storepass:file "$keys/upload.pass")
jarsigner "${store[@]}" "$bundle" "${ANDROID_UPLOAD_KEY_ALIAS:?}"
jarsigner -verify -strict "${store[@]}" "$bundle" "$ANDROID_UPLOAD_KEY_ALIAS"
signer=$(keytool -printcert -jarfile "$bundle" -rfc | openssl x509 -outform DER | shasum -a 256 | cut -d ' ' -f1)
if [[ "$signer" != "${ANDROID_UPLOAD_CERT_SHA256:?}" ]]; then
    echo 'Unexpected Play upload certificate' >&2
    exit 1
fi
(cd "$output" && shasum -a 256 OxideChat.apk OxideChat.aab > SHA256SUMS)
