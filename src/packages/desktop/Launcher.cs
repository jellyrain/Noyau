using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Windows.Forms;

internal static class Launcher
{
    private static void AppendArgument(StringBuilder command, string value)
    {
        command.Append(" \"");
        int slashes = 0;
        foreach (char c in value)
        {
            if (c == '\\') { slashes++; continue; }
            command.Append('\\', c == '"' ? 2 * slashes + 1 : slashes);
            command.Append(c);
            slashes = 0;
        }
        command.Append('\\', 2 * slashes);
        command.Append('"');
    }

    private static int Run(string directory, string args)
    {
        var start = new ProcessStartInfo(Path.Combine(directory, Path.GetFileName(Application.ExecutablePath)), args) {
            UseShellExecute = false
        };
        using (var child = Process.Start(start))
        {
            child.WaitForExit();
            return child.ExitCode;
        }
    }

    private static void CopyProgram(string source, string target)
    {
        Directory.CreateDirectory(target);
        foreach (string file in Directory.GetFiles(source)) File.Copy(file, Path.Combine(target, Path.GetFileName(file)));
        foreach (string dir in Directory.GetDirectories(source)) CopyProgram(dir, Path.Combine(target, Path.GetFileName(dir)));
    }

    private static void RemoveWorker(string worker)
    {
        for (int attempt = 1; Directory.Exists(worker); attempt++)
        {
            try { Directory.Delete(worker, true); return; }
            catch (Exception error)
            {
                if (attempt > 10 || !(error is IOException || error is UnauthorizedAccessException)) throw;
                System.Threading.Thread.Sleep(50 * attempt);
            }
        }
    }

    private static int Main(string[] args)
    {
        try
        {
            string root = AppDomain.CurrentDomain.BaseDirectory;
            string current = Path.Combine(root, "current");
            string request = Path.Combine(root, ".noyau-" + Guid.NewGuid().ToString("N"));
            string worker = request + ".worker";
            var command = new StringBuilder();
            foreach (string arg in args) if (!arg.StartsWith("--noyau-")) AppendArgument(command, arg);
            AppendArgument(command, "--noyau-installation=" + root);
            AppendArgument(command, "--noyau-request=" + request);
            try
            {
                int code = Run(current, command.ToString());
                while (code == 0 && File.Exists(request))
                {
                    // Windows 不能移动正在运行的程序目录。只在升级时给更新程序复制一份旧版。
                    try
                    {
                        CopyProgram(current, worker);
                        code = Run(worker, command.ToString() + " --noyau-worker");
                    }
                    finally { RemoveWorker(worker); }
                }
                return code;
            }
            finally { File.Delete(request); }
        }
        catch (Exception error) { MessageBox.Show(error.Message, "启动失败"); return 1; }
    }
}
