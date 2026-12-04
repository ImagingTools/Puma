# Code Signing Certificate of ImagingTools GmbH

How ImagingTools GmbH gets, keeps and renews the certificate that signs the releases of Puma
([ReleaseIntegrity.md](ReleaseIntegrity.md)). The same certificate can sign the products of the RTVision family.

Status of the rules: December 2026 (CA/Browser Forum Code Signing Baseline Requirements 3.11).

## 1. Rules that apply to every certificate

| Rule | Consequence |
| --- | --- |
| The private key must be generated and kept in hardware certified to FIPS 140-2 Level 2 or Common Criteria EAL4+ (since June 2023) | No `.pfx` file. Either a USB token from the certificate authority (CA) or a cloud signing service with an HSM. |
| Maximum validity 460 days for certificates issued since 1 March 2026 | Renewal about every 15 months, with a new validation. Plan it (section 6). |
| Signatures with an RFC 3161 time stamp stay valid after the certificate expires | Always sign with `/tr` and `/td sha256` (`BuildInstaller.bat` does). |
| OV and EV build SmartScreen reputation the same way (since 2024) | EV is only needed for Windows kernel-mode drivers. Puma needs **OV**. |

## 2. Choose the way of signing

| | A. Azure Artifact Signing (recommended) | B. OV certificate on a USB token |
| --- | --- | --- |
| What it is | Microsoft's managed signing service (formerly Trusted Signing). Microsoft validates the company and issues short-lived certificates in its HSM. | Certificate from a CA (e.g. DigiCert, Sectigo, GlobalSign, SSL.com, Certum), key on a token that the CA ships |
| Who can use it | Organisations in the EU with a verifiable tax history of at least three years | Any registered company |
| Renewal | Automatic, no token to replace | Every ≤ 460 days: new order, new validation, possibly a new token |
| Build machine | Any Windows machine with Azure access; works from CI | Only the machine where the token is plugged in |
| Cost (order of magnitude) | Monthly subscription, Basic plan | Certificate per year plus token |
| Command in `BuildInstaller.bat` | `PUMA_ARTIFACT_SIGNING_DLIB`, `PUMA_ARTIFACT_SIGNING_METADATA` | `PUMA_SIGN_CERT_SHA1`, `PUMA_TIMESTAMP_URL` |

Take A if ImagingTools GmbH passes its validation. Take B if not, or if signing must not depend on a cloud service.
Check the current prices and conditions on the provider's page before ordering.

## 3. Prepare the documents (both ways)

The CA or Microsoft checks that the company exists, that it is reachable and that the person ordering may act for it.
Have ready:

1. **Exact legal name** as in the commercial register: `ImagingTools GmbH`. The certificate shows this name; it must
   match the register letter by letter.
2. **Excerpt of the commercial register** (Handelsregisterauszug, current, not older than about 30 days), with register
   court and HRB number.
3. **Address** of the registered office, as in the register.
4. **Public phone number** of the company that the CA can find in a public directory (e.g. Google Business Profile,
   D-U-N-S, the website imprint). The CA calls it to confirm the order ("callback").
5. **D-U-N-S number**, if there is one: many CAs use it to verify the company; get it free from Dun & Bradstreet if
   missing (takes some days).
6. **Ordering person and approver**: an employee who orders, and a managing director (Geschäftsführer) who confirms the
   order or signs the CA's authorisation form. Identity document of the ordering person for the ID check.
7. **Domain mail address** for the CA's mails, e.g. `security@imagingtools.de`, not a personal mailbox.

## 4. Way A: Azure Artifact Signing

1. **Azure subscription** of ImagingTools GmbH (Pay-as-you-go is enough; free, trial or sponsored subscriptions are
   not accepted). Use a dedicated resource group, e.g. `rg-codesigning`.
2. **Register the provider**: Subscription → *Resource providers* → `Microsoft.CodeSigning` → *Register*.
3. **Create the account**: *Artifact Signing accounts* → *Create*. Region in the EU (e.g. West Europe), plan *Basic*.
   Note the account name and the endpoint URL of the region.
4. **Identity validation**: in the account → *Identity validations* → *New* → *Public*. Enter the data of section 3
   exactly as in the register. Microsoft checks it and may ask for documents; this takes from a few days to some weeks.
   Status *Completed* is required for the next step.
5. **Certificate profile**: *Certificate profiles* → *Create* → type *Public Trust*, select the validated identity.
   Name it e.g. `imagingtools-release`.
6. **Rights**: give the release managers (and later the build pipeline) the role *Artifact Signing Certificate
   Profile Signer* on the profile, nobody else. Administrators of the subscription do not need it.
