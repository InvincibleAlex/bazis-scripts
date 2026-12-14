$ErrorActionPreference = 'Stop'
$Host.UI.RawUI.WindowTitle = 'BAZIS - Export Wireframe / Cadru'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$log = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:PAIC_WF_LOG64))
$read = 0
$done = $false
$waitingForDialog = $false
$activity = [Diagnostics.Stopwatch]::StartNew()
$jobPath = $log + '.job.json'
$worker = $null
$job = $null
$script:percent = 0
$script:frame = 0
$script:animated = $false
$interactive = -not [Console]::IsOutputRedirected
$phases = [ordered]@{
    'Inițializarea exportului' = 5
    'Colectarea geometriei' = 10
    'Capturarea imaginii F02' = 22
    'Se generează XML-ul' = 30
    'Captură încheiată' = 40
    'Renderer pornit' = 45
    'Validarea inventarului' = 50
    'Procesarea materialelor' = 55
    'Identificarea resurselor' = 65
    'Randare planșe' = 75
    'Document PDF finalizat' = 85
    'Serializarea diagnosticului' = 88
    'Scrierea fișierelor' = 91
    'Validarea fișierelor' = 94
    'Publicarea la destinație' = 97
    'Export finalizat' = 99
}
function Clear-Loading {
    if ($script:animated) {
        [Console]::Write("`r" + (' ' * 34) + "`r")
        $script:animated = $false
    }
}
function Show-Loading {
    if (!$interactive) { return }
    $spinner = @('\', '|', '/', '-')
    $filled = [int][Math]::Floor($script:percent / 5)
    $bar = ('█' * $filled) + ('░' * (20 - $filled))
    [Console]::Write(("`r[{0}] {1,3}% [{2}]" -f $bar,$script:percent,$spinner[$script:frame]))
    $script:frame = ($script:frame + 1) % $spinner.Count
    $script:animated = $true
}
function Write-ProgressLine([string]$message, [string]$stamp = '', [ConsoleColor]$color = 'Gray') {
    Clear-Loading
    # Line format from JS/Python: '<General|F1|F2|F3> | text'. Older lines have no tag.
    if ($message -match '^(General|F\d) \| (.*)$') { $sheet = $Matches[1]; $text = $Matches[2] }
    else { $sheet = 'General'; $text = $message }
    foreach ($phase in $phases.Keys) {
        if ($text.StartsWith($phase)) { $script:percent = [Math]::Max($script:percent,$phases[$phase]); break }
    }
    $parsed = [DateTimeOffset]::MinValue
    if ([DateTimeOffset]::TryParse($stamp,[ref]$parsed)) {
        $when = $parsed.ToLocalTime().ToString('HH:mm:ss')
    } else { $when = Get-Date -Format 'HH:mm:ss' }
    if ($text.StartsWith('Eroare')) { $color = 'Red' }
    Write-Host ("{0} | {1} | {2}" -f $when,$sheet.PadRight(7),$text) -ForegroundColor $color
}
function Quote-Argument([string]$value) {
    '"' + (($value -replace '(\\*)"', '$1$1\"') -replace '(\\+)$', '$1$1') + '"'
}
function Write-WorkerError([string]$message) {
    Write-ProgressLine ('Eroare renderer: ' + $message)
    if (!$job) { return }
    $path = $job.output + '.' + $job.run + '.wf-error.json'
    try {
        $bytes = [Text.Encoding]::UTF8.GetBytes((@{run_id=$job.run;stage='renderer independent';error=$message} | ConvertTo-Json))
        $stream = [IO.File]::Open($path,[IO.FileMode]::CreateNew)
        try { $stream.Write($bytes,0,$bytes.Length) } finally { $stream.Dispose() }
    } catch {}
}
function Close-Job {
    if (!$job) { return }
    foreach ($name in @('capture.json','textures.json','specification.xml','viewport.bmp','stdout.log','stderr.log')) {
        try { [IO.File]::Delete((Join-Path $job.temp $name)) } catch {}
    }
    try { [IO.Directory]::Delete($job.temp) } catch {}
    try { [IO.File]::Delete($jobPath) } catch {}
}
while (-not $done) {
    try { $lines = @(Get-Content -LiteralPath $log -Encoding UTF8 -ErrorAction Stop) }
    catch { $lines = @() }
    while ($read -lt $lines.Count) {
        $line = $lines[$read++]
        $activity.Restart()
        if ($line -match '^(\S+) (?:JS|PY) PROGRES (.*)$') {
            Write-ProgressLine $Matches[2] $Matches[1]
        } elseif ($line.EndsWith(' JS EXPORT_ANULAT')) {
            return
        } elseif ($line.EndsWith(' JS DIALOG_OPEN')) {
            $waitingForDialog = $true
        } elseif ($line.EndsWith(' JS DIALOG_CLOSED')) {
            $waitingForDialog = $false
        } elseif ($line.EndsWith(' JS FLUX_TERMINAT')) {
            $done = $true
        }
    }
    if (!$done -and !$worker -and [IO.File]::Exists($jobPath)) {
        try {
            $job = ConvertFrom-Json ([IO.File]::ReadAllText($jobPath))
            $env:PAIC_WF_PROGRESS = $log
            $env:PAIC_ROOT = $job.bazisRoot
            $env:PAIC_WF_EXPORT_START_MS = [string]$job.started
            $arguments = ($job.args | ForEach-Object { Quote-Argument $_ }) -join ' '
            $stderr = Join-Path $job.temp 'stderr.log'
            $worker = Start-Process -FilePath $job.python -ArgumentList $arguments -WorkingDirectory $job.temp `
                -RedirectStandardOutput (Join-Path $job.temp 'stdout.log') -RedirectStandardError $stderr `
                -WindowStyle Hidden -PassThru
            $runtime = [Diagnostics.Stopwatch]::StartNew()
            Write-ProgressLine 'Renderer pornit independent de BAZIS.'
        } catch {
            Write-WorkerError $_.Exception.Message
            $done = $true
        }
    }
    if ($worker -and ($worker.HasExited -or $runtime.Elapsed.TotalMinutes -ge 15)) {
        if (!$worker.HasExited) {
            try { $worker.Kill() } catch {}
            Write-WorkerError 'Limita de 15 minute a rendererului a expirat.'
            [void]$worker.WaitForExit(5000)
        } else {
            try { $tail = @(Get-Content -LiteralPath $log -Encoding UTF8 -ErrorAction Stop) } catch { $tail = @() }
            while ($read -lt $tail.Count) {
                if ($tail[$read++] -match '^(\S+) PY PROGRES (.*)$') { Write-ProgressLine $Matches[2] $Matches[1] }
            }
            $worker.WaitForExit()
            $exitCode = $worker.ExitCode
            $published = @($tail | Where-Object { $_ -match ' PY PUBLICARE_CONFIRMATA$' }).Count -gt 0
            $confirmed = $published -and [IO.File]::Exists($job.output) -and [IO.File]::Exists($job.output + '.wf.json')
            if (!$confirmed -or ($null -ne $exitCode -and $exitCode -ne 0)) {
                $message = ''
                try {
                    $stream = [IO.File]::Open($stderr, 'Open', 'Read', ([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
                    try {
                        $reader = [IO.StreamReader]::new($stream)
                        try { $message = $reader.ReadToEnd().Trim() } finally { $reader.Dispose() }
                    } finally { $stream.Dispose() }
                } catch {
                    $message = 'Jurnalul rendererului nu a putut fi citit: ' + $_.Exception.Message
                }
                if (!$message) {
                    $message = if ($null -eq $exitCode) { 'Proces terminat fără confirmarea publicării.' }
                               else { 'Proces terminat cu codul ' + $exitCode + ', fără export confirmat.' }
                }
                Write-WorkerError $message
            } else {
                $script:percent = 100
                Show-Loading
                Clear-Loading
                Write-ProgressLine '100% | Export confirmat.' -color Green
                if ($env:PAIC_WF_KEEP_DIAGNOSTIC -ne '1') {
                    try { [IO.File]::Delete($job.output + '.wf.json') }
                    catch { Write-ProgressLine ('Diagnostic păstrat: ' + $_.Exception.Message) }
                }
                Close-Job
                if ($env:PAIC_WF_KEEP_DIAGNOSTIC -eq '0') { try { [IO.File]::Delete($log) } catch {} }
            }
        }
        $worker.Dispose()
        $done = $true
    }
    if (!$done -and !$waitingForDialog -and $activity.Elapsed.TotalMinutes -ge 16) {
        Write-ProgressLine 'Limita de așteptare fără progres a expirat. Verifică jurnalul și destinația exportului.'
        break
    }
    if (-not $done) {
        if ($waitingForDialog) { Start-Sleep -Milliseconds 500 }
        else { Show-Loading; Start-Sleep -Milliseconds 150 }
    }
}
Clear-Loading
Write-Host ''
if ([Console]::IsInputRedirected) { return }
Write-Host 'Apasă orice tastă pentru închidere. Consola se închide automat după 60 de secunde.' -ForegroundColor Cyan
$close = [Diagnostics.Stopwatch]::StartNew()
while ($close.Elapsed.TotalSeconds -lt 60) {
    if ([Console]::KeyAvailable) { [void][Console]::ReadKey($true); break }
    Start-Sleep -Milliseconds 100
}
