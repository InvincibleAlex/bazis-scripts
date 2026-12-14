$owner = New-Object Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $true
$owner.Text = 'BAZIS - Export'
$owner.StartPosition = 'CenterScreen'
$owner.Opacity = 0
$owner.Show()
$owner.Activate()
try {
    [Console]::WriteLine((Show-ExportScope $owner).ToString())
} finally { $owner.Dispose() }
