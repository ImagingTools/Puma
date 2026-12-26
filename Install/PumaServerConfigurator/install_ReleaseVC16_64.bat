@echo on
set PUMA_BUILD_DIR=..\..\Bin\Release_Qt6_VC17_x64
call ..\BuildInstaller.bat PumaServerConfigurator.iss
pause

