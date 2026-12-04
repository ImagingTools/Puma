; Code signing of the installers (CRA Annex I Part II (7): secure distribution of updates).
; BuildInstaller.bat defines PumaSign and the sign tool "pumasign" when a signing certificate is configured.
; Without it the installer is built unsigned (development builds). See Docs/Security/ReleaseIntegrity.md.
#ifdef PumaSign
SignTool=pumasign
SignedUninstaller=yes
#define SignFlags "signonce"
#else
#define SignFlags ""
#endif
