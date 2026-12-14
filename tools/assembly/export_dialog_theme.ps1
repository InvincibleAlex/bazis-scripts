Add-Type -Namespace BazisExport -Name DialogDpi -MemberDefinition '
[DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);'
try { [void][BazisExport.DialogDpi]::SetThreadDpiAwarenessContext([IntPtr](-4)) }
catch {}
Add-Type -AssemblyName System.Windows.Forms
[Windows.Forms.Application]::EnableVisualStyles()

function New-ExportDialog($title, $width, $height) {
    $dialog = New-Object Windows.Forms.Form
    $dialog.Text = $title
    $dialog.Font = New-Object Drawing.Font('Segoe UI', 10)
    $dialog.AutoScaleDimensions = New-Object Drawing.SizeF(96, 96)
    $dialog.AutoScaleMode = 'Dpi'
    $dialog.BackColor = [Drawing.Color]::White
    $dialog.ClientSize = New-Object Drawing.Size($width, $height)
    $dialog.StartPosition = 'CenterScreen'
    $dialog.FormBorderStyle = 'FixedDialog'
    $dialog.MaximizeBox = $false
    $dialog.MinimizeBox = $false
    $dialog.TopMost = $true
    return $dialog
}

function Set-ExportButtonStyle($button, [bool]$primary) {
    $button.FlatStyle = 'Flat'
    $button.Add_Paint({
        param($control, $eventArgs)
        $graphics = $eventArgs.Graphics
        $graphics.Clear([Drawing.Color]::White)
        $graphics.SmoothingMode = 'AntiAlias'
        $diameter = [int][Math]::Round(16 * $control.Height / 42)
        $right = $control.Width - $diameter - 2
        $bottom = $control.Height - $diameter - 2
        $outline = New-Object Drawing.Drawing2D.GraphicsPath
        $background = if ($control.Enabled) { $control.BackColor } else { [Drawing.Color]::Gainsboro }
        $brush = New-Object Drawing.SolidBrush($background)
        try {
            $outline.AddArc(1, 1, $diameter, $diameter, 180, 90)
            $outline.AddArc($right, 1, $diameter, $diameter, 270, 90)
            $outline.AddArc($right, $bottom, $diameter, $diameter, 0, 90)
            $outline.AddArc(1, $bottom, $diameter, $diameter, 90, 90)
            $outline.CloseFigure()
            $graphics.FillPath($brush, $outline)
            $flags = [Windows.Forms.TextFormatFlags]'HorizontalCenter, VerticalCenter, SingleLine'
            $foreground = if ($control.Enabled) { $control.ForeColor } else { [Drawing.Color]::DimGray }
            [Windows.Forms.TextRenderer]::DrawText($graphics, $control.Text, $control.Font,
                $control.ClientRectangle, $foreground, $flags)

        } finally { $brush.Dispose(); $outline.Dispose() }
    })
    $button.FlatAppearance.BorderSize = 0
    $button.BackColor = [Drawing.Color]::FromArgb(236, 241, 247)
    if ($primary) {
        $button.BackColor = [Drawing.Color]::FromArgb(29, 78, 162)
        $button.ForeColor = [Drawing.Color]::White
    }
}

function Set-ExportToggleStyle($toggle) {
    $toggle.Add_CheckedChanged({ $this.Invalidate() })
    $toggle.Add_Paint({
        param($control, $eventArgs)
        $g = $eventArgs.Graphics
        $g.Clear($control.BackColor)
        $g.SmoothingMode = 'AntiAlias'
        $h = [int][Math]::Round($control.Height * 0.50)
        $w = 2 * $h
        $y = [int](($control.Height - $h) / 2)
        $accent = [Drawing.Color]::FromArgb(29, 78, 162)
        $track = New-Object Drawing.Drawing2D.GraphicsPath
        $brush = New-Object Drawing.SolidBrush([Drawing.Color]::White)
        $border = New-Object Drawing.Pen([Drawing.Color]::FromArgb(112, 121, 133))
        try {
            $track.AddArc(2, $y, $h, $h, 90, 180)
            $track.AddArc((2 + $w - $h), $y, $h, $h, 270, 180)
            $track.CloseFigure()
            $brush.Color = if ($control.Checked) { $accent } else { [Drawing.Color]::FromArgb(243, 246, 250) }
            $g.FillPath($brush, $track)
            if (!$control.Checked) { $g.DrawPath($border, $track) }
            $inset = [Math]::Max(2, [int]($h / 5))
            $knob = $h - 2 * $inset
            $x = if ($control.Checked) { 2 + $w - $h + $inset } else { 2 + $inset }
            $brush.Color = if ($control.Checked) { [Drawing.Color]::White } else { $border.Color }
            $g.FillEllipse($brush, $x, ($y + $inset), $knob, $knob)
            $textX = $w + [int]($h * 0.8)
            $label = New-Object Drawing.Rectangle($textX, 0, ($control.Width - $textX), $control.Height)
            $flags = [Windows.Forms.TextFormatFlags]'VerticalCenter, SingleLine, EndEllipsis'
            [Windows.Forms.TextRenderer]::DrawText($g, $control.Text, $control.Font, $label, $control.ForeColor, $flags)
        } finally { $border.Dispose(); $brush.Dispose(); $track.Dispose() }
    })
}

function Show-ExportScope($owner) {
    $scopeDialog = New-ExportDialog 'BAZIS - Export' 510 150
    $question = New-Object Windows.Forms.Label
    $question.Font = New-Object Drawing.Font('Segoe UI', 12)
    $question.SetBounds(20, 23, 450, 38)
    $question.Text = 'Exporți doar selecția?'
    $scopeDialog.Controls.Add($question)
    $left = 24
    foreach ($option in @(@('Da','Yes'), @('Complet','No'), @('Anulează','Cancel'))) {
        $button = New-Object Windows.Forms.Button
        $button.Text = $option[0]
        $button.DialogResult = $option[1]
        Set-ExportButtonStyle $button ($option[1] -eq 'Yes')
        if ($option[1] -eq 'Yes') { $scopeDialog.AcceptButton = $button }
        $button.SetBounds($left, 80, 144, 42)
        $scopeDialog.Controls.Add($button)
        if ($option[1] -eq 'Cancel') { $scopeDialog.CancelButton = $button }
        $left += 159
    }
    try { $scope = $scopeDialog.ShowDialog($owner) }
    finally { $scopeDialog.Dispose() }
    return $scope
}
