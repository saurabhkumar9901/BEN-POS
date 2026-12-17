@echo off
setlocal EnableExtensions

set "HERE=%~dp0"
set "SCRIPT=%HERE%..\..\scripts\upload-to-s3.ps1"
set "SRC=%HERE%BenposS3Uploader.cs"
set "SRC2=%HERE%Infrastructure.cs"
set "SRC3=%HERE%TaskScheduler.cs"
set "OUT=%HERE%BenposS3Uploader.exe"

set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if not exist "%CSC%" (
    echo ERROR: .NET Framework C# compiler csc.exe was not found.
    exit /b 1
)

if not exist "%SCRIPT%" (
    echo ERROR: Upload script not found: %SCRIPT%
    exit /b 1
)
if not exist "%SRC%" (
    echo ERROR: Source file not found: %SRC%
    exit /b 1
)
if not exist "%SRC2%" (
    echo ERROR: Source file not found: %SRC2%
    exit /b 1
)
if not exist "%SRC3%" (
    echo ERROR: Source file not found: %SRC3%
    exit /b 1
)

"%CSC%" /nologo /target:winexe /optimize+ /codepage:65001 /out:"%OUT%" ^
    /r:System.dll /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll /r:System.Xml.dll ^
    /resource:"%SCRIPT%",upload-to-s3.ps1 ^
    "%SRC%" "%SRC2%" "%SRC3%"
if errorlevel 1 (
    echo Build failed.
    exit /b 1
)

echo Built "%OUT%"
exit /b 0
