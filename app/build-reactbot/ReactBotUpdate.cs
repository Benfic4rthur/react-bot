using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Management;
using System.Threading;

// GUI subsystem, never a console. Only the machine-wide installer asks for elevation.
internal static class ReactBotUpdate
{
    static string Quote(string value)
    {
        if (value.Contains("\"")) throw new ArgumentException("Argumento inválido.");
        return "\"" + value + "\"";
    }

    // Have Windows own the worker so it survives the Electron process tree closing.
    static int Launch(string[] args)
    {
        args[0] = "--apply";
        string command = Quote(typeof(ReactBotUpdate).Assembly.Location) + " " +
            string.Join(" ", Array.ConvertAll(args, Quote));
        using (var process = new ManagementClass("Win32_Process"))
        using (var input = process.GetMethodParameters("Create"))
        {
            input["CommandLine"] = command;
            input["CurrentDirectory"] = AppDomain.CurrentDomain.BaseDirectory;
            using (var result = process.InvokeMethod("Create", input, null))
                return Convert.ToInt32(result["ReturnValue"]);
        }
    }

    static void CheckVersion(string exe, Version expected)
    {
        var info = FileVersionInfo.GetVersionInfo(exe);
        var actual = new Version(info.ProductMajorPart, info.ProductMinorPart, info.ProductBuildPart);
        if (actual != expected)
            throw new IOException("Versão encontrada " + actual + ". Esperada " + expected + ".");
    }

    static void Run(ProcessStartInfo start, int maxCode)
    {
        using (var process = Process.Start(start))
        {
            process.WaitForExit();
            if (process.ExitCode < 0 || process.ExitCode > maxCode)
                throw new IOException(Path.GetFileName(start.FileName) + " retornou código " + process.ExitCode + ".");
        }
    }

    static void Apply(string exe, string package, Version expected, bool machine)
    {
        if (package.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
        {
            var setup = new ProcessStartInfo(package, "/S --updated " + (machine ? "/allusers" : "/currentuser"));
            setup.UseShellExecute = machine;
            if (machine) setup.Verb = "runas";
            Run(setup, 0);
        }
        else
        {
            if (machine) throw new IOException("A instalação para todos os usuários exige o instalador.");
            string extracted = Path.Combine(Path.GetDirectoryName(package), "extracted");
            ZipFile.ExtractToDirectory(package, extracted);
            CheckVersion(Path.Combine(extracted, "ReactBot.exe"), expected);
            var copy = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "robocopy.exe"),
                Quote(extracted) + " " + Quote(Path.GetDirectoryName(exe)) + " /E /R:2 /W:1 /NFL /NDL /NJH /NJS /NC /NS");
            copy.CreateNoWindow = true;
            copy.UseShellExecute = false;
            Run(copy, 7);
            Directory.Delete(extracted, true);
        }
        CheckVersion(exe, expected);
    }

    static int Main(string[] args)
    {
        if (args.Length != 7) return 2;
        string root = Path.GetDirectoryName(Path.GetDirectoryName(args[3]));
        string log = Path.Combine(root, "last-update.log");
        string failure = Path.Combine(root, "install-error.txt");
        bool restart = false;
        try
        {
            if (args[0] == "--launch") return Launch(args);
            if (args[0] != "--apply") return 2;
            int pid = int.Parse(args[1]);
            Process parent = null;
            try { parent = Process.GetProcessById(pid); }
            catch (ArgumentException) { /* Already closed. */ }
            using (parent)
                if (parent != null && !parent.WaitForExit(60000))
                    throw new TimeoutException("O ReactBot ainda está aberto.");
            restart = args[6] == "restart";
            Thread.Sleep(600);
            Apply(args[2], args[3], new Version(args[4]), args[5] == "machine");
            File.Delete(failure);
            File.WriteAllText(log, "ReactBot " + args[4] + " instalado.");
            try { File.Delete(args[3]); } catch (IOException) { }
            return 0;
        }
        catch (Exception error)
        {
            try
            {
                File.WriteAllText(failure, "Falha ao instalar o ReactBot " + args[4] + ". " + error.Message);
                File.WriteAllText(log, error.ToString());
            }
            catch (Exception) { }
            return 1;
        }
        finally
        {
            if (restart && File.Exists(args[2]))
            {
                try { Process.Start(args[2]); }
                catch (Exception) { /* The user can still reopen ReactBot manually. */ }
            }
        }
    }
}
