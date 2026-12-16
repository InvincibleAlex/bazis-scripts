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
$title = 'Export Wireframe / Cadru'
$choices = [ordered]@{
    '01' = 'F01 — Ansamblu mobilier / Specificație generală'
    '02' = 'F02 — Ansamblu mobilier / Materialitate'
    '03' = 'F03 — Ansamblu mobilier / Geometrie și încadrare'
}
$state = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'PAIC/Wireframe/sheets.json'
try {
    $sheets = @(Show-ExportChoices $owner $title $choices $state)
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
        $save.FileName = [IO.Path]::GetFileNameWithoutExtension($filename) + ' - Cadru ' + $mode + $(if ($selectedOnly) { ' - selectie' }) + '.pdf'
        Trace-Startup 'afișare destinație PDF'
        while ($save.ShowDialog($owner) -eq 'OK') {
            if ([IO.File]::Exists($save.FileName) -or [IO.File]::Exists($save.FileName + '.wf.json')) {
                [void][Windows.Forms.MessageBox]::Show('PDF-ul sau diagnosticul există deja. Alegeți un nume nou.', $title)
                continue
            }
            Save-ExportChoices $state $sheets
            Send-Result (@{ sheets = $sheets; output = $save.FileName; selected_only = $selectedOnly } | ConvertTo-Json -Compress)
        }
    } finally {
        $save.Dispose()
    }
} finally {
    $owner.Dispose()
}
Stop-Now
