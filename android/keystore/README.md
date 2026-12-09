# APK signing

`freight-baron.p12` is the project's own signing key. It is **not** committed: the file is
git-ignored and the workflow restores it from the `ANDROID_KEYSTORE_BASE64` repository secret, so a
clean clone still builds a correctly signed APK.

The key itself is not a high-value secret — the app is offline, contains no accounts, and the key
exists only so Android will install a new build over the previous one instead of demanding an
uninstall (which would delete the player's save). It is kept out of the tree because it is a
private key, and private keys in git cannot be rotated.

- alias: `freightbaron` (override with `-PfbKeyAlias` or `FB_KEY_ALIAS`)
- store/key password: **not in this repository**. CI takes them from the `ANDROID_KEYSTORE_PASSWORD`
  and `ANDROID_KEY_PASSWORD` secrets, a local build from `-PfbKeystorePassword` / `-PfbKeyPassword`
  or the matching environment variables
- type: PKCS12, RSA 2048, valid for 100 years

## Making a new key

```bash
openssl req -x509 -newkey rsa:2048 -sha256 -days 36500 -nodes \
  -keyout /tmp/fb-key.pem -out /tmp/fb-cert.pem \
  -subj "/CN=Freight Baron/O=freight-baron/C=US" -addext "keyUsage=digitalSignature,keyEncipherment"
openssl pkcs12 -export -inkey /tmp/fb-key.pem -in /tmp/fb-cert.pem -name freightbaron \
  -out android/keystore/freight-baron.p12 -passout file:/tmp/keystore-pw.txt
```

`-name` must stay `freightbaron`, or `fbKeyAlias` has to match it. Changing the key means existing
players must uninstall once — the save goes with it unless they export first.

## Setting the secrets

On GitHub: **Settings → Secrets and variables → Actions → New repository secret**. Three names:

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | the base64 of the keystore file |
| `ANDROID_KEYSTORE_PASSWORD` | the keystore (store) password |
| `ANDROID_KEY_PASSWORD` | the key password; leave it out when it matches the store password |

```bash
base64 -w0 android/keystore/freight-baron.p12   # Linux
base64 -i android/keystore/freight-baron.p12 | tr -d '\n'   # macOS
```

The workflow decodes the key into `android/keystore/freight-baron.p12` and hands both passwords to
Gradle through the environment. It fails with a named error if the key or the store password is
missing, or if the decoded key cannot be opened.

> **The key was replaced on 2026-12-09.** The earlier key file was still in the working tree, but
> its password had gone with the old tree and could not be recovered, so it could not be used. A
> new key with alias `freightbaron` replaced it and the three repository secrets were set from it.
> An install from a build before that date is signed by a different key: uninstall the old app
> once (export the save in-game first), then install the new APK.

**The key must never change for a given application id.** A different key means a different
signature, and Android will refuse the update: existing players would have to uninstall, losing
their save. Keep a copy of `freight-baron.p12` somewhere safe outside this repository.

## Building locally

A local build needs the key file itself (`android/keystore/freight-baron.p12`); the workflow's
restore step skips it when the file is already there. The password is not in this repository: read
it from the `ANDROID_KEYSTORE_PASSWORD` secret if you have access, or generate a new key as below
and set all three secrets from it. Then:

```bash
cd android
FB_KEYSTORE_PASSWORD='the store password' gradle assembleDebug -PbuildNumber=1
```

Add `FB_KEY_PASSWORD='…'` when it differs from the store password. Instead of environment
variables you can pass `-PfbKeystorePassword=… -PfbKeyPassword=…`, or keep
`fbKeystorePassword=…` in `~/.gradle/gradle.properties`, which lives outside this repository.
A task that assembles or bundles stops with a named error when the key file is present and no
password was supplied, so a forgotten password cannot silently produce an unsigned or
throwaway-signed APK. `gradle tasks` and `gradle clean` still run without one.

`android/app/build.gradle` points both `debug` and `release` at this file, and takes `versionCode`
from `-PbuildNumber` (the GitHub Actions run number), so `versionCode` only ever grows.
