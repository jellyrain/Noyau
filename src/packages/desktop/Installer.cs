using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Windows.Forms;

internal static class Installer
{
    [STAThread]
    private static int Main(string[] args)
    {
        var assembly = Assembly.GetExecutingAssembly();
        var product = assembly.GetManifestResourceNames()[0];
        bool interactive = args.Length == 0;
        if (args.Length == 2 && args[0] == "--extract")
        {
            try { Extract(assembly, product, args[1]); return 0; }
            catch (Exception error) { Console.Error.WriteLine(error.Message); return 1; }
        }
        if (!interactive && (args.Length != 3 || args[0] != "--install")) return 2;

        var programs = interactive
            ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs")
            : Path.GetFullPath(args[1]);
        var desktop = interactive ? Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory) : Path.GetFullPath(args[2]);
        var target = Path.Combine(programs, product);
        try
        {
            if (interactive && MessageBox.Show("安装到 " + target + " 并创建桌面快捷方式？", product,
                MessageBoxButtons.OKCancel) != DialogResult.OK) return 0;
            Install(assembly, product, target, desktop);
            if (interactive) MessageBox.Show("安装完成。请从桌面快捷方式打开 " + product + "。", product);
            return 0;
        }
        catch (Exception error)
        {
            if (interactive) MessageBox.Show(error.Message, "安装失败");
            else Console.Error.WriteLine(error.Message);
            return 1;
        }
    }

    private static void Extract(Assembly assembly, string product, string stage)
    {
        using (var stream = assembly.GetManifestResourceStream(product))
        using (var archive = new ZipArchive(stream, ZipArchiveMode.Read))
            archive.ExtractToDirectory(stage);
    }

    private static void Install(Assembly assembly, string product, string target, string desktop)
    {
        var shortcut = Path.Combine(desktop, product + ".lnk");
        if (Directory.Exists(target) || File.Exists(shortcut))
            throw new IOException("安装目录或桌面快捷方式已存在：" + product);

        var stage = target + "." + Guid.NewGuid().ToString("N");
        var temporaryLink = Path.Combine(desktop, Guid.NewGuid().ToString("N") + ".lnk");
        Directory.CreateDirectory(stage);
        try
        {
            Extract(assembly, product, stage);
            Directory.CreateDirectory(desktop);
            dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
            dynamic link = shell.CreateShortcut(temporaryLink);
            link.TargetPath = Path.Combine(target, product + ".exe");
            link.WorkingDirectory = target;
            link.Save();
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
