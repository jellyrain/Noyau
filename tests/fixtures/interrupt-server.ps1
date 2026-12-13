param([int]$CommandId, [string]$NodePath)
$ErrorActionPreference = 'Stop'
Add-Type -Namespace Noyau -Name ConsoleSignal -MemberDefinition @'
  [DllImport("kernel32.dll")] public static extern bool FreeConsole();
  [DllImport("kernel32.dll")] public static extern bool AttachConsole(int pid);
  [DllImport("kernel32.dll")] public static extern int GetConsoleProcessList([Out] int[] pids, int size);
  [DllImport("kernel32.dll")] public static extern bool SetConsoleCtrlHandler(IntPtr handler, bool ignore);
  [DllImport("kernel32.dll")] public static extern bool GenerateConsoleCtrlEvent(int signal, int group);
'@
[void][Noyau.ConsoleSignal]::FreeConsole()
if (![Noyau.ConsoleSignal]::AttachConsole($CommandId)) { throw 'AttachConsole failed' }
$members = New-Object int[] 3
if ([Noyau.ConsoleSignal]::GetConsoleProcessList($members, 3) -ne 3) { throw 'Expected an isolated console' }
$server = $members | Where-Object { $_ -ne $PID -and $_ -ne $CommandId }
if ((Get-Process -Id $server).Path -ne $NodePath) { throw 'Unexpected console process' }
if (![Noyau.ConsoleSignal]::SetConsoleCtrlHandler([IntPtr]::Zero, $true)) { throw 'SetConsoleCtrlHandler failed' }
if (![Noyau.ConsoleSignal]::GenerateConsoleCtrlEvent(0, 0)) { throw 'Ctrl+C failed' }
