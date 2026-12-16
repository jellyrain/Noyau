using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32.SafeHandles;

internal static class Installer
{
    private static readonly Assembly Package = Assembly.GetExecutingAssembly();

    private sealed class Options
    {
        public string Product { get; set; }
        public string Directory { get; set; }
        public string[] Drives { get; set; }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        bool interactive = args.Length == 0;
        if (!interactive) Console.SetError(new StreamWriter(Console.OpenStandardError(), new UTF8Encoding(false)) { AutoFlush = true });
        if (args.Length == 2 && args[0] == "--extract")
        {
            try { Extract(args[1]); return 0; }
            catch (Exception error) { Console.Error.WriteLine(error.Message); return 1; }
        }
        if (!interactive && (args.Length != 3 || (args[0] != "--install" && args[0] != "--install-default"))) return 2;

        try
        {
            Options options;
            using (var reader = new StreamReader(Package.GetManifestResourceStream("installer.json")))
                options = new JavaScriptSerializer().Deserialize<Options>(reader.ReadToEnd());
            var product = options.Product;
            var desktop = interactive ? Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory) : args[2];
            var programs = interactive ? Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData) : args[1];
            if (interactive || args[0] == "--install-default") programs = Path.Combine(programs, "Programs");
            var target = Path.Combine(Path.GetFullPath(programs), product);
            if (interactive)
            {
                Application.EnableVisualStyles();
                target = ChooseLocation(options, target);
                if (target == null) return 0;
            }
            Install(options, target, Path.GetFullPath(desktop));
            if (interactive) MessageBox.Show("安装完成。请从桌面快捷方式打开 " + product + "。", product);
            return 0;
        }
        catch (Exception error)
        {
            string message = error is InvalidOperationException ? error.Message :
                "安装位置不可用，请检查目录写入权限和剩余空间，或选择其他位置。\n" + error.Message;
            if (interactive) MessageBox.Show(message, "安装失败");
            else Console.Error.WriteLine(message);
            return 1;
        }
    }

    private static string ChooseLocation(Options options, string target)
    {
        var product = options.Product;
        using (var form = new Form {
            Font = System.Drawing.SystemFonts.MessageBoxFont,
            Text = "安装 " + product, StartPosition = FormStartPosition.CenterScreen,
            FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false,
            AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Padding = new Padding(12)
        })
        {
            var path = new TextBox { Text = target, ReadOnly = true, Width = 370 };
            var browse = new Button { Text = "更改位置…", AutoSize = true };
            browse.Click += delegate {
                using (var picker = new FolderBrowserDialog {
                    Description = "选择父目录，安装程序会在其中新建 " + product + " 文件夹",
                    SelectedPath = Path.GetDirectoryName(path.Text)
                })
                    if (picker.ShowDialog(form) == DialogResult.OK) path.Text = Path.Combine(picker.SelectedPath, product);
            };
            var install = new Button { Text = "安装", DialogResult = DialogResult.OK };
            var cancel = new Button { Text = "取消", DialogResult = DialogResult.Cancel };
            var layout = new FlowLayoutPanel {
                AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, WrapContents = false, FlowDirection = FlowDirection.TopDown
            };
            layout.Controls.Add(new Label { Text = "安装到以下目录，并创建桌面快捷方式", AutoSize = true });
            if (options.Drives != null)
                layout.Controls.Add(new Label { Text = "可选驱动器 " + String.Join("、", options.Drives), AutoSize = true });
            layout.Controls.Add(new FlowLayoutPanel {
                AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, WrapContents = false, Controls = { path, browse }
            });
            layout.Controls.Add(new FlowLayoutPanel {
                AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Anchor = AnchorStyles.Right, Controls = { install, cancel }
            });
            form.Controls.Add(layout);
            form.AcceptButton = install;
            form.CancelButton = cancel;
            return form.ShowDialog() == DialogResult.OK ? path.Text : null;
        }
    }

    private static void Extract(string stage)
    {
        using (var stream = Package.GetManifestResourceStream("payload.zip"))
        using (var archive = new ZipArchive(stream, ZipArchiveMode.Read))
            archive.ExtractToDirectory(stage);
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern SafeFileHandle CreateFile(string path, int access, FileShare share, IntPtr security,
        FileMode mode, int attributes, IntPtr template);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern uint GetFinalPathNameByHandle(SafeFileHandle file, StringBuilder path, uint size, uint flags);

    private static string RealPath(string path)
    {
        if (!Directory.Exists(path))
        {
            var parent = Path.GetDirectoryName(path);
            if (parent == null) throw new IOException("找不到驱动器：" + path);
            return Path.Combine(RealPath(parent), Path.GetFileName(path));
        }
        const int BackupSemantics = 0x02000000;
        using (var directory = CreateFile(path, 0, FileShare.ReadWrite | FileShare.Delete, IntPtr.Zero,
            FileMode.Open, BackupSemantics, IntPtr.Zero))
        {
            var buffer = new StringBuilder(32768);
            uint length = directory.IsInvalid ? 0 : GetFinalPathNameByHandle(directory, buffer, (uint)buffer.Capacity, 0);
            if (length == 0 || length >= buffer.Capacity) throw new IOException("无法核对实际目录：" + path);
            var final = buffer.ToString();
            if (final.StartsWith(@"\\?\UNC\")) return @"\\" + final.Substring(8);
            return final.StartsWith(@"\\?\") ? final.Substring(4) : final;
        }
    }

    private static bool ContainsPath(string parent, string path)
    {
        return (path.TrimEnd('\\') + "\\").StartsWith(parent.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase);
    }

    [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
    private class ShellLink {}

    // WScript.Shell 的目标路径受系统代码页限制。按 IShellLinkW 的原始顺序声明方法。
    [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellLinkW
    {
        void GetPath(IntPtr path, int capacity, IntPtr data, uint flags);
        void GetIDList(out IntPtr id);
        void SetIDList(IntPtr id);
        void GetDescription(IntPtr value, int capacity);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string value);
        void GetWorkingDirectory(IntPtr path, int capacity);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string path);
        void GetArguments(IntPtr value, int capacity);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string value);
        void GetHotkey(out ushort key);
        void SetHotkey(ushort key);
        void GetShowCmd(out int command);
        void SetShowCmd(int command);
        void GetIconLocation(IntPtr path, int capacity, out int index);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string path, int index);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string path, uint reserved);
        void Resolve(IntPtr window, uint flags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string path);
    }

    private static void WriteShortcut(string file, string target, string product)
    {
        var link = (IShellLinkW)new ShellLink();
        link.SetPath(Path.Combine(target, product + ".exe"));
        link.SetWorkingDirectory(target);
        ((System.Runtime.InteropServices.ComTypes.IPersistFile)link).Save(file, true);
    }

    private static void Install(Options options, string target, string desktop)
    {
        var product = options.Product;
        var shortcut = Path.Combine(desktop, product + ".lnk");
        if (Directory.Exists(target) || File.Exists(target))
            throw new InvalidOperationException("安装目录已存在，请另选位置：" + target);
        if (File.Exists(shortcut) || Directory.Exists(shortcut))
            throw new InvalidOperationException("桌面快捷方式已存在，请先确认是否已安装：" + shortcut);
        var location = RealPath(target);
        var shortcutDirectory = RealPath(desktop);
        if (options.Drives != null && !Array.Exists(options.Drives, drive => location.StartsWith(drive, StringComparison.OrdinalIgnoreCase)))
            throw new InvalidOperationException("此产品只允许安装到以下驱动器，请更改位置：" + String.Join("、", options.Drives));
        if (ContainsPath(location, shortcutDirectory))
            throw new InvalidOperationException("请在安装目录外创建快捷方式。");
        if (options.Directory != null)
        {
            var home = Environment.GetEnvironmentVariable("USERPROFILE") ?? Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            var data = RealPath(Path.GetFullPath(Path.Combine(home, options.Directory)));
            if (ContainsPath(data, location) || ContainsPath(location, data) || ContainsPath(data, shortcutDirectory))
                throw new InvalidOperationException("程序和资料目录须分别存放，请避开：" + data);
        }

        var stage = target + "." + Guid.NewGuid().ToString("N");
        var temporaryLink = Path.Combine(desktop, Guid.NewGuid().ToString("N") + ".lnk");
        Directory.CreateDirectory(stage);
        try
        {
            Extract(stage);
            Directory.CreateDirectory(desktop);
            WriteShortcut(temporaryLink, target, product);
            var extracted = Path.Combine(stage, product);
            File.WriteAllText(Path.Combine(extracted, ".noyau-installed"), "");
            Directory.Move(extracted, target);
            try { File.Move(temporaryLink, shortcut); }
            catch
            {
                Directory.Move(target, extracted);
                throw;
            }
        }
        finally
        {
            if (File.Exists(temporaryLink)) File.Delete(temporaryLink);
            Directory.Delete(stage, true);
        }
    }
}
