# Source and release boundaries

This repository is prepared from the Ragent product source. The execution
host, Android client, web workbench, account service source, TURN credential
broker source, and selected tests are included in the public tree. Deployment
credentials, production data, private operational records, and historical design
archives are excluded.

The public risk benchmark contains the Ragent-maintained boundary fixture only.
External datasets used in private evaluation are not distributed here, so its
results are not comparable to the full private benchmark.

The public tree has contributor-build and test changes on top of its
private source baseline. Those changes must be reviewed and reconciled before
the candidate is treated as a release. The public Git commit recorded on a
release, not an unpublished development checkout, will identify the public
source snapshot.

Do not assume that a published source snapshot can reproduce a particular
binary until the release notes state the build inputs, included components,
signing status, and verification result. A release may require toolchains or
service configurations that are not bundled here. In particular, production
signing keys and hosted-service credentials are never included.

Linux, macOS and Android PRoot packages default to Node.js v24.24.0. The Windows
MSI bundles the Node installation on the build PATH. Use v24.24.0 to support the
current DeepSeek Harness and Kimi Code targets. The repository includes notices
for v24.12.0 and v24.24.0. Other versions require their complete upstream
license and bundled dependency notices before packaging.

The account and relay code is available for inspection, but an independently
deployed service and a full cross-device connection have not yet been validated
from the public source. Windows currently uses the project's hosted endpoints
outside the isolated test configuration.

Desktop update checks compare the public release version and, for matching
versions, the verified internal build marker. The current public version is
0.0.2. A newer internal build can therefore be detected when the public version
does not change. Native package versions must increase for upgrades, including
the MSI product version, Debian package version and macOS bundle build number.
The in-app installer is present only in packages that include it; an older
installation must first be upgraded manually.

Linux x86-64, Linux ARM64 and macOS Apple Silicon candidate builds with a three-component
numeric public version produce an asset-specific `<artifact>.BUILDINFO.txt`
marker from the finished artifact. Development versions with `+main` do not
produce one. A release can include each marker in its notes after verifying the
asset's SHA-256 and source commit. The desktop checks the marker against the
GitHub asset digest before using the source identity to detect a replacement
under the same version. Without matching metadata, it reports that the build
identity is unavailable rather than assuming that a replacement is newer.
