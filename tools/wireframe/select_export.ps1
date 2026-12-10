$ErrorActionPreference = 'Stop'
$log = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:PAIC_WF_LOG64))
function Trace-Startup($step) {
    try { [IO.File]::AppendAllText($log, ([DateTime]::UtcNow.ToString('o') + ' PS ' + $step + "`r`n")) }
    catch {}
}
Trace-Startup 'intrare PowerShell'
Add-Type -AssemblyName System.Windows.Forms
Trace-Startup 'WinForms încărcat'
$filename = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:PAIC_WF_MODEL64))
if ($env:PAIC_WF_PICTURE_ONLY -eq '1') {
    $picker = New-Object Windows.Forms.OpenFileDialog
    try {
        $picker.Title = 'Alege imaginea exportată din BAZIS sau anulează documentul'
        $picker.Filter = 'Imagine BAZIS (*.png;*.bmp;*.jpg;*.jpeg)|*.png;*.bmp;*.jpg;*.jpeg'
        $picker.InitialDirectory = [IO.Path]::GetDirectoryName($filename)
        if ($picker.ShowDialog() -eq 'OK') {
            $json = @{ picture = $picker.FileName } | ConvertTo-Json -Compress
            [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json))
        }
        return
    } finally { $picker.Dispose() }
}
$form = New-Object Windows.Forms.Form
$form.Text = 'Export Wireframe / Cadru'
$form.ClientSize = New-Object Drawing.Size(465, 210)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$form.TopMost = $true
$choices = [ordered]@{
    F01 = 'F01 — Ansamblu mobilier / Specificație generală'
    F02 = 'F02 — Ansamblu mobilier / Materialitate'
    F03 = 'F03 — Ansamblu mobilier / Geometrie și încadrare'
}
$state = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'PAIC/Wireframe/sheets.json'
$previous = @('01','03')
try {
    if ([IO.File]::Exists($state)) {
        $saved = @(ConvertFrom-Json ([IO.File]::ReadAllText($state)))
        if ($saved.Count -gt 0 -and @($saved | Where-Object { $_ -notin @('01','02','03') }).Count -eq 0) {
            $previous = $saved
        }
    }
} catch { Trace-Startup 'preferință foi ilizibilă' }
$buttons = @{}
$top = 13
foreach ($key in $choices.Keys) {
    $choice = New-Object Windows.Forms.CheckBox
    $choice.SetBounds(14, $top, 430, 26)
    $choice.Text = $choices[$key]
    $choice.Checked = $choice.Enabled -and ($key.Substring(1) -in $previous)
    $form.Controls.Add($choice)
    $buttons[$key] = $choice
    $top += 31
}
$editor = New-Object Windows.Forms.CheckBox
$editor.SetBounds(14, $top + 4, 430, 26)
$editor.Text = 'Și editorul de așezare (pagină HTML lângă PDF)'
$form.Controls.Add($editor)
$continue = New-Object Windows.Forms.Button
$continue.Text = 'Continuă'
$continue.SetBounds(253, 165, 94, 29)
$continue.DialogResult = 'OK'
$form.Controls.Add($continue)
$form.AcceptButton = $continue
$refresh = { $continue.Enabled = $buttons['F01'].Checked -or $buttons['F02'].Checked -or $buttons['F03'].Checked }
$buttons['F01'].Add_CheckedChanged($refresh)
$buttons['F02'].Add_CheckedChanged($refresh)
$buttons['F03'].Add_CheckedChanged($refresh)
& $refresh
$cancel = New-Object Windows.Forms.Button
$cancel.Text = 'Anulează'
$cancel.SetBounds(354, 165, 94, 29)
$cancel.DialogResult = 'Cancel'
$form.Controls.Add($cancel)
$form.CancelButton = $cancel
$owner = New-Object Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.Opacity = 0
try {
    Trace-Startup 'afișare fereastră proprietar'
    $owner.Show()
    Trace-Startup 'afișare selecție foi'
    $answer = $form.ShowDialog($owner)
    Trace-Startup ('selecție foi: ' + $answer)
    if ($answer -ne 'OK') { return }
    $sheets = @($choices.Keys | Where-Object { $buttons[$_].Enabled -and $buttons[$_].Checked } |
        ForEach-Object { $_.Substring(1) })
    if (!$sheets.Count) { return }
    $mode = ($sheets | ForEach-Object { 'F' + $_ }) -join '+'
    $save = New-Object Windows.Forms.SaveFileDialog
    try {
        $save.Title = 'Salvează Export Wireframe / Cadru'
        $save.Filter = 'PDF (*.pdf)|*.pdf'
        $save.DefaultExt = 'pdf'
        $save.AddExtension = $true
        $save.OverwritePrompt = $false
        $save.InitialDirectory = [IO.Path]::GetDirectoryName($filename)
        $save.FileName = [IO.Path]::GetFileNameWithoutExtension($filename) + ' - Cadru ' + $mode + '.pdf'
        Trace-Startup 'afișare destinație PDF'
        while ($save.ShowDialog($owner) -eq 'OK') {
            if ([IO.File]::Exists($save.FileName) -or [IO.File]::Exists($save.FileName + '.wf.json')) {
                [void][Windows.Forms.MessageBox]::Show('PDF-ul sau diagnosticul există deja. Alegeți un nume nou.', $form.Text)
                continue
            }
            try {
                [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($state))
                $temporary = $state + '.' + [Guid]::NewGuid().ToString('N')
                [IO.File]::WriteAllText($temporary, (ConvertTo-Json -InputObject $sheets -Compress))
                if ([IO.File]::Exists($state)) { [IO.File]::Replace($temporary,$state,$null) }
                else { [IO.File]::Move($temporary,$state) }
            } catch { Trace-Startup 'preferința locală nu a fost salvată' }
            finally {
                if ($temporary) { try { [IO.File]::Delete($temporary) } catch {} }
            }
            $json = @{ sheets = $sheets; output = $save.FileName; editor = $editor.Checked } | ConvertTo-Json -Compress
            [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json))
            break
        }
    } finally {
        $save.Dispose()
    }
} finally {
    $form.Dispose()
    $owner.Dispose()
}