7. **Signing machine**: install
   - the Windows SDK with `signtool.exe` 10.0.2261.755 or later (the SDK 20348 does not work with the dlib),
   - the .NET 8.0 runtime (x64),
   - the Artifact Signing Client Tools: `winget install -e --id Microsoft.Azure.ArtifactSigningClientTools`
     (or the dlib package: `nuget install Microsoft.ArtifactSigning.Client -x`), which contain
     `x64\Azure.CodeSigning.Dlib.dll`,
   - the Azure CLI; sign in with `az login` as a release manager.
8. **Metadata file** next to the release scripts, e.g. `C:\Signing\metadata.json`:

   ```json
   {
     "Endpoint": "<endpoint URL of the account's region>",
     "CodeSigningAccountName": "<account name>",
     "CertificateProfileName": "imagingtools-release"
   }
   ```

9. **Use it** in the release build:

   ```cmd
   set PUMA_ARTIFACT_SIGNING_DLIB=C:\Program Files\Microsoft\ArtifactSigningClientTools\x64\Azure.CodeSigning.Dlib.dll
   set PUMA_ARTIFACT_SIGNING_METADATA=C:\Signing\metadata.json
   Install\PumaServerPg\install_ReleaseVC17_64.bat
   ```

   The path of the DLL depends on how the client tools were installed; check it after installation. The `Endpoint` in
   the metadata must be the one of the account's region, otherwise signing fails with 403. The certificates of
   Artifact Signing are valid for three days only; the time stamp (`http://timestamp.acs.microsoft.com`, set by
   `BuildInstaller.bat`) keeps the signatures valid.

## 5. Way B: OV certificate on a USB token

1. **Order** an *OV Code Signing* certificate (not EV) at a CA, validity the maximum (≤ 460 days). Choose *delivery on
   a hardware token* (the CA ships a SafeNet/Thales or YubiKey FIPS token). If you already have a certified token or
   HSM, some CAs accept it with a key attestation instead.
2. **Validation**: send the documents of section 3, answer the callback, let the managing director approve the order.
   Usually 1–5 working days after the documents are complete.
3. **Token**: on arrival set a new token PIN (and the administrator PIN, if any) at once. Keep the PINs in the company
   password manager, readable for the security officer and the deputy only.
4. **Signing machine**: install the token driver of the CA (e.g. SafeNet Authentication Client), the Windows SDK
   (`signtool.exe`) and Inno Setup. Plug in the token; the certificate appears in the user's certificate store.
5. **Thumbprint**: `certmgr.msc` → *Personal* → *Certificates* → the certificate → *Details* → *Thumbprint*, or

   ```powershell
   Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert | Format-List Subject, Thumbprint, NotAfter
   ```

6. **Time stamp server**: take the RFC 3161 URL that the CA publishes for its certificates.
7. **Use it**:

   ```cmd
   set PUMA_SIGN_CERT_SHA1=<thumbprint>
   set PUMA_TIMESTAMP_URL=<time stamp URL of the CA>
   Install\PumaServerPg\install_ReleaseVC17_64.bat
   ```

   The token asks for its PIN when signing.

## 6. Check, keep, renew

**First check** (both ways): build one installer signed, then

```powershell
Get-AuthenticodeSignature .\PumaServerInstall.exe | Format-List Status, SignerCertificate, TimeStamperCertificate
signtool verify /pa /v .\PumaServerInstall.exe
```

`Status` must be `Valid`, the subject `CN=ImagingTools GmbH, ...`, and a time stamp certificate must be present.

**Keeping the key safe**

- Only the security officer and the deputy (see [VulnerabilityHandling.md](VulnerabilityHandling.md#roles)) can sign:
  token in the safe or the Azure role only for them.
- Sign only release builds from a clean checkout of a release tag, never development builds.
- Record every release signing (date, version, who) in the release ticket.

**Renewal** (way B; way A renews itself)

- Calendar entry 60 days before `NotAfter`; order the renewal then, the validation is repeated.
- After the renewal the thumbprint changes: update `PUMA_SIGN_CERT_SHA1` on the signing machine.
- The old signatures stay valid thanks to the time stamp.

**Loss or misuse** (lost token, signed malware, key exposed)

1. Ask the CA (or Microsoft for way A) to **revoke** the certificate at once, with the date from which signatures are
   no longer trusted.
2. Handle it as a security incident ([VulnerabilityHandling.md](VulnerabilityHandling.md)); check the reporting
   obligations of Art. 14 CRA.
3. Get a new certificate and re-sign the supported releases.

## 7. Checklist

- [ ] Way chosen (A Artifact Signing / B OV token)
- [ ] Documents of section 3 complete
- [ ] Validation completed (A: identity validation *Completed*; B: certificate issued)
- [ ] Signing machine set up, test signature checked
- [ ] Access limited to the security officer and the deputy
- [ ] Renewal date in the calendar (way B)
- [ ] OpenPGP release key created, fingerprint in `SECURITY.md` ([ReleaseIntegrity.md](ReleaseIntegrity.md))
