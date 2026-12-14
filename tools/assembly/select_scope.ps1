$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'export_dialog_theme.ps1')
$terminalPid = [int]$env:BAZIS_EXPORT_TERMINAL_PID
. (Join-Path $PSScriptRoot 'watch_dialog.ps1')
$owner = New-Object Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $true
$owner.Text = 'BAZIS - Export'
$owner.StartPosition = 'CenterScreen'
$owner.Opacity = 0
$owner.Show()
$owner.Activate()
try {
    if ($env:BAZIS_EXPORT_TABLE_FORMATS -eq '1') {
        $choices = [ordered]@{ Cubis='Cubis'; Komodo='Komodo'; Holver='Holver' }
        $state = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'PAIC/Tables/formats.json'
        $formats = @(Show-ExportChoices $owner 'BAZIS - Export Tabele' $choices $state)
        if ($formats.Count) {
            Save-ExportChoices $state $formats
            [Console]::WriteLine(($formats -join ','))
        }
    } else {
        [Console]::WriteLine((Show-ExportScope $owner).ToString())
    }
} finally { $owner.Dispose() }
