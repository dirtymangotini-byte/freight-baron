# APK signing

`freight-baron.p12` is the project's own signing key. It is **not** committed: the file is
git-ignored and the workflow restores it from the `ANDROID_KEYSTORE_BASE64` repository secret, so a
clean clone still builds a correctly signed APK.

The key itself is not a high-value secret — the app is offline, contains no accounts, and the key
exists only so Android will install a new build over the previous one instead of demanding an
uninstall (which would delete the player's save). It is kept out of the tree because it is a
private key, and private keys in git cannot be rotated.

- alias: `freightbaron`
- store/key password: kept outside this repository (see below)
- type: PKCS12, RSA 2048, valid for 100 years

## Setting the secret

On GitHub: **Settings → Secrets and variables → Actions → New repository secret**, name
`ANDROID_KEYSTORE_BASE64`, value = the base64 of the keystore file:

```bash
base64 -w0 android/keystore/freight-baron.p12   # Linux
base64 -i android/keystore/freight-baron.p12 | tr -d '\n'   # macOS
```

The workflow decodes it into `android/keystore/freight-baron.p12` before Gradle runs, and fails
with a named error if the secret is missing or the decoded key cannot be opened.

**The secret must never change for a given application id.** A different key means a different
signature, and Android will refuse the update: existing players would have to uninstall, losing
their save. Keep a copy of `freight-baron.p12` somewhere safe outside this repository.

## Building locally

A local build needs the key file itself (`android/keystore/freight-baron.p12`); the workflow's
restore step skips it when the file is already there. Then:

```bash
cd android
gradle assembleDebug -PbuildNumber=1
```

`android/app/build.gradle` points both `debug` and `release` at this file, and takes `versionCode`
from `-PbuildNumber` (the GitHub Actions run number), so `versionCode` only ever grows.
