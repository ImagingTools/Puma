@echo off
rem Build an installer with Inno Setup, signed when a code signing certificate is configured.
rem Usage: call ..\BuildInstaller.bat <script.iss>
rem
rem   PUMA_SIGN_CERT_SHA1   SHA-1 thumbprint of the code signing certificate in the certificate store
rem                         (or on the hardware token). Not set: the installer is built unsigned.
rem   PUMA_TIMESTAMP_URL    RFC 3161 time stamp server of the certificate authority. Required for signing.
rem
rem See Docs/Security/ReleaseIntegrity.md.

if "%~1"=="" (
	echo Usage: BuildInstaller.bat ^<script.iss^>
	exit /b 1
)

if "%PUMA_SIGN_CERT_SHA1%"=="" (
	echo WARNING: PUMA_SIGN_CERT_SHA1 is not set, the installer is NOT signed. Do not publish it as a release.
	iscc "%~1"
	exit /b %errorlevel%
)

if "%PUMA_TIMESTAMP_URL%"=="" (
	echo ERROR: PUMA_TIMESTAMP_URL is required for signing.
	exit /b 1
)

iscc "/Spumasign=signtool.exe sign /sha1 %PUMA_SIGN_CERT_SHA1% /fd sha256 /tr %PUMA_TIMESTAMP_URL% /td sha256 /d $qPuma$q $f" /DPumaSign "%~1"
exit /b %errorlevel%
