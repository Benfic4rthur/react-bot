using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace TunaBot
{
    internal static class Native
    {
        public delegate bool WindowVisitor(IntPtr window, IntPtr state);

        [StructLayout(LayoutKind.Sequential)]
        public struct Rect { public int Left; public int Top; public int Right; public int Bottom; }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        public struct ProcessEntry
        {
            public uint Size; public uint Usage; public uint Id; public IntPtr Heap; public uint Module;
            public uint Threads; public uint Parent; public int Priority; public uint Flags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Name;
        }

        [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
        [DllImport("user32.dll")] public static extern bool EnumWindows(WindowVisitor visitor, IntPtr state);
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
        [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
        [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
        [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rect);
        [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr window, uint flags);
        [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr window, StringBuilder text, int length);
        [DllImport("kernel32.dll", SetLastError = true)] public static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint process);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern bool Process32FirstW(IntPtr snapshot, ref ProcessEntry entry);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern bool Process32NextW(IntPtr snapshot, ref ProcessEntry entry);
        [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint access, bool inherit, uint process);
        [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr handle);
        [DllImport("kernel32.dll")] public static extern bool GetProcessTimes(IntPtr process, out long created, out long exited, out long kernel, out long user);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern bool QueryFullProcessImageNameW(IntPtr process, uint flags, StringBuilder name, ref int length);
        [DllImport("advapi32.dll")] public static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
        [DllImport("advapi32.dll")] public static extern bool GetTokenInformation(IntPtr token, int kind, out int value, int length, out int needed);
    }

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    internal class DeviceEnumerator { }

    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IDeviceEnumerator { int Skip1(); [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IDevice device); }

    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IDevice { [PreserveSig] int Activate(ref Guid id, int context, IntPtr options, [MarshalAs(UnmanagedType.IUnknown)] out object result); }

    [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface ISessionManager { int Skip1(); int Skip2(); [PreserveSig] int GetSessionEnumerator(out ISessionList list); }

    [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface ISessionList { [PreserveSig] int GetCount(out int count); [PreserveSig] int GetSession(int index, out ISession session); }

    [Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface ISession
    {
        int Skip1(); int Skip2(); int Skip3(); int Skip4(); int Skip5(); int Skip6(); int Skip7(); int Skip8(); int Skip9(); int Skip10(); int Skip11();
        [PreserveSig] int GetProcessId(out uint process);
    }

    [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IVolume
    {
        int Skip1(); int Skip2();
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }

    internal static class Program
    {
        private static readonly object Gate = new object();
        private static readonly Dictionary<uint, List<IVolume>> Silenced = new Dictionary<uint, List<IVolume>>();
        private static readonly Dictionary<IntPtr, Native.Rect> Moved = new Dictionary<IntPtr, Native.Rect>();
        private static readonly Dictionary<string, bool> Isolated = new Dictionary<string, bool>();
        private static uint root;
        private static string ownImage;
        private static bool shown;
        private static bool? sound;
        private static string last = "";
        private static volatile bool closing;

        private static string Image(IntPtr process)
        {
            StringBuilder name = new StringBuilder(1024);
            int length = name.Capacity;
            return Native.QueryFullProcessImageNameW(process, 0, name, ref length) ? name.ToString() : "";
        }

        private static bool RunsIsolated(uint id)
        {
            IntPtr process = Native.OpenProcess(0x1000, false, id);
            if (process == IntPtr.Zero) return false;
            try
            {
                long created, unused;
                Native.GetProcessTimes(process, out created, out unused, out unused, out unused);
                string key = id + ":" + created;
                bool known;
                if (Isolated.TryGetValue(key, out known)) return known;
                string image = Image(process);
                bool system = image.IndexOf("\\WindowsApps\\", StringComparison.OrdinalIgnoreCase) >= 0
                    || image.StartsWith(Environment.GetFolderPath(Environment.SpecialFolder.Windows), StringComparison.OrdinalIgnoreCase);
                bool result = false;
                IntPtr token;
                if (!system && Native.OpenProcessToken(process, 8, out token))
                {
                    int value, needed;
                    result = Native.GetTokenInformation(token, 29, out value, 4, out needed) && value != 0;
                    Native.CloseHandle(token);
                }
                if (Isolated.Count > 4000) Isolated.Clear();
                Isolated[key] = result;
                return result;
            }
            finally { Native.CloseHandle(process); }
        }

        private static HashSet<uint> AgentPrograms()
        {
            Dictionary<uint, uint> parents = new Dictionary<uint, uint>();
            Dictionary<uint, string> names = new Dictionary<uint, string>();
            IntPtr snapshot = Native.CreateToolhelp32Snapshot(2, 0);
            Native.ProcessEntry entry = new Native.ProcessEntry();
            entry.Size = (uint)Marshal.SizeOf(typeof(Native.ProcessEntry));
            for (bool more = Native.Process32FirstW(snapshot, ref entry); more; more = Native.Process32NextW(snapshot, ref entry))
            {
                parents[entry.Id] = entry.Parent;
                names[entry.Id] = entry.Name;
            }
            Native.CloseHandle(snapshot);
            if (!parents.ContainsKey(root)) closing = true;
            HashSet<uint> found = new HashSet<uint>();
            foreach (uint id in parents.Keys)
            {
                if (id == root) continue;
                uint current = id;
                bool inside = false;
                bool direct = true;
                for (int depth = 0; depth < 40 && parents.ContainsKey(current); depth++)
                {
                    uint parent = parents[current];
                    if (parent == root) { inside = true; break; }
                    if (parent == current) break;
                    direct = false;
                    current = parent;
                }
                if (inside && direct && string.Equals(names[id], ownImage, StringComparison.OrdinalIgnoreCase)) continue;
                if (inside || RunsIsolated(id)) found.Add(id);
            }
            return found;
        }

        private static List<IntPtr> Windows(HashSet<uint> programs)
        {
            List<IntPtr> found = new List<IntPtr>();
            Native.EnumWindows(delegate(IntPtr window, IntPtr state)
            {
                uint process;
                Native.GetWindowThreadProcessId(window, out process);
                Native.Rect rect;
                if (programs.Contains(process) && Native.IsWindowVisible(window) && !Native.IsIconic(window)
                    && Native.GetWindowRect(window, out rect) && rect.Right - rect.Left >= 200 && rect.Bottom - rect.Top >= 120)
                    found.Add(window);
                return true;
            }, IntPtr.Zero);
            return found;
        }

        private static bool OffScreen(IntPtr window) { return Native.MonitorFromWindow(window, 0) == IntPtr.Zero; }

        private static void Front(IntPtr window)
        {
            Native.SetWindowPos(window, new IntPtr(-1), 0, 0, 0, 0, 0x0013);
            Native.SetWindowPos(window, new IntPtr(-2), 0, 0, 0, 0, 0x0013);
        }

        private static void Bring(IntPtr window)
        {
            Native.Rect rect;
            if (!OffScreen(window) || !Native.GetWindowRect(window, out rect)) return;
            Moved[window] = rect;
            Native.SetWindowPos(window, IntPtr.Zero, 40, 40, 0, 0, 0x0015);
            Front(window);
        }

        private static void Hide(IntPtr window)
        {
            Native.Rect rect;
            int left = -10000, top = -10000;
            if (Moved.TryGetValue(window, out rect)) { left = rect.Left; top = rect.Top; }
            Native.SetWindowPos(window, IntPtr.Zero, left, top, 0, 0, 0x0015);
            Moved.Remove(window);
        }

        private static void Release(uint id)
        {
            Guid none = Guid.Empty;
            foreach (IVolume volume in Silenced[id]) volume.SetMute(false, ref none);
            Silenced.Remove(id);
        }

        private static bool ApplySound(HashSet<uint> programs, bool mute)
        {
            foreach (uint id in new List<uint>(Silenced.Keys)) if (!mute || !programs.Contains(id)) Release(id);
            IDevice device;
            if (((IDeviceEnumerator)new DeviceEnumerator()).GetDefaultAudioEndpoint(0, 1, out device) != 0) return false;
            Guid kind = typeof(ISessionManager).GUID;
            object manager;
            ISessionList list;
            int count;
            if (device.Activate(ref kind, 23, IntPtr.Zero, out manager) != 0) return false;
            if (((ISessionManager)manager).GetSessionEnumerator(out list) != 0 || list.GetCount(out count) != 0) return false;
            bool any = false;
            for (int index = 0; index < count; index++)
            {
                ISession session;
                uint id;
                if (list.GetSession(index, out session) != 0 || session.GetProcessId(out id) != 0 || !programs.Contains(id)) continue;
                any = true;
                if (!mute) continue;
                IVolume volume = (IVolume)session;
                bool already;
                if (volume.GetMute(out already) != 0 || already) continue;
                Guid none = Guid.Empty;
                if (volume.SetMute(true, ref none) != 0) continue;
                if (!Silenced.ContainsKey(id)) Silenced[id] = new List<IVolume>();
                Silenced[id].Add(volume);
            }
            return any;
        }

        private static string Quote(string text)
        {
            StringBuilder result = new StringBuilder("\"");
            foreach (char letter in text)
            {
                if (letter == '"' || letter == '\\') result.Append('\\').Append(letter);
                else if (letter < 32 || letter > 126) result.Append("\\u").Append(((int)letter).ToString("x4"));
                else result.Append(letter);
            }
            return result.Append('"').ToString();
        }

        private static void Tick()
        {
            HashSet<uint> programs = AgentPrograms();
            List<IntPtr> windows = Windows(programs);
            if (shown) foreach (IntPtr window in windows) Bring(window);
            foreach (IntPtr window in new List<IntPtr>(Moved.Keys)) if (!windows.Contains(window)) Moved.Remove(window);
            bool visible = windows.Exists(delegate(IntPtr window) { return !OffScreen(window); });
            bool mute = sound.HasValue ? !sound.Value : windows.Count > 0 && !visible;
            bool audio = false;
            try { audio = ApplySound(programs, mute); }
            catch (COMException) { }
            catch (InvalidCastException) { }
            StringBuilder title = new StringBuilder(200);
            if (windows.Count > 0) Native.GetWindowTextW(windows[0], title, title.Capacity);
            string state = "{\"windows\":" + windows.Count + ",\"title\":" + Quote(title.ToString()) + ",\"visible\":" + (visible ? "true" : "false")
                + ",\"audio\":" + (audio ? "true" : "false") + ",\"muted\":" + (mute ? "true" : "false") + "}";
            if (state == last) return;
            last = state;
            Console.Out.WriteLine(state);
            Console.Out.Flush();
        }

        private static void Obey(string command)
        {
            if (command == "show" || command == "hide")
            {
                shown = command == "show";
                if (!shown && sound == true) sound = null;
                foreach (IntPtr window in Windows(AgentPrograms()))
                {
                    if (!shown) Hide(window);
                    else if (OffScreen(window)) Bring(window);
                    else Front(window);
                }
            }
            else if (command == "mute") sound = false;
            else if (command == "sound") sound = true;
            else return;
            Tick();
        }

        private static void Listen()
        {
            string line;
            while ((line = Console.In.ReadLine()) != null) lock (Gate) Obey(line.Trim());
            closing = true;
        }

        [MTAThread]
        public static int Main(string[] args)
        {
            if (args.Length != 1 || !uint.TryParse(args[0], out root)) return 2;
            Native.SetProcessDPIAware();
            IntPtr owner = Native.OpenProcess(0x1000, false, root);
            if (owner == IntPtr.Zero) return 3;
            ownImage = Path.GetFileName(Image(owner));
            Native.CloseHandle(owner);
            Thread listener = new Thread(Listen);
            listener.IsBackground = true;
            listener.Start();
            while (!closing)
            {
                lock (Gate) Tick();
                Thread.Sleep(700);
            }
            lock (Gate) foreach (uint id in new List<uint>(Silenced.Keys)) Release(id);
            return 0;
        }
    }
}
