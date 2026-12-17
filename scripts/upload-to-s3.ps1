[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string]$Source,

    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string]$Bucket,

    [AllowEmptyString()]
    [string]$Prefix = '',

    [AllowEmptyString()]
    [string]$ProgressFile = ''
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$MaxObjectBytes = 5GB
$script:AwsPath = $null
$script:OutputRedirected = $false
$script:ProgressFile = if ([string]::IsNullOrWhiteSpace($ProgressFile)) { $null } else { $ProgressFile }
$script:ProgressEncoding = New-Object System.Text.UTF8Encoding($false)

# Files at or above this size upload as S3 multipart uploads so the console can
# report byte-level progress. S3 requires every part except the last to be at
# least 5 MB, so the part size cannot be lowered any further.
$script:MultipartThresholdBytes = 1MB
$script:PartSizeBytes = 5MB

function Write-ErrorLine {
    param([Parameter(Mandatory = $true)][string]$Message)

    [Console]::Error.WriteLine($Message)
}

function Write-ProgressEvent {
    param([Parameter(Mandatory = $true)][System.Collections.IDictionary]$Event)

    if ([string]::IsNullOrWhiteSpace($script:ProgressFile)) {
        return
    }

    try {
        $json = $Event | ConvertTo-Json -Compress -Depth 4
        [System.IO.File]::AppendAllText($script:ProgressFile, $json + [Environment]::NewLine, $script:ProgressEncoding)
    }
    catch {
        # Progress reporting is best effort and must never fail an upload.
    }
}

function Format-FileSize {
    param([Parameter(Mandatory = $true)][long]$Bytes)

    if ($Bytes -ge 1GB) {
        return ('{0:N2} GB' -f ($Bytes / 1GB))
    }
    if ($Bytes -ge 1MB) {
        return ('{0:N1} MB' -f ($Bytes / 1MB))
    }
    if ($Bytes -ge 1KB) {
        return ('{0:N1} KB' -f ($Bytes / 1KB))
    }

    return "$Bytes B"
}

function Format-Duration {
    param([Parameter(Mandatory = $true)][int]$Seconds)

    if ($Seconds -ge 3600) {
        return ('{0}h {1:D2}m' -f [int]($Seconds / 3600), [int](($Seconds % 3600) / 60))
    }
    if ($Seconds -ge 60) {
        return ('{0}m {1:D2}s' -f [int]($Seconds / 60), ($Seconds % 60))
    }

    return "${Seconds}s"
}

function New-TransferState {
    param(
        [Parameter(Mandatory = $true)][string]$Key,
        [Parameter(Mandatory = $true)][long]$TotalBytes,
        [Parameter(Mandatory = $true)][ValidateSet('bytes', 'spin')][string]$Mode
    )

    return [pscustomobject]@{
        Key         = $Key
        Total       = $TotalBytes
        Sent        = [long]0
        Mode        = $Mode
        Start       = [DateTime]::UtcNow
        Tick        = 0
        LineWidth   = 0
        LastPlain   = [DateTime]::MinValue
        PlainPeriod = 15
    }
}

function Write-TransferLine {
    param(
        [Parameter(Mandatory = $true)]$State,
        [Parameter(Mandatory = $true)][string]$Text
    )

    # A redirected console has no cursor to rewrite, so emit periodic plain
    # lines instead of carriage-return updates.
    if ($script:OutputRedirected) {
        $now = [DateTime]::UtcNow
        if (($now - $State.LastPlain).TotalSeconds -ge $State.PlainPeriod) {
            $State.LastPlain = $now
            Write-Host $Text
        }
        return
    }

    $padding = ''
    if ($Text.Length -lt $State.LineWidth) {
        $padding = ' ' * ($State.LineWidth - $Text.Length)
    }
    $State.LineWidth = $Text.Length

    try {
        [Console]::Write("`r" + $Text + $padding)
    }
    catch {
        # No usable console handle; progress display is best effort.
    }
}

