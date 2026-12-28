@echo off
setlocal EnableDelayedExpansion
rem Build an installer with Inno Setup, signed when a code signing certificate is configured.
rem Usage: call ..\BuildInstaller.bat <script.iss>
rem
rem Azure Artifact Signing (Docs/Security/CodeSigningCertificate.md, way A). Paths may contain spaces and brackets:
rem   PUMA_ARTIFACT_SIGNING_DLIB      Path of Azure.CodeSigning.Dlib.dll (x64)
rem   PUMA_ARTIFACT_SIGNING_METADATA  Path of metadata.json (endpoint, account, certificate profile)
rem
rem Certificate on a hardware token (way B):
rem   PUMA_SIGN_CERT_SHA1   SHA-1 thumbprint of the code signing certificate in the certificate store
rem                         (or on the hardware token).
rem   PUMA_TIMESTAMP_URL    RFC 3161 time stamp server of the certificate authority. Required for signing.
rem
rem None of them set: the installer is built unsigned.
rem See Docs/Security/ReleaseIntegrity.md.

if "%~1"=="" (
	echo Usage: BuildInstaller.bat ^<script.iss^>
	exit /b 1
)

if not "%PUMA_ARTIFACT_SIGNING_DLIB%"=="" (
	if "%PUMA_ARTIFACT_SIGNING_METADATA%"=="" (
		echo ERROR: PUMA_ARTIFACT_SIGNING_METADATA is required with PUMA_ARTIFACT_SIGNING_DLIB.
		exit /b 1
	)
	iscc "/Spumasign=signtool.exe sign /fd sha256 /tr http://timestamp.acs.microsoft.com /td sha256 /dlib $q!PUMA_ARTIFACT_SIGNING_DLIB!$q /dmdf $q!PUMA_ARTIFACT_SIGNING_METADATA!$q /d $qPuma$q $f" /DPumaSign "%~1"
	exit /b !errorlevel!
)

if "%PUMA_SIGN_CERT_SHA1%"=="" (
	echo WARNING: no signing configured ^(PUMA_ARTIFACT_SIGNING_DLIB or PUMA_SIGN_CERT_SHA1^), the installer is NOT signed. Do not publish it as a release.
	iscc "%~1"
	exit /b !errorlevel!
)

if "%PUMA_TIMESTAMP_URL%"=="" (
	echo ERROR: PUMA_TIMESTAMP_URL is required for signing.
	exit /b 1
)

iscc "/Spumasign=signtool.exe sign /sha1 %PUMA_SIGN_CERT_SHA1% /fd sha256 /tr %PUMA_TIMESTAMP_URL% /td sha256 /d $qPuma$q $f" /DPumaSign "%~1"
exit /b %errorlevel%
