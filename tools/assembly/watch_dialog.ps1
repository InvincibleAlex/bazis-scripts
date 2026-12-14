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
