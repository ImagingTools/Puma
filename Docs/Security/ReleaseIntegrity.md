# Release Integrity: Signed Installers and Checksums

Releases and security updates of Puma are signed, so that the products and the operators can check that a file comes
from ImagingTools and was not changed. CRA Annex I Part II (7) (secure distribution of updates), risk R13 of the
[risk analysis](RiskAnalysis.md).

## What is signed

| File | Signature | Checked with |
| --- | --- | --- |
| `PumaServerPg.exe`, `PumaServerSl.exe`, `PumaServerConfigurator.exe` | Authenticode (SHA-256, RFC 3161 time stamp) | Windows, `signtool verify /pa`, `Get-AuthenticodeSignature` |
| Installers (`PumaServerInstall.exe`, `PumaServerConfiguratorInstall.exe`) and their uninstallers | Authenticode | as above; Windows shows the publisher "ImagingTools GmbH" |
| `SHA256SUMS` (checksums of all files of the release, Linux packages and archives included) | OpenPGP, detached (`SHA256SUMS.asc`) | `gpg --verify`, then `sha256sum -c` |

The time stamp keeps a signature valid after the certificate expires.

## Building a signed release

Requirements on the release machine:

- signing access of ImagingTools GmbH: Azure Artifact Signing or an OV code signing certificate on a hardware token;
  how to get it: [CodeSigningCertificate.md](CodeSigningCertificate.md). Never a key file in the repository or a CI log;
- `signtool.exe` (Windows SDK) and `iscc.exe` (Inno Setup) on the `PATH`;
- the OpenPGP release key of ImagingTools in `gpg`.

Steps:

1. Set the environment, for Azure Artifact Signing:

   ```cmd
   set PUMA_ARTIFACT_SIGNING_DLIB=<path>\x64\Azure.CodeSigning.Dlib.dll
   set PUMA_ARTIFACT_SIGNING_METADATA=<path>\metadata.json
   ```

   or for a certificate on a hardware token:

   ```cmd
   set PUMA_SIGN_CERT_SHA1=<thumbprint of the code signing certificate>
   set PUMA_TIMESTAMP_URL=<RFC 3161 time stamp server of the certificate authority>
   ```

2. Build the installers as before (`Install\<Server>\install_Release*.bat`). They call `Install\BuildInstaller.bat`,
   which passes the sign tool to Inno Setup. Inno Setup signs the executables of Puma, the installer and the
   uninstaller. Without these variables the installer is built unsigned and a warning is printed: such a build
   is never published.

3. Put all files of the release into one directory and write the signed checksums:

   ```powershell
   Build\Release\CreateReleaseChecksums.ps1 -ReleaseDir <directory> -GpgKey <release key>
   ```

   The script refuses to write the checksums if an `.exe` has no valid Authenticode signature, and
   refuses to finish without a signature of `SHA256SUMS`.

4. Publish the files with `SHA256SUMS` and `SHA256SUMS.asc` in the GitHub release.

## Checking a release

On Windows:

```powershell
Get-AuthenticodeSignature .\PumaServerInstall.exe   # Status: Valid, SignerCertificate: CN=ImagingTools GmbH, ...
```

For all files:

```sh
gpg --verify SHA256SUMS.asc SHA256SUMS   # "Good signature" from the ImagingTools release key
sha256sum -c SHA256SUMS                  # every file: OK
```

Until the OpenPGP release key has been created and its fingerprint published in `SECURITY.md`, the key's identity cannot
be verified. Do not rely on `gpg --verify` to establish that a release is from ImagingTools until then. A product that
ships Puma can check the files this way before it puts them into its own installer once the fingerprint is published.

## Open points

- The fingerprint of the OpenPGP release key is to be added to `SECURITY.md` once the key is created.
- The products of the RTVision family sign their own installers; Puma inside them keeps its Authenticode signature.
