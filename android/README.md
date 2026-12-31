# NEPSE Stock — Android

Android build of NEPSE Stock. Created by Ravi Yadav
(github.com/08raviyadav). MIT — see `../LICENSE` and `../NOTICE`.

- Same features and local data model as the web app, bundled in the APK.
- Internet is used only to fetch market data from ShareSansar; watchlist,
  portfolio and alerts never leave the phone. No account, ads or analytics.
- The native shell provides a fetch bridge (session cookies included) so
  the bundled web app can read ShareSansar without CORS limits.

## Build

Requires an Android SDK (platform + build-tools), JDK 17+ and Pillow once
for icons:

```sh
python3 ../tools/make-icons.py
bash build-apk.sh
```

Produces `NepseStock-<version>.apk`, signed with the persistent keystore at
`~/workspace/.nepse-stock-signing/nepse-stock.keystore` (override with
`NEPSE_STOCK_KEYSTORE`). Back that file up privately and never commit it:
Android only updates an installed app (keeping its data) when the package
name and signing certificate match. Every release must increase
`android:versionCode`.
