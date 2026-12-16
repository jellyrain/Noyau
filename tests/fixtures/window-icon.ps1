param([long]$WindowHandle)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -Namespace Noyau -Name WindowIcon -MemberDefinition @"
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam);
"@
$WM_GETICON = 0x007F
$ICON_BIG = [IntPtr]1
$icon = [Noyau.WindowIcon]::SendMessage([IntPtr]$WindowHandle, $WM_GETICON, $ICON_BIG, [IntPtr]::Zero)
$bitmap = [System.Drawing.Icon]::FromHandle($icon).ToBitmap()
try { $bitmap.GetPixel(8, 8).ToArgb().ToString("X8") }
finally { $bitmap.Dispose() }
