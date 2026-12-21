using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.IO.Compression;
using System.Management;
using System.Threading;
using System.Windows.Forms;

internal static class TunaBotUpdate
{
    static string Quote(string value)
    {
        if (value.Contains("\"")) throw new ArgumentException("Argumento inválido.");
        return "\"" + value + "\"";
    }

    static int Launch(string[] args)
    {
        args[0] = "--apply";
        string command = Quote(typeof(TunaBotUpdate).Assembly.Location) + " " +
            string.Join(" ", Array.ConvertAll(args, Quote));
        using (var startupClass = new ManagementClass("Win32_ProcessStartup"))
        using (var startup = startupClass.CreateInstance())
        using (var process = new ManagementClass("Win32_Process"))
        using (var input = process.GetMethodParameters("Create"))
        {
            startup["ShowWindow"] = (ushort)1;
            input["CommandLine"] = command;
            input["CurrentDirectory"] = AppDomain.CurrentDomain.BaseDirectory;
            input["ProcessStartupInformation"] = startup;
            using (var result = process.InvokeMethod("Create", input, null))
                return Convert.ToInt32(result["ReturnValue"]);
        }
    }

    static string AppExe(string directory)
    {
        string current = Path.Combine(directory, "TunaBot.exe");
        return File.Exists(current) ? current : Path.Combine(directory, "ReactBot.exe");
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
            if (process == null)
                throw new IOException("Não foi possível iniciar " + Path.GetFileName(start.FileName) + ".");
            process.WaitForExit();
            if (process.ExitCode < 0 || process.ExitCode > maxCode)
                throw new IOException(Path.GetFileName(start.FileName) + " retornou código " + process.ExitCode + ".");
        }
    }

    static bool IsExeRunning(string exe)
    {
        string target;
        try { target = Path.GetFullPath(exe); }
        catch (Exception) { return false; }
        string name = Path.GetFileNameWithoutExtension(target);
        foreach (var proc in Process.GetProcessesByName(name))
        {
            using (proc)
            {
                try
                {
                    if (proc.MainModule != null &&
                        string.Equals(Path.GetFullPath(proc.MainModule.FileName), target, StringComparison.OrdinalIgnoreCase))
                    {
                        return true;
                    }
                }
                catch (Exception) { }
            }
        }
        return false;
    }

    static void AppendLog(string log, string line)
    {
        try { File.AppendAllText(log, Environment.NewLine + DateTime.Now.ToString("HH:mm:ss") + " " + line); }
        catch (Exception) { }
    }

    static void Apply(string exe, string package, Version expected, bool machine, bool restart)
    {
        if (package.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
        {
            string flags = "/S --updated " + (restart ? "--force-run " : "") + (machine ? "/allusers" : "/currentuser");
            var setup = new ProcessStartInfo(package, flags);
            setup.UseShellExecute = machine;
            if (machine) setup.Verb = "runas";
            Run(setup, 0);
        }
        else
        {
            if (machine) throw new IOException("A instalação para todos os usuários exige o instalador.");
            string extracted = Path.Combine(Path.GetDirectoryName(package), "extracted");
            if (Directory.Exists(extracted)) Directory.Delete(extracted, true);
            ZipFile.ExtractToDirectory(package, extracted);
            CheckVersion(AppExe(extracted), expected);
            var copy = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "robocopy.exe"),
                Quote(extracted) + " " + Quote(Path.GetDirectoryName(exe)) + " /E /R:4 /W:1 /NFL /NDL /NJH /NJS /NC /NS");
            copy.CreateNoWindow = true;
            copy.UseShellExecute = false;
            Run(copy, 7);
            try { Directory.Delete(extracted, true); } catch (IOException) { }
        }
        CheckVersion(AppExe(Path.GetDirectoryName(exe)), expected);
    }

    sealed class TunaSwim : Control
    {
        const double Lap = 3.2;
        const double Fade = 0.45;
        readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 33 };
        readonly Stopwatch clock = Stopwatch.StartNew();

        public TunaSwim()
        {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer |
                ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
            timer.Tick += (s, e) => Invalidate();
            timer.Start();
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) timer.Dispose();
            base.Dispose(disposing);
        }

        static double Ease(double t) { return t * t * (3 - 2 * t); }

        static GraphicsPath Rounded(RectangleF r, float radius)
        {
            var path = new GraphicsPath();
            float d = radius * 2;
            path.AddArc(r.X, r.Y, d, d, 180, 90);
            path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.Clear(BackColor);
            double t = clock.Elapsed.TotalSeconds;
            const float length = 64f, height = 30f;
            double c = t % (Lap + Fade);
            double travel = Math.Min(c / Lap, 1);
            float x = (float)(-length * 0.6 + travel * (Width + length * 1.2));
            double fill = Math.Max(0, Math.Min(1, x / Width));
            double strength = c < Lap ? 1 : 1 - (c - Lap) / Fade;
            var track = new RectangleF(0, 9, Width - 1, Height - 18);
            float y = track.Y + track.Height / 2 + (float)Math.Sin(t * 3.1) * 1.4f;
            using (var trackPath = Rounded(track, track.Height / 2))
            {
                using (var water = new SolidBrush(Color.FromArgb(28, 36, 52))) g.FillPath(water, trackPath);
                g.SetClip(trackPath);
                float filled = (float)(fill * track.Width);
                int alpha = (int)(255 * strength);
                if (filled > 1 && alpha > 0)
                {
                    var area = new RectangleF(track.X, track.Y, filled, track.Height);
                    using (var brush = new LinearGradientBrush(new RectangleF(track.X, track.Y, track.Width + 1, track.Height),
                        Color.FromArgb(alpha, 8, 120, 160), Color.FromArgb(alpha, 56, 189, 248), 0f))
                        g.FillRectangle(brush, area);
                    using (var shine = new SolidBrush(Color.FromArgb(alpha / 4, 255, 255, 255)))
                        g.FillRectangle(shine, track.X, track.Y + 2, filled, 2);
                }
                const float dir = 1;
                float tail = x - dir * length / 2;
                for (int i = 0; i < 5; i++)
                {
                    double age = (t * 1.5 + i * 0.21) % 1;
                    float bx = tail - dir * (float)(age * 22) + (float)Math.Sin(t * 5 + i) * 1.5f;
                    float by = y + 3 - (float)(age * 11);
                    float r = 1.2f + (float)age * 1.6f;
                    using (var pen = new Pen(Color.FromArgb((int)(190 * (1 - age)), 224, 242, 254), 1f))
                        g.DrawEllipse(pen, bx - r, by - r, r * 2, r * 2);
                }
                g.ResetClip();
            }

            var state = g.Save();
            g.TranslateTransform(x, y);
            g.RotateTransform((float)Math.Sin(t * 7) * 2f);
            DrawTuna(g, length, height, t);
            g.Restore(state);
        }

        static readonly Bitmap Tuna = LoadTuna();
        const float TailSplit = 168f;
        const float PivotY = 186f;

        static Bitmap LoadTuna()
        {
            using (var stream = typeof(TunaSwim).Assembly.GetManifestResourceStream("tunabot-tuna.png"))
                return stream == null ? null : new Bitmap(stream);
        }

        static void DrawTuna(Graphics g, float l, float h, double t)
        {
            if (Tuna == null) return;
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            float scale = l / Tuna.Width;
            float left = -l / 2, top = -Tuna.Height * scale / 2;
            float pivotX = left + TailSplit * scale, pivotY = top + PivotY * scale;
            var state = g.Save();
            g.TranslateTransform(pivotX, pivotY);
            g.RotateTransform((float)Math.Sin(t * 11) * 12f);
            g.TranslateTransform(-pivotX, -pivotY);
            g.DrawImage(Tuna, new RectangleF(left, top, (TailSplit + 6) * scale, Tuna.Height * scale),
                new RectangleF(0, 0, TailSplit + 6, Tuna.Height), GraphicsUnit.Pixel);
            g.Restore(state);
            g.DrawImage(Tuna, new RectangleF(pivotX, top, (Tuna.Width - TailSplit) * scale, Tuna.Height * scale),
                new RectangleF(TailSplit, 0, Tuna.Width - TailSplit, Tuna.Height), GraphicsUnit.Pixel);
        }
    }

    sealed class StatusWindow : IDisposable
    {
        readonly Thread thread;
        readonly ManualResetEventSlim ready = new ManualResetEventSlim(false);
        Form form;
        Label statusLabel;

        public StatusWindow(string version)
        {
            thread = new Thread(() =>
            {
                try
                {
                    Application.EnableVisualStyles();
                    Application.SetCompatibleTextRenderingDefault(false);
                    form = new Form
                    {
                        Text = "Atualizando o TunaBot",
                        FormBorderStyle = FormBorderStyle.FixedDialog,
                        StartPosition = FormStartPosition.CenterScreen,
                        MaximizeBox = false,
                        MinimizeBox = false,
                        ControlBox = false,
                        ShowInTaskbar = true,
                        TopMost = true,
                        ClientSize = new Size(380, 122),
                        BackColor = Color.FromArgb(20, 21, 25),
                        ForeColor = Color.FromArgb(244, 244, 245),
                    };
                    var title = new Label
                    {
                        Text = "Atualizando o TunaBot para v" + version,
                        Font = new Font("Segoe UI", 10.5f, FontStyle.Bold),
                        AutoSize = false,
                        Bounds = new Rectangle(20, 18, 340, 24),
                        ForeColor = Color.FromArgb(244, 244, 245),
                    };
                    statusLabel = new Label
                    {
                        Text = "Aguarde — o aplicativo será reaberto automaticamente.",
                        Font = new Font("Segoe UI", 8.75f, FontStyle.Regular),
                        AutoSize = false,
                        Bounds = new Rectangle(20, 44, 340, 20),
                        ForeColor = Color.FromArgb(161, 161, 170),
                    };
                    var bar = new TunaSwim
                    {
                        Bounds = new Rectangle(20, 66, 340, 40),
                        BackColor = form.BackColor,
                    };
                    form.Controls.Add(title);
                    form.Controls.Add(statusLabel);
                    form.Controls.Add(bar);
                    form.Shown += (s, e) => ready.Set();
                    Application.Run(form);
                }
                catch (Exception)
                {
                    ready.Set();
                }
            });
            thread.IsBackground = true;
            thread.SetApartmentState(ApartmentState.STA);
            thread.Start();
            ready.Wait(2000);
        }

        public void UpdateText(string text)
        {
            var current = form;
            var label = statusLabel;
            if (current == null || label == null || current.IsDisposed) return;
            try { current.BeginInvoke((Action)(() => { if (!label.IsDisposed) label.Text = text; })); }
            catch (Exception) { }
        }

        public void Dispose()
        {
            var current = form;
            if (current != null && !current.IsDisposed)
            {
                try { current.BeginInvoke((Action)(() => current.Close())); }
                catch (Exception) { }
            }
            if (thread.IsAlive) thread.Join(1500);
            ready.Dispose();
        }
    }

    static void RelaunchIfNeeded(string exe, string log, bool waitedForInstaller)
    {
        if (!File.Exists(exe)) return;
        int checks = waitedForInstaller ? 10 : 2;
        for (int i = 0; i < checks; i++)
        {
            if (IsExeRunning(exe))
            {
                AppendLog(log, "TunaBot já está em execução após a atualização.");
                return;
            }
            Thread.Sleep(300);
        }
        try
        {
            var start = new ProcessStartInfo(exe)
            {
                UseShellExecute = true,
                WorkingDirectory = Path.GetDirectoryName(exe),
                WindowStyle = ProcessWindowStyle.Normal,
            };
            Process.Start(start);
            AppendLog(log, "TunaBot relançado via TunaBotUpdate.");
        }
        catch (Exception error)
        {
            AppendLog(log, "Falha ao relançar o TunaBot: " + error.Message);
        }
    }

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length != 7) return 2;
        string root = Path.GetDirectoryName(Path.GetDirectoryName(args[3]));
        string log = Path.Combine(root, "last-update.log");
        string failure = Path.Combine(root, "install-error.txt");
        bool restart = false;
        bool isInstaller = args[3].EndsWith(".exe", StringComparison.OrdinalIgnoreCase);
        bool succeeded = false;
        StatusWindow window = null;
        try
        {
            if (args[0] == "--launch") return Launch(args);
            if (args[0] != "--apply") return 2;
            restart = args[6] == "restart";
            if (restart) window = new StatusWindow(args[4]);
            int pid = int.Parse(args[1]);
            Process parent = null;
            try { parent = Process.GetProcessById(pid); }
            catch (ArgumentException) { }
            using (parent)
                if (parent != null && !parent.WaitForExit(60000))
                    throw new TimeoutException("O TunaBot ainda está aberto.");
            Thread.Sleep(600);
            if (window != null) window.UpdateText("Instalando a versão v" + args[4] + "…");
            Apply(args[2], args[3], new Version(args[4]), args[5] == "machine", restart);
            succeeded = true;
            try { File.Delete(failure); } catch (IOException) { }
            File.WriteAllText(log, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " TunaBot " + args[4] + " instalado.");
            try { File.Delete(args[3]); } catch (IOException) { }
            return 0;
        }
        catch (Exception error)
        {
            try
            {
                File.WriteAllText(failure, "Falha ao instalar o TunaBot " + args[4] + ". " + error.Message);
                File.WriteAllText(log, error.ToString());
            }
            catch (Exception) { }
            return 1;
        }
        finally
        {
            if (restart)
            {
                if (window != null) window.UpdateText("Reabrindo o TunaBot…");
                RelaunchIfNeeded(AppExe(Path.GetDirectoryName(args[2])), log, isInstaller && succeeded);
            }
            if (window != null) window.Dispose();
        }
    }
}
