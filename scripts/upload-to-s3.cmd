@echo off
setlocal EnableExtensions DisableDelayedExpansion

if "%~1"=="" goto :usage
if "%~2"=="" goto :usage

set "UPLOAD_SOURCE=%~1"
set "UPLOAD_BUCKET=%~2"
set "UPLOAD_PREFIX=%~3"

powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0upload-to-s3.ps1" -Source "%UPLOAD_SOURCE%" -Bucket "%UPLOAD_BUCKET%" -Prefix "%UPLOAD_PREFIX%"
set "UPLOAD_EXIT_CODE=%ERRORLEVEL%"

if not "%UPLOAD_EXIT_CODE%"=="0" (
    echo.
    echo Upload failed with exit code %UPLOAD_EXIT_CODE%.
)

endlocal & exit /b %UPLOAD_EXIT_CODE%

:usage
echo Usage: %~nx0 ^<source-folder^> ^<bucket^> [prefix]
echo.
echo Example: %~nx0 D:\BENPOS\data my-bucket raw-data
exit /b 2
