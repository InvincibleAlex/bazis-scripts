param([string]$InitialDirectory, [int]$TerminalPid, [switch]$CheckOnly)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class TableFolderPicker {
    [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
    private class FileOpenDialog {}
    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("42F85136-DB7E-439C-85F1-E4075D135FC8")]
    private interface IFileDialog {
        [PreserveSig] int Show(IntPtr owner);
        void SetFileTypes(); void SetFileTypeIndex(); void GetFileTypeIndex();
        void Advise(); void Unadvise();
        void SetOptions(uint options); void GetOptions(out uint options);
        void SetDefaultFolder(IShellItem item); void SetFolder(IShellItem item);
        void GetFolder(); void GetCurrentSelection(); void SetFileName(); void GetFileName();
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
        void SetOkButtonLabel(); void SetFileNameLabel();
        void GetResult(out IShellItem item);
    }
    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE")]
    private interface IShellItem {
        void BindToHandler(); void GetParent();
        void GetDisplayName(uint kind, [MarshalAs(UnmanagedType.LPWStr)] out string name);
    }
    [DllImport("shell32.dll", CharSet=CharSet.Unicode, PreserveSig=false)]
    private static extern void SHCreateItemFromParsingName(string path, IntPtr context, ref Guid iid, out IShellItem item);

    // Only the dedicated picker exits when the progress console closes.
    public static void WatchConsole(int pid) {
        System.Diagnostics.Process console;
        try { console = System.Diagnostics.Process.GetProcessById(pid); }
        catch (ArgumentException) { Environment.Exit(0); return; }
        System.Threading.ThreadPool.QueueUserWorkItem(delegate {
            using (console) { console.WaitForExit(); }
            Environment.Exit(0);
        });
    }
    public static string Pick(string initial, bool checkOnly, IntPtr owner) {
        IFileDialog dialog = (IFileDialog)new FileOpenDialog();
        uint options;
        dialog.GetOptions(out options);
        dialog.SetOptions(options | 0x20 | 0x40); // Pick folders on the file system.
        dialog.SetTitle("Alege folderul pentru exportul tabelelor");
        if (System.IO.Directory.Exists(initial)) {
            IShellItem start;
            Guid iid = typeof(IShellItem).GUID;
            SHCreateItemFromParsingName(initial, IntPtr.Zero, ref iid, out start);
            dialog.SetFolder(start);
        }
        if (checkOnly) return null;
        int hr = dialog.Show(owner);
        if (hr == unchecked((int)0x800704C7)) return null;
        Marshal.ThrowExceptionForHR(hr);
        IShellItem result;
        dialog.GetResult(out result);
        string folder;
        result.GetDisplayName(0x80058000, out folder); // SIGDN_FILESYSPATH
        return folder;
    }
}
"@
if ($CheckOnly) {
    [void][TableFolderPicker]::Pick($InitialDirectory, $true, [IntPtr]::Zero)
    return
}
if ($TerminalPid) { [TableFolderPicker]::WatchConsole($TerminalPid) }
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form
try {
    $owner.Text = 'Export Tabele - alegere folder'
    $owner.StartPosition = 'CenterScreen'
    $owner.TopMost = $true
    $owner.ShowInTaskbar = $true
    $owner.Opacity = 0
    $owner.Show()
    $owner.Activate()
    $folder = [TableFolderPicker]::Pick($InitialDirectory, $false, $owner.Handle)
} finally {
    $owner.Dispose()
}
if ($folder) { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($folder)) }
