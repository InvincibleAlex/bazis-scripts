$ErrorActionPreference = 'Stop'
. $env:PAIC_WF_THEME
$terminalPid = [int]$env:PAIC_WF_TERMINAL_PID
$hasSelection = $env:PAIC_WF_HAS_SELECTION -eq '1'
$log = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:PAIC_WF_LOG64))
function Trace-Startup($step) {
    try { [IO.File]::AppendAllText($log, ([DateTime]::UtcNow.ToString('o') + ' PS ' + $step + "`r`n")) }
    catch {}
}
function Stop-Now {
    # The file dialogs load shell extensions (OneDrive, archivers...) that can keep PowerShell
    # alive after the answer; BAZIS waits for this process, so it ends here, at once.
    try { [Console]::Out.Flush() } catch {}
    Trace-Startup 'ieșire'
    Add-Type -Namespace Paic -Name Exit -MemberDefinition '[DllImport("kernel32.dll")] public static extern bool TerminateProcess(IntPtr process, uint code); [DllImport("kernel32.dll")] public static extern IntPtr GetCurrentProcess();'
    [void][Paic.Exit]::TerminateProcess([Paic.Exit]::GetCurrentProcess(), 0)
}
function Send-Result($json) {
    [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json)))
    Stop-Now
}Trace-Startup 'intrare PowerShell'
Add-Type -Namespace BazisExport -Name DialogLifetime -MemberDefinition '
public static void Watch(int pid) {
    System.Diagnostics.Process terminal;
    try { terminal = System.Diagnostics.Process.GetProcessById(pid); }
    catch (System.ArgumentException) { System.Environment.Exit(0); return; }
    System.Threading.ThreadPool.QueueUserWorkItem(delegate {
        using (terminal) { terminal.WaitForExit(); }
        System.Environment.Exit(0);
    });
}'
[BazisExport.DialogLifetime]::Watch($terminalPid)
Trace-Startup 'WinForms încărcat'
$filename = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:PAIC_WF_MODEL64))
$owner = New-Object Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $true
$owner.Text = 'Export Wireframe - selectie'
$owner.StartPosition = 'CenterScreen'
$owner.Opacity = 0
$owner.Show()
$owner.Activate()
if ($env:PAIC_WF_PICTURE_ONLY -eq '1') {
    $picker = New-Object Windows.Forms.OpenFileDialog
    try {
        $picker.Title = 'Alege imaginea exportată din BAZIS sau anulează documentul'
        $picker.Filter = 'Imagine BAZIS (*.png;*.bmp;*.jpg;*.jpeg)|*.png;*.bmp;*.jpg;*.jpeg'
        $picker.InitialDirectory = [IO.Path]::GetDirectoryName($filename)
        if ($picker.ShowDialog($owner) -eq 'OK') {
            Send-Result (@{ picture = $picker.FileName } | ConvertTo-Json -Compress)
        }
        Stop-Now
    } finally { $picker.Dispose() }
}
$selectedOnly = $false
if ($hasSelection) {
    $scope = Show-ExportScope $owner
    if ($scope -eq 'Cancel') { Stop-Now }
    $selectedOnly = $scope -eq 'Yes'
}
$form = New-ExportDialog 'Export Wireframe / Cadru' 565 230
$choices = [ordered]@{
    F01 = 'F01 — Ansamblu mobilier / Specificație generală'
    F02 = 'F02 — Ansamblu mobilier / Materialitate'
    F03 = 'F03 — Ansamblu mobilier / Geometrie și încadrare'
}
$state = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'PAIC/Wireframe/sheets.json'
$previous = @('01','02','03')
try {
    if ([IO.File]::Exists($state)) {
        $saved = @(ConvertFrom-Json ([IO.File]::ReadAllText($state)))
        if ($saved.Count -gt 0 -and @($saved | Where-Object { $_ -notin @('01','02','03') }).Count -eq 0) {
            $previous = $saved
        }
    }
} catch { Trace-Startup 'preferință foi ilizibilă' }
$buttons = @{}
$top = 20
foreach ($key in $choices.Keys) {
    $choice = New-Object Windows.Forms.CheckBox
    $choice.SetBounds(24, $top, 517, 36)
    Set-ExportToggleStyle $choice
    $choice.Text = $choices[$key]
    $choice.Checked = $choice.Enabled -and ($key.Substring(1) -in $previous)
    $form.Controls.Add($choice)
    $buttons[$key] = $choice
    $top += 47
}
$continue = New-Object Windows.Forms.Button
$continue.Text = 'Continuă'
$continue.SetBounds(273, 164, 128, 42)
Set-ExportButtonStyle $continue $true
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
$cancel.SetBounds(413, 164, 128, 42)
Set-ExportButtonStyle $cancel $false
$cancel.DialogResult = 'Cancel'
$form.Controls.Add($cancel)
$form.CancelButton = $cancel
try {
    Trace-Startup 'afișare fereastră proprietar'
    Trace-Startup 'afișare selecție foi'
    $answer = $form.ShowDialog($owner)
    Trace-Startup ('selecție foi: ' + $answer)
    if ($answer -ne 'OK') { Stop-Now }
    $sheets = @($choices.Keys | Where-Object { $buttons[$_].Enabled -and $buttons[$_].Checked } |
        ForEach-Object { $_.Substring(1) })
    if (!$sheets.Count) { Stop-Now }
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
            Send-Result (@{ sheets = $sheets; output = $save.FileName; selected_only = $selectedOnly } | ConvertTo-Json -Compress)
        }
    } finally {
        $save.Dispose()
    }
} finally {
    $form.Dispose()
    $owner.Dispose()
}
Stop-Now