function Update-TransferLine {
    param([Parameter(Mandatory = $true)]$State)

    Write-ProgressEvent -Event @{
        type  = 'progress'
        key   = $State.Key
        sent  = $State.Sent
        total = $State.Total
        mode  = $State.Mode
    }

    $State.Tick++
    $elapsed = ([DateTime]::UtcNow - $State.Start).TotalSeconds
    $spinner = @('|', '/', '-', '\')[$State.Tick % 4]

    if ($State.Mode -eq 'spin') {
        Write-TransferLine -State $State -Text (
            "    sending {0}  {1:N0}s {2}" -f (Format-FileSize -Bytes $State.Total), $elapsed, $spinner)
        return
    }

    $width = 20
    $percent = 0
    $filled = 0
    if ($State.Total -gt 0) {
        $percent = [int][Math]::Floor(($State.Sent * 100.0) / $State.Total)
        $filled = [int][Math]::Floor(($State.Sent * $width) / [double]$State.Total)
    }

    $bar = ('#' * $filled) + ('-' * ($width - $filled))
    $speed = 0.0
    if ($elapsed -gt 1) {
        $speed = $State.Sent / $elapsed
    }

    $speedText = '...'
    if ($speed -gt 0) {
        $speedText = '{0:N0} KB/s' -f ($speed / 1KB)
    }

    $etaText = '--'
    if ($speed -gt 0 -and $State.Sent -lt $State.Total) {
        $etaText = Format-Duration -Seconds ([int][Math]::Ceiling(($State.Total - $State.Sent) / $speed))
    }

    Write-TransferLine -State $State -Text (
        "    [{0}] {1,3}%  {2} / {3}  {4}  ETA {5} {6}" -f $bar, $percent,
        (Format-FileSize -Bytes $State.Sent), (Format-FileSize -Bytes $State.Total), $speedText, $etaText, $spinner)
}

function Complete-TransferLine {
    param([Parameter(Mandatory = $true)]$State)

    if ($script:OutputRedirected -or $State.LineWidth -le 0) {
        return
    }

    try {
        [Console]::Write("`r" + (' ' * $State.LineWidth) + "`r")
    }
    catch {
        # No usable console handle; nothing to clear.
    }
    $State.LineWidth = 0
}

function Write-BatchProgress {
    param(
        [Parameter(Mandatory = $true)][int]$Completed,
        [Parameter(Mandatory = $true)][int]$Total,
        [Parameter(Mandatory = $true)][int]$Uploaded,
        [Parameter(Mandatory = $true)][int]$Skipped,
        [Parameter(Mandatory = $true)][int]$Failed
    )

    $width = 24
    if ($Total -eq 0) {
        $percent = 100
        $filled = $width
    }
    else {
        $percent = [int][Math]::Floor(($Completed * 100.0) / $Total)
        $filled = [int][Math]::Floor(($Completed * $width) / [double]$Total)
    }

    $bar = (-join ('#' * $filled)) + (-join ('-' * ($width - $filled)))
    Write-Host ("  [{0}] {1,3}%  {2}/{3} files  uploaded={4} skipped={5} failed={6}" -f `
        $bar, $percent, $Completed, $Total, $Uploaded, $Skipped, $Failed) -ForegroundColor DarkGray

    Write-ProgressEvent -Event @{
        type      = 'batch'
        completed = $Completed
        total     = $Total
        uploaded  = $Uploaded
        skipped   = $Skipped
        failed    = $Failed
    }
}

function Invoke-Aws {
    param([Parameter(Mandatory = $true)][string[]]$Arguments)

    $previousErrorAction = $ErrorActionPreference
    try {
        # Native stderr becomes an ErrorRecord when merged into the output
        # stream. Keep it non-terminating so one AWS failure can be handled.
        $ErrorActionPreference = 'Continue'
        $output = @(& $script:AwsPath @Arguments 2>&1)
        $exitCode = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $previousErrorAction
    }

    $stdoutParts = @()
    $stderrParts = @()
    foreach ($item in $output) {
        if ($item -is [System.Management.Automation.ErrorRecord]) {
            $message = $item.Exception.Message
            if (-not [string]::IsNullOrWhiteSpace($message)) {
                $stderrParts += $message
            }
        }
        else {
            $stdoutParts += [string]$item
        }
    }

    [pscustomobject]@{
        ExitCode = [int]$exitCode
        Stdout   = $stdoutParts -join [Environment]::NewLine
        Stderr   = $stderrParts -join [Environment]::NewLine
    }
}

function Get-AwsError {
    param([Parameter(Mandatory = $true)]$Result)

    $message = $Result.Stderr.Trim()
    if ([string]::IsNullOrWhiteSpace($message)) {
        $message = $Result.Stdout.Trim()
    }
    if ([string]::IsNullOrWhiteSpace($message)) {
        return "AWS CLI exited with code $($Result.ExitCode)."
    }

    return $message
}

function ConvertTo-ProcessArguments {
    param([Parameter(Mandatory = $true)][AllowEmptyCollection()][string[]]$Arguments)

    $builder = [System.Text.StringBuilder]::new()
    foreach ($argument in $Arguments) {
        if ($builder.Length -gt 0) {
            [void]$builder.Append(' ')
        }

        if ($argument -ne '' -and $argument -notmatch '[\s"]') {
            [void]$builder.Append($argument)
            continue
        }

        [void]$builder.Append('"')
        $backslashes = 0
        foreach ($character in $argument.ToCharArray()) {
            if ($character -eq '\') {
                $backslashes++
                continue
            }

            if ($character -eq '"') {
                [void]$builder.Append(('\' * (($backslashes * 2) + 1)))
                [void]$builder.Append('"')
                $backslashes = 0
                continue
            }

            if ($backslashes -gt 0) {
                [void]$builder.Append(('\' * $backslashes))
                $backslashes = 0
            }
            [void]$builder.Append($character)
        }

        if ($backslashes -gt 0) {
            [void]$builder.Append(('\' * ($backslashes * 2)))
        }
        [void]$builder.Append('"')
    }

    return $builder.ToString()
}

function Invoke-AwsProcess {
    param(
        [Parameter(Mandatory = $true)][string[]]$Arguments,
        [scriptblock]$OnTick
    )

    $startInfo = [System.Diagnostics.ProcessStartInfo]::new()
    $startInfo.FileName = $script:AwsPath
    $startInfo.Arguments = ConvertTo-ProcessArguments -Arguments $Arguments
    # A batch shim cannot be started directly, so route it through the shell.
    if ($script:AwsPath -match '(?i)\.(cmd|bat)$') {
        $startInfo.FileName = $env:ComSpec
        $startInfo.Arguments = '/d /c ""{0}" {1}"' -f $script:AwsPath, $startInfo.Arguments
    }
    $startInfo.UseShellExecute = $false
    $startInfo.CreateNoWindow = $true
    $startInfo.RedirectStandardOutput = $true
    $startInfo.RedirectStandardError = $true

    $process = [System.Diagnostics.Process]::new()
    $process.StartInfo = $startInfo

    try {
        [void]$process.Start()
        # Read asynchronously so a large body cannot fill the pipe buffer and
        # deadlock the child while the progress line is being drawn.
        $stdoutTask = $process.StandardOutput.ReadToEndAsync()
        $stderrTask = $process.StandardError.ReadToEndAsync()

        while (-not $process.HasExited) {
            if ($null -ne $OnTick) {
                & $OnTick
            }
            Start-Sleep -Milliseconds 500
        }

        $process.WaitForExit()

        return [pscustomobject]@{
            ExitCode = [int]$process.ExitCode
            Stdout   = [string]$stdoutTask.Result
            Stderr   = [string]$stderrTask.Result
        }
    }
    finally {
        $process.Dispose()
    }
}

function New-PartFile {
    param(
        [Parameter(Mandatory = $true)][string]$SourcePath,
        [Parameter(Mandatory = $true)][long]$Offset,
        [Parameter(Mandatory = $true)][long]$Count
    )

    $partPath = Join-Path ([System.IO.Path]::GetTempPath()) (
        'benpos-s3-' + [guid]::NewGuid().ToString('N') + '.part')

    $source = [System.IO.File]::Open($SourcePath, [System.IO.FileMode]::Open,
        [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    try {
        [void]$source.Seek($Offset, [System.IO.SeekOrigin]::Begin)

        $target = [System.IO.File]::Create($partPath)
        try {
            $buffer = [byte[]]::new(1MB)
            $remaining = $Count
            while ($remaining -gt 0) {
                $wanted = [int][Math]::Min([long]$buffer.Length, $remaining)
                $read = $source.Read($buffer, 0, $wanted)
                if ($read -le 0) {
                    throw "Unexpected end of file while reading '$SourcePath'."
                }
                $target.Write($buffer, 0, $read)
                $remaining -= $read
            }
        }
        finally {
            $target.Dispose()
        }
    }
    finally {
        $source.Dispose()
    }

    return $partPath
}

function New-UploadResult {
    param(
        [Parameter(Mandatory = $true)][ValidateSet('uploaded', 'skipped', 'failed')][string]$Status,
        [AllowEmptyString()][string]$Message = ''
    )

    return [pscustomobject]@{
        Status  = $Status
        Message = $Message
    }
}

function Test-PreconditionFailure {
    param([Parameter(Mandatory = $true)][string]$ErrorText)

    return $ErrorText -match '(?i)PreconditionFailed|Precondition Failed|\b412\b'
}

function Test-ConditionalConflict {
    param([Parameter(Mandatory = $true)][string]$ErrorText)

    return $ErrorText -match '(?i)ConditionalRequestConflict|\b409\b'
}

function Send-SingleObject {
    param(
        [Parameter(Mandatory = $true)][System.IO.FileInfo]$File,
        [Parameter(Mandatory = $true)][string]$Key
    )

    $state = New-TransferState -Key $Key -TotalBytes $File.Length -Mode 'spin'
    $tick = { Update-TransferLine -State $state }.GetNewClosure()

    try {
        for ($attempt = 1; $attempt -le 3; $attempt++) {
            $result = Invoke-AwsProcess -OnTick $tick -Arguments @(
                's3api',
                'put-object',
                '--bucket', $Bucket,
                '--key', $Key,
                '--body', $File.FullName,
                '--if-none-match', '*'
            )

            if ($result.ExitCode -eq 0) {
                return New-UploadResult -Status 'uploaded'
            }

            $errorText = "$($result.Stdout)`n$($result.Stderr)"
            if (Test-PreconditionFailure -ErrorText $errorText) {
                return New-UploadResult -Status 'skipped' `
                    -Message 'The object appeared before the upload completed.'
            }

            if ((Test-ConditionalConflict -ErrorText $errorText) -and $attempt -lt 3) {
                Start-Sleep -Seconds $attempt
                continue
            }

            return New-UploadResult -Status 'failed' -Message (Get-AwsError -Result $result)
        }

        return New-UploadResult -Status 'failed' -Message 'Upload retries were exhausted.'
    }
    finally {
        Complete-TransferLine -State $state
    }
}

function Send-MultipartObject {
    param(
        [Parameter(Mandatory = $true)][System.IO.FileInfo]$File,
        [Parameter(Mandatory = $true)][string]$Key
    )

    $state = New-TransferState -Key $Key -TotalBytes $File.Length -Mode 'bytes'
    $tick = { Update-TransferLine -State $state }.GetNewClosure()

    $uploadId = $null
    $payloadPath = $null
    $completed = $false

    try {
        $createResult = Invoke-Aws -Arguments @(
            's3api',
            'create-multipart-upload',
            '--bucket', $Bucket,
            '--key', $Key
        )
        if ($createResult.ExitCode -ne 0) {
            return New-UploadResult -Status 'failed' -Message (Get-AwsError -Result $createResult)
        }

        try {
            $uploadId = [string]($createResult.Stdout | ConvertFrom-Json).UploadId
        }
        catch {
            return New-UploadResult -Status 'failed' `
                -Message 'AWS CLI returned an invalid multipart upload identifier.'
        }
        if ([string]::IsNullOrWhiteSpace($uploadId)) {
            return New-UploadResult -Status 'failed' `
                -Message 'AWS CLI returned an empty multipart upload identifier.'
        }

        $parts = [System.Collections.ArrayList]::new()
        $offset = [long]0
        $partNumber = 1

        while ($offset -lt $File.Length) {
            $count = [Math]::Min([long]$script:PartSizeBytes, ($File.Length - $offset))
            $partPath = $null
            $partResult = $null
            $succeeded = $false

            for ($attempt = 1; $attempt -le 3 -and -not $succeeded; $attempt++) {
                try {
                    $partPath = New-PartFile -SourcePath $File.FullName -Offset $offset -Count $count
                    $partResult = Invoke-AwsProcess -OnTick $tick -Arguments @(
                        's3api',
                        'upload-part',
                        '--bucket', $Bucket,
                        '--key', $Key,
                        '--upload-id', $uploadId,
                        '--part-number', "$partNumber",
                        '--body', $partPath
                    )
                }
                finally {
                    if ($null -ne $partPath -and (Test-Path -LiteralPath $partPath)) {
                        Remove-Item -LiteralPath $partPath -Force -ErrorAction SilentlyContinue
                    }
                    $partPath = $null
                }

                if ($partResult.ExitCode -eq 0) {
                    $succeeded = $true
                    break
                }

                if ($attempt -lt 3) {
                    Start-Sleep -Seconds $attempt
                }
            }

            if (-not $succeeded) {
                if ($null -eq $partResult) {
                    return New-UploadResult -Status 'failed' `
                        -Message 'Could not read the source file for upload.'
                }
                return New-UploadResult -Status 'failed' -Message (Get-AwsError -Result $partResult)
            }

            try {
                $etag = [string]($partResult.Stdout | ConvertFrom-Json).ETag
            }
            catch {
                return New-UploadResult -Status 'failed' -Message 'AWS CLI returned an invalid part ETag.'
            }

            [void]$parts.Add([pscustomobject]@{ ETag = $etag; PartNumber = $partNumber })
            $offset += $count
            $state.Sent = $offset
            Update-TransferLine -State $state
            $partNumber++
        }

        $payloadPath = Join-Path ([System.IO.Path]::GetTempPath()) (
            'benpos-s3-' + [guid]::NewGuid().ToString('N') + '.json')
        $payload = [pscustomobject]@{ Parts = @($parts.ToArray()) }
        [System.IO.File]::WriteAllText($payloadPath, ($payload | ConvertTo-Json -Depth 5 -Compress))

        for ($attempt = 1; $attempt -le 3; $attempt++) {
            # The conditional check happens when the object is completed, so
            # uploaded parts can never replace an existing key.
            $completeResult = Invoke-Aws -Arguments @(
                's3api',
                'complete-multipart-upload',
                '--bucket', $Bucket,
                '--key', $Key,
                '--upload-id', $uploadId,
                '--multipart-upload', ("file://" + ($payloadPath -replace '\\', '/')),
                '--if-none-match', '*'
            )

            if ($completeResult.ExitCode -eq 0) {
                $completed = $true
                return New-UploadResult -Status 'uploaded'
            }

            $errorText = "$($completeResult.Stdout)`n$($completeResult.Stderr)"
            if (Test-PreconditionFailure -ErrorText $errorText) {
                return New-UploadResult -Status 'skipped' `
                    -Message 'The object appeared before the upload completed.'
            }

            if ((Test-ConditionalConflict -ErrorText $errorText) -and $attempt -lt 3) {
                Start-Sleep -Seconds $attempt
                continue
            }

            return New-UploadResult -Status 'failed' -Message (Get-AwsError -Result $completeResult)
        }

        return New-UploadResult -Status 'failed' -Message 'Upload retries were exhausted.'
    }
    finally {
        Complete-TransferLine -State $state

        if (-not $completed -and -not [string]::IsNullOrWhiteSpace($uploadId)) {
            $null = Invoke-Aws -Arguments @(
                's3api',
                'abort-multipart-upload',
                '--bucket', $Bucket,
                '--key', $Key,
                '--upload-id', $uploadId
            )
        }

        if ($null -ne $payloadPath -and (Test-Path -LiteralPath $payloadPath)) {
            Remove-Item -LiteralPath $payloadPath -Force -ErrorAction SilentlyContinue
        }
    }
}

function Send-MissingObject {
    param(
        [Parameter(Mandatory = $true)][System.IO.FileInfo]$File,
        [Parameter(Mandatory = $true)][string]$Key
    )

    if ($File.Length -ge $script:MultipartThresholdBytes) {
        return Send-MultipartObject -File $File -Key $Key
    }

    return Send-SingleObject -File $File -Key $Key
}

function Invoke-Upload {
    if (-not (Test-Path -LiteralPath $Source -PathType Container)) {
        throw "Source folder does not exist: $Source"
    }

    $script:OutputRedirected = [Console]::IsOutputRedirected

    try {
        $awsCommand = Get-Command aws -CommandType Application -ErrorAction Stop |
            Select-Object -First 1
    }
    catch {
        throw "AWS CLI was not found. Install it and ensure 'aws' is available on PATH."
    }

    $script:AwsPath = $awsCommand.Source

    $versionResult = Invoke-Aws -Arguments @('--version')
    if ($versionResult.ExitCode -ne 0) {
        throw "AWS CLI is not working: $(Get-AwsError -Result $versionResult)"
    }

    $sourceRoot = (Resolve-Path -LiteralPath $Source).ProviderPath
    $sourcePrefix = $sourceRoot.TrimEnd([char[]]@('\', '/')) + [System.IO.Path]::DirectorySeparatorChar
    $cleanPrefix = $Prefix.Trim().Trim('/')

    $bucketResult = Invoke-Aws -Arguments @(
        's3api',
        'head-bucket',
        '--bucket', $Bucket
    )
    if ($bucketResult.ExitCode -ne 0) {
        throw "Bucket '$Bucket' does not exist or is not accessible: $(Get-AwsError -Result $bucketResult)"
    }

    $listArguments = @(
        's3api',
        'list-objects-v2',
        '--bucket', $Bucket,
        '--output', 'json'
    )
    if (-not [string]::IsNullOrWhiteSpace($cleanPrefix)) {
        $listArguments += @('--prefix', "$cleanPrefix/")
    }

    $listResult = Invoke-Aws -Arguments $listArguments
    if ($listResult.ExitCode -ne 0) {
        throw "Could not list objects in bucket '$Bucket': $(Get-AwsError -Result $listResult)"
    }

    try {
        $listResponse = $listResult.Stdout | ConvertFrom-Json
    }
    catch {
        throw "AWS CLI returned an invalid object listing: $($_.Exception.Message)"
    }

    $existingKeys = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::Ordinal)
    $contentsProperty = $listResponse.PSObject.Properties['Contents']
    if ($null -ne $contentsProperty) {
        foreach ($entry in $contentsProperty.Value) {
            [void]$existingKeys.Add([string]$entry.Key)
        }
    }

    $files = @(Get-ChildItem -LiteralPath $sourceRoot -File -Recurse -Force -ErrorAction Stop |
        Sort-Object -Property FullName)

    $destination = if ([string]::IsNullOrWhiteSpace($cleanPrefix)) {
        "s3://$Bucket"
    }
    else {
        "s3://$Bucket/$cleanPrefix"
    }

    $totalBytes = [long](($files | Measure-Object -Property Length -Sum).Sum)
    Write-Host "Source:      $sourceRoot"
    Write-Host "Destination: $destination"
    Write-Host "Files found: $($files.Count) ($(Format-FileSize -Bytes $totalBytes))"
    Write-Host ''

    Write-ProgressEvent -Event @{
        type        = 'scan'
        source      = $sourceRoot
        destination = $destination
        totalFiles  = $files.Count
        totalBytes  = $totalBytes
    }

    $uploadedCount = 0
    $skippedCount = 0
    $failedCount = 0
    $fileNumber = 0

    foreach ($file in $files) {
        $fileNumber++
        $relativeKey = $file.FullName.Substring($sourcePrefix.Length).Replace('\', '/')
        $key = if ([string]::IsNullOrWhiteSpace($cleanPrefix)) {
            $relativeKey
        }
        else {
            "$cleanPrefix/$relativeKey"
        }

        if ($existingKeys.Contains($key)) {
            $skippedCount++
            Write-Host "SKIP   $key"
            Write-ProgressEvent -Event @{
                type       = 'file'
                status     = 'skipped'
                key        = $key
                fileNumber = $fileNumber
                totalFiles = $files.Count
                size       = $file.Length
                message    = 'The object already exists in the bucket.'
            }
            Write-BatchProgress -Completed $fileNumber -Total $files.Count `
                -Uploaded $uploadedCount -Skipped $skippedCount -Failed $failedCount
            continue
        }

        if ($file.Length -gt $MaxObjectBytes) {
            $failedCount++
            Write-Host "FAIL   $key (larger than 5 GB)"
            Write-ProgressEvent -Event @{
                type       = 'file'
                status     = 'failed'
                key        = $key
                fileNumber = $fileNumber
                totalFiles = $files.Count
                size       = $file.Length
                message    = 'The file is larger than 5 GB.'
            }
            Write-BatchProgress -Completed $fileNumber -Total $files.Count `
                -Uploaded $uploadedCount -Skipped $skippedCount -Failed $failedCount
            continue
        }

        $fileSize = Format-FileSize -Bytes $file.Length
        Write-Host ("UPLOADING [{0}/{1}] {2} ({3})" -f `
            $fileNumber, $files.Count, $key, $fileSize) -ForegroundColor Cyan
        Write-ProgressEvent -Event @{
            type       = 'file'
            status     = 'uploading'
            key        = $key
            fileNumber = $fileNumber
            totalFiles = $files.Count
            size       = $file.Length
        }

        $timer = [System.Diagnostics.Stopwatch]::StartNew()
        try {
            $result = Send-MissingObject -File $file -Key $key
        }
        catch {
            $result = [pscustomobject]@{
                Status  = 'failed'
                Message = $_.Exception.Message
            }
        }
        finally {
            $timer.Stop()
        }

        switch ($result.Status) {
            'uploaded' {
                $uploadedCount++
                $elapsedSeconds = [Math]::Max($timer.Elapsed.TotalSeconds, 0.1)
                $speedKb = $file.Length / 1KB / $elapsedSeconds
                $speedText = if ($speedKb -lt 1) { 'under 1 KB/s' } else { '{0:N0} KB/s' -f $speedKb }
                Write-Host ("UPLOAD [{0}/{1}] {2} ({3} in {4}, {5})" -f `
                    $fileNumber, $files.Count, $key, $fileSize,
                    (Format-Duration -Seconds ([int][Math]::Ceiling($elapsedSeconds))),
                    $speedText) -ForegroundColor Green
                Write-ProgressEvent -Event @{
                    type       = 'file'
                    status     = 'uploaded'
                    key        = $key
                    fileNumber = $fileNumber
                    totalFiles = $files.Count
                    size       = $file.Length
                    message    = ''
                }
            }
            'skipped' {
                $skippedCount++
                Write-Host "SKIP   $key ($($result.Message))" -ForegroundColor DarkYellow
                Write-ProgressEvent -Event @{
                    type       = 'file'
                    status     = 'skipped'
                    key        = $key
                    fileNumber = $fileNumber
                    totalFiles = $files.Count
                    size       = $file.Length
                    message    = [string]$result.Message
                }
            }
            default {
                $failedCount++
                Write-Host "FAIL   $key ($($result.Message))" -ForegroundColor Red
                Write-ProgressEvent -Event @{
                    type       = 'file'
                    status     = 'failed'
                    key        = $key
                    fileNumber = $fileNumber
                    totalFiles = $files.Count
                    size       = $file.Length
                    message    = [string]$result.Message
                }
            }
        }

        Write-BatchProgress -Completed $fileNumber -Total $files.Count `
            -Uploaded $uploadedCount -Skipped $skippedCount -Failed $failedCount
    }

    Write-Host ''
    Write-Host "Summary: uploaded=$uploadedCount, skipped=$skippedCount, failed=$failedCount"

    $exitCode = if ($failedCount -gt 0) { 1 } else { 0 }
    Write-ProgressEvent -Event @{
        type     = 'done'
        uploaded = $uploadedCount
        skipped  = $skippedCount
        failed   = $failedCount
        exitCode = $exitCode
    }

    return $exitCode
}

$exitCode = 0
try {
    $exitCode = Invoke-Upload
}
catch {
    Write-ErrorLine "ERROR: $($_.Exception.Message)"
    $exitCode = 1
}

exit $exitCode
