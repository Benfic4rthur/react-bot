using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;

namespace TunaBotConfine
{
    public class ConfineConfig
    {
        public string command { get; set; }
        public List<string> args { get; set; }
        public string cwd { get; set; }
        public List<string> writableRoots { get; set; }
        public List<string> readOnlyRoots { get; set; }
        public List<string> protectedPaths { get; set; }
        public List<string> denyAllPaths { get; set; }
        public List<string> vaults { get; set; }
        public List<string> privateRoots { get; set; }
        public List<string> lowContainers { get; set; }
        public Dictionary<string, string> environment { get; set; }
        public string secretNames { get; set; }
        public string gitRoot { get; set; }
        public string gitCopy { get; set; }
        public bool closeDriveFolders { get; set; }
        public bool verbatimArguments { get; set; }
        public bool deleteConfigAfterRead { get; set; }
    }

    public class SessionRecord
    {
        public int pid { get; set; }
        public long started { get; set; }
        public List<string> open { get; set; }
        public List<string> privateRoots { get; set; }
        public List<string> chain { get; set; }
        public List<string> lowRoots { get; set; }
        public List<string> shields { get; set; }
        public List<string> closed { get; set; }
        public List<string> vaults { get; set; }
        public List<string> guards { get; set; }
    }

    internal static class Native
    {
        public const uint DACL_SECURITY_INFORMATION = 0x4;
        public const uint LABEL_SECURITY_INFORMATION = 0x10;
        public const int ERROR_ACCESS_DENIED = 5;

        [StructLayout(LayoutKind.Sequential)]
        public struct SID_AND_ATTRIBUTES
        {
            public IntPtr Sid;
            public uint Attributes;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        public struct STARTUPINFO
        {
            public int cb;
            public string lpReserved;
            public string lpDesktop;
            public string lpTitle;
            public int dwX;
            public int dwY;
            public int dwXSize;
            public int dwYSize;
            public int dwXCountChars;
            public int dwYCountChars;
            public int dwFillAttribute;
            public uint dwFlags;
            public short wShowWindow;
            public short cbReserved2;
            public IntPtr lpReserved2;
            public IntPtr hStdInput;
            public IntPtr hStdOutput;
            public IntPtr hStdError;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct PROCESS_INFORMATION
        {
            public IntPtr hProcess;
            public IntPtr hThread;
            public int dwProcessId;
            public int dwThreadId;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct JOBOBJECT_BASIC_LIMIT_INFORMATION
        {
            public long PerProcessUserTimeLimit;
            public long PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize;
            public UIntPtr MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass;
            public uint SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct IO_COUNTERS
        {
            public ulong ReadOperationCount;
            public ulong WriteOperationCount;
            public ulong OtherOperationCount;
            public ulong ReadTransferCount;
            public ulong WriteTransferCount;
            public ulong OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
            public IO_COUNTERS IoInfo;
            public UIntPtr ProcessMemoryLimit;
            public UIntPtr JobMemoryLimit;
            public UIntPtr PeakProcessMemoryUsed;
            public UIntPtr PeakJobMemoryUsed;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        public struct WIN32_FIND_DATA
        {
            public uint dwFileAttributes;
            public System.Runtime.InteropServices.ComTypes.FILETIME ftCreationTime;
            public System.Runtime.InteropServices.ComTypes.FILETIME ftLastAccessTime;
            public System.Runtime.InteropServices.ComTypes.FILETIME ftLastWriteTime;
            public uint nFileSizeHigh;
            public uint nFileSizeLow;
            public uint dwReserved0;
            public uint dwReserved1;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
            public string cFileName;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 14)]
            public string cAlternateFileName;
        }

        [DllImport("advapi32.dll", SetLastError = true)]
        public static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);

        [DllImport("advapi32.dll", SetLastError = true)]
        public static extern bool SetTokenInformation(IntPtr token, int kind, ref SID_AND_ATTRIBUTES value, uint length);

        [DllImport("advapi32.dll", SetLastError = true)]
        public static extern bool CreateRestrictedToken(
            IntPtr token, uint flags, uint disableCount, IntPtr disable, uint privilegeCount, IntPtr privileges,
            uint restrictCount, IntPtr restrict, out IntPtr created);

        [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern bool CreateProcessAsUserW(
            IntPtr token, string application, StringBuilder commandLine, IntPtr processAttributes,
            IntPtr threadAttributes, bool inheritHandles, uint flags, IntPtr environment, string directory,
            ref STARTUPINFO startup, out PROCESS_INFORMATION created);

        [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern bool GetFileSecurityW(string path, uint kind, byte[] descriptor, uint length, out uint needed);

        [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern bool SetFileSecurityW(string path, uint kind, byte[] descriptor);

        [DllImport("advapi32.dll")]
        public static extern IntPtr FreeSid(IntPtr sid);

        [DllImport("kernel32.dll")]
        public static extern IntPtr GetCurrentProcess();

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern bool SetEnvironmentVariableW(string name, string value);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool CloseHandle(IntPtr handle);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern IntPtr GetStdHandle(int which);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern IntPtr CreateJobObjectW(IntPtr attributes, string name);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool SetInformationJobObject(IntPtr job, int kind, IntPtr info, uint length);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern uint ResumeThread(IntPtr thread);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool TerminateProcess(IntPtr process, uint code);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool GetExitCodeProcess(IntPtr process, out uint code);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern IntPtr FindFirstFileExW(
            string path, int infoLevel, out WIN32_FIND_DATA data, int searchOp, IntPtr filter, uint flags);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern bool FindNextFileW(IntPtr handle, out WIN32_FIND_DATA data);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool FindClose(IntPtr handle);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern uint GetFileAttributesW(string path);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern SafeFileHandle CreateFileW(
            string path, uint access, uint share, IntPtr security, uint how, uint flags, IntPtr template);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool DeviceIoControl(
            SafeFileHandle device, uint code, byte[] input, int inputLength, IntPtr output, int outputLength,
            out int returned, IntPtr overlapped);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern bool GetVolumeInformationW(
            string root, StringBuilder name, uint nameLength, out uint serial, out uint component, out uint flags,
            StringBuilder system, uint systemLength);

        public delegate bool ConsoleCtrlDelegate(uint kind);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool SetConsoleCtrlHandler(ConsoleCtrlDelegate handler, bool add);

        [DllImport("userenv.dll", CharSet = CharSet.Unicode)]
        public static extern int DeleteAppContainerProfile(string name);

        [DllImport("userenv.dll", CharSet = CharSet.Unicode)]
        public static extern int DeriveAppContainerSidFromAppContainerName(string name, out IntPtr sid);
    }

    internal static class Paths
    {
        public static readonly List<string> Nothing = new List<string>();

        public static string Normalize(string path)
        {
            if (string.IsNullOrWhiteSpace(path)) return "";
            string text = path.Trim().Replace('/', '\\');
            if (text.StartsWith(@"\\?\", StringComparison.Ordinal)) text = text.Substring(4);
            if (text.Length <= 3) return text;
            return text.TrimEnd('\\');
        }

        public static string Extended(string path)
        {
            return path.StartsWith(@"\\", StringComparison.Ordinal) ? path : @"\\?\" + path;
        }

        public static bool InsideOrEqual(string root, string candidate)
        {
            if (root.Length == 0 || candidate.Length == 0) return false;
            if (string.Equals(root, candidate, StringComparison.OrdinalIgnoreCase)) return true;
            string prefix = root.EndsWith("\\", StringComparison.Ordinal) ? root : root + "\\";
            return candidate.StartsWith(prefix, StringComparison.OrdinalIgnoreCase);
        }

        public static string Join(string dir, string name)
        {
            return dir.EndsWith("\\", StringComparison.Ordinal) ? dir + name : dir + "\\" + name;
        }

        public static string Parent(string path)
        {
            int cut = path.LastIndexOf('\\');
            if (cut < 0 || path.Length <= 3) return null;
            return cut <= 2 ? path.Substring(0, cut + 1) : path.Substring(0, cut);
        }

        public static bool Exists(string path)
        {
            return Native.GetFileAttributesW(Extended(path)) != 0xFFFFFFFF;
        }

        public static bool IsDirectory(string path)
        {
            uint attributes = Native.GetFileAttributesW(Extended(path));
            return attributes != 0xFFFFFFFF && (attributes & 0x10) != 0;
        }

        public static bool Contains(List<string> list, string path)
        {
            foreach (string item in list) if (string.Equals(item, path, StringComparison.OrdinalIgnoreCase)) return true;
            return false;
        }

        public static bool Covers(List<string> roots, string path)
        {
            foreach (string root in roots) if (InsideOrEqual(root, path)) return true;
            return false;
        }

        public static bool LeadsTo(List<string> targets, string dir)
        {
            foreach (string target in targets) if (InsideOrEqual(dir, target)) return true;
            return false;
        }

        public static void Add(List<string> target, string path)
        {
            if (!Contains(target, path)) target.Add(path);
        }

        public static void Union(List<string> target, List<string> added)
        {
            foreach (string path in added) Add(target, path);
        }

        public static List<string> Clean(List<string> paths)
        {
            var cleaned = new List<string>();
            if (paths == null) return cleaned;
            foreach (string path in paths)
            {
                string normal = Normalize(path);
                if (normal.Length > 0) Add(cleaned, normal);
            }
            return cleaned;
        }
    }

    internal static class Account
    {
        private const string Profiles = @"SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\";

        public static readonly string Home = Folder();
        public static readonly string LocalData = Home + @"\AppData\Local";

        private static string Folder()
        {
            using (RegistryKey machine = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64))
            using (RegistryKey profile = machine.OpenSubKey(Profiles + WindowsIdentity.GetCurrent().User.Value))
            {
                string path = profile == null ? null : profile.GetValue("ProfileImagePath") as string;
                if (string.IsNullOrEmpty(path)) throw new InvalidOperationException("The Windows user has no profile folder.");
                return Paths.Normalize(path);
            }
        }
    }

    internal struct Entry
    {
        public string Path;
        public bool Directory;
        public bool Link;
    }

    internal static class Tree
    {
        private const uint FILE_ATTRIBUTE_DIRECTORY = 0x10;
        private const uint FILE_ATTRIBUTE_REPARSE_POINT = 0x400;
        private const uint NAME_SURROGATE_TAG = 0x20000000;

        public static List<Entry> Children(string dir)
        {
            var found = new List<Entry>();
            Native.WIN32_FIND_DATA data;
            IntPtr handle = Native.FindFirstFileExW(Paths.Extended(Paths.Join(dir, "*")), 1, out data, 0, IntPtr.Zero, 2);
            if (handle == new IntPtr(-1)) return found;
            try
            {
                do
                {
                    if (data.cFileName == "." || data.cFileName == "..") continue;
                    bool reparse = (data.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0;
                    found.Add(new Entry
                    {
                        Path = Paths.Join(dir, data.cFileName),
                        Directory = (data.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0,
                        Link = reparse && (data.dwReserved0 & NAME_SURROGATE_TAG) != 0,
                    });
                } while (Native.FindNextFileW(handle, out data));
            }
            finally
            {
                Native.FindClose(handle);
            }
            return found;
        }

        public static void Walk(string root, Func<Entry, bool> enter)
        {
            var level = new List<string> { root };
            while (level.Count > 0)
            {
                var next = new ConcurrentBag<string>();
                Parallel.ForEach(level, delegate(string dir)
                {
                    foreach (Entry entry in Children(dir))
                        if (!entry.Link && enter(entry) && entry.Directory) next.Add(entry.Path);
                });
                level = new List<string>(next);
            }
        }
    }

    internal static class Descriptors
    {
        private static readonly SecurityIdentifier Me = WindowsIdentity.GetCurrent().User;
        private static readonly SecurityIdentifier Everyone = new SecurityIdentifier(WellKnownSidType.WorldSid, null);
        private const int WriteOwner = 0x80000;
        private const int Removal = 0x10040;

        private static RawSecurityDescriptor ReadAccess(string target)
        {
            uint needed;
            Native.GetFileSecurityW(target, Native.DACL_SECURITY_INFORMATION, null, 0, out needed);
            if (needed == 0) return null;
            var buffer = new byte[needed];
            if (!Native.GetFileSecurityW(target, Native.DACL_SECURITY_INFORMATION, buffer, needed, out needed)) return null;
            return new RawSecurityDescriptor(buffer, 0);
        }

        private static bool WriteAccess(string target, RawSecurityDescriptor descriptor)
        {
            if ((descriptor.ControlFlags & ControlFlags.DiscretionaryAclAutoInherited) != 0)
                descriptor.SetFlags(descriptor.ControlFlags | ControlFlags.DiscretionaryAclAutoInheritRequired);
            var buffer = new byte[descriptor.BinaryLength];
            descriptor.GetBinaryForm(buffer, 0);
            return Native.SetFileSecurityW(target, Native.DACL_SECURITY_INFORMATION, buffer);
        }

        public static bool WriteLabel(string path, byte[] label)
        {
            string target = Paths.Extended(path);
            if (Native.SetFileSecurityW(target, Native.LABEL_SECURITY_INFORMATION, label)) return true;
            if (Marshal.GetLastWin32Error() != Native.ERROR_ACCESS_DENIED) return false;
            RawSecurityDescriptor original = ReadAccess(target);
            RawSecurityDescriptor opened = ReadAccess(target);
            if (original == null || opened == null || opened.DiscretionaryAcl == null) return false;
            opened.DiscretionaryAcl.InsertAce(
                0, new CommonAce(AceFlags.None, AceQualifier.AccessAllowed, WriteOwner, Me, false, null));
            if (!WriteAccess(target, opened)) return false;
            try
            {
                return Native.SetFileSecurityW(target, Native.LABEL_SECURITY_INFORMATION, label);
            }
            finally
            {
                WriteAccess(target, original);
            }
        }

        private static int GuardIndex(RawAcl access)
        {
            for (int index = 0; index < access.Count; index++)
            {
                var ace = access[index] as CommonAce;
                if (ace != null && ace.AceQualifier == AceQualifier.AccessDenied && ace.AccessMask == Removal
                    && ace.AceFlags == AceFlags.None && ace.SecurityIdentifier == Everyone)
                    return index;
            }
            return -1;
        }

        public static void Guard(string dir, bool active)
        {
            string target = Paths.Extended(dir);
            RawSecurityDescriptor descriptor = ReadAccess(target);
            if (descriptor == null || descriptor.DiscretionaryAcl == null) return;
            int index = GuardIndex(descriptor.DiscretionaryAcl);
            if (active == index >= 0) return;
            if (active)
                descriptor.DiscretionaryAcl.InsertAce(
                    0, new CommonAce(AceFlags.None, AceQualifier.AccessDenied, Removal, Everyone, false, null));
            else descriptor.DiscretionaryAcl.RemoveAce(index);
            WriteAccess(target, descriptor);
        }

        public static void Forget(string path, HashSet<string> accounts)
        {
            string target = Paths.Extended(path);
            RawSecurityDescriptor descriptor = ReadAccess(target);
            if (descriptor == null || descriptor.DiscretionaryAcl == null) return;
            bool changed = false;
            for (int index = descriptor.DiscretionaryAcl.Count - 1; index >= 0; index--)
            {
                var ace = descriptor.DiscretionaryAcl[index] as KnownAce;
                if (ace == null || !accounts.Contains(ace.SecurityIdentifier.Value)) continue;
                descriptor.DiscretionaryAcl.RemoveAce(index);
                changed = true;
            }
            if (changed) WriteAccess(target, descriptor);
        }
    }

    internal struct Label
    {
        public bool Present;
        public byte Flags;
        public int Mask;
        public int Level;
    }

    internal static class Labels
    {
        private const int NoWriteUp = 1;
        private const int NoReadUp = 2;
        private const int NoExecuteUp = 4;
        private const int Low = 0x1000;
        private const int Medium = 0x2000;
        private const byte Inherit = 0x03;
        private const byte InheritOnly = 0x08;
        private const byte InheritToDirectChildren = 0x0F;
        private const byte Inherited = 0x10;
        private const int Closed = NoWriteUp | NoReadUp | NoExecuteUp;

        private static readonly byte[] ClosedItem = Build(0, Closed, Medium);
        private static readonly byte[] ClosedTree = Build(Inherit, Closed, Medium);
        private static readonly byte[] ClosedNewChildren = Build(InheritToDirectChildren, Closed, Medium);
        private static readonly byte[] LowContainer = Build(Inherit | InheritOnly, NoWriteUp, Low);
        private static readonly byte[] LowTree = Build(Inherit, NoWriteUp, Low);
        private static readonly byte[] LowFolder = Build(Inherit | Inherited, NoWriteUp, Low);
        private static readonly byte[] LowFile = Build(Inherited, NoWriteUp, Low);
        private static readonly byte[] ReadOnlyTree = Build(Inherit, NoWriteUp, Medium);
        private static readonly byte[] ReadOnlyFolder = Build(Inherit | Inherited, NoWriteUp, Medium);
        private static readonly byte[] ReadOnlyFile = Build(Inherited, NoWriteUp, Medium);
        private static readonly byte[] None = Header(8, 0);

        private static byte[] Header(int aclSize, short aceCount)
        {
            var bytes = new byte[20 + aclSize];
            bytes[0] = 1;
            bytes[2] = 0x10;
            bytes[3] = 0x80;
            BitConverter.GetBytes(20).CopyTo(bytes, 12);
            bytes[20] = 2;
            BitConverter.GetBytes((short)aclSize).CopyTo(bytes, 22);
            BitConverter.GetBytes(aceCount).CopyTo(bytes, 24);
            return bytes;
        }

        private static byte[] Build(int flags, int mask, int level)
        {
            byte[] bytes = Header(28, 1);
            bytes[28] = 0x11;
            bytes[29] = (byte)flags;
            BitConverter.GetBytes((short)20).CopyTo(bytes, 30);
            BitConverter.GetBytes(mask).CopyTo(bytes, 32);
            bytes[36] = 1;
            bytes[37] = 1;
            bytes[43] = 16;
            BitConverter.GetBytes(level).CopyTo(bytes, 44);
            return bytes;
        }

        private static Label Read(string path)
        {
            var label = new Label();
            uint needed;
            var buffer = new byte[256];
            if (!Native.GetFileSecurityW(Paths.Extended(path), Native.LABEL_SECURITY_INFORMATION, buffer, 256, out needed))
                return label;
            int acl = BitConverter.ToInt32(buffer, 12);
            if (acl <= 0 || BitConverter.ToInt16(buffer, acl + 4) < 1 || buffer[acl + 8] != 0x11) return label;
            label.Present = true;
            label.Flags = buffer[acl + 9];
            label.Mask = BitConverter.ToInt32(buffer, acl + 12);
            label.Level = BitConverter.ToInt32(buffer, acl + 24);
            return label;
        }

        private static bool AppliesToItself(Label label)
        {
            return label.Present && (label.Flags & InheritOnly) == 0;
        }

        private static bool ClosesReading(Label label)
        {
            return label.Present && label.Level == Medium && (label.Mask & NoExecuteUp) != 0;
        }

        public static bool IsClosed(string path)
        {
            return ClosesReading(Read(path));
        }

        public static bool ClosesWhatIsInside(string path)
        {
            Label label = Read(path);
            return ClosesReading(label) && (label.Flags & Inherit) != 0;
        }

        public static bool IsLow(string path)
        {
            Label label = Read(path);
            return AppliesToItself(label) && label.Level <= Low;
        }

        public static bool PassesLowToChildren(string path)
        {
            Label label = Read(path);
            return label.Present && label.Level <= Low && (label.Flags & Inherit) == Inherit;
        }

        public static bool Close(string path, bool directory, bool withNewChildren)
        {
            Label label = Read(path);
            if (AppliesToItself(label))
            {
                if (label.Level > Medium) return true;
                if (label.Level <= Low && (label.Flags & Inherited) == 0) return true;
                bool passes = (label.Flags & Inherit) == Inherit;
                if (ClosesReading(label) && (!directory || !withNewChildren || passes)) return true;
            }
            return Descriptors.WriteLabel(path, directory && withNewChildren ? ClosedTree : ClosedItem);
        }

        public static void Reopen(string path, bool directory)
        {
            if (!IsClosed(path)) return;
            string parent = Paths.Parent(path);
            bool low = parent != null && PassesLowToChildren(parent);
            Descriptors.WriteLabel(path, low ? (directory ? LowFolder : LowFile) : None);
        }

        public static void CloseNewChildren(string dir)
        {
            if (!Read(dir).Present) Descriptors.WriteLabel(dir, ClosedNewChildren);
        }

        public static void MakeLowContainer(string dir)
        {
            Label label = Read(dir);
            bool ready = label.Present && label.Level == Low && label.Flags == (Inherit | InheritOnly);
            if (!ready) Descriptors.WriteLabel(dir, LowContainer);
        }

        public static void MakeLow(string root, List<string> skipped)
        {
            if (!Descriptors.WriteLabel(root, LowTree)) return;
            Tree.Walk(root, delegate(Entry entry)
            {
                if (Paths.Contains(skipped, entry.Path)) return false;
                if (!IsLow(entry.Path)) Descriptors.WriteLabel(entry.Path, entry.Directory ? LowFolder : LowFile);
                return true;
            });
        }

        public static void ClearLow(string root)
        {
            Tree.Walk(root, delegate(Entry entry)
            {
                if (IsLow(entry.Path)) Descriptors.WriteLabel(entry.Path, None);
                return true;
            });
            if (IsLow(root)) Descriptors.WriteLabel(root, None);
        }

        public static void Shield(string path)
        {
            if (!Paths.IsDirectory(path))
            {
                Descriptors.WriteLabel(path, ReadOnlyFile);
                return;
            }
            Descriptors.WriteLabel(path, ReadOnlyTree);
            Tree.Walk(path, delegate(Entry entry)
            {
                if (IsLow(entry.Path)) Descriptors.WriteLabel(entry.Path, entry.Directory ? ReadOnlyFolder : ReadOnlyFile);
                return true;
            });
        }

        public static void ClearShield(string path)
        {
            if (!Paths.Exists(path)) return;
            string parent = Paths.Parent(path);
            bool low = parent != null && PassesLowToChildren(parent);
            byte[] folder = low ? LowFolder : None;
            byte[] file = low ? LowFile : None;
            bool directory = Paths.IsDirectory(path);
            if (directory)
                Tree.Walk(path, delegate(Entry entry)
                {
                    if (low || Read(entry.Path).Present)
                        Descriptors.WriteLabel(entry.Path, entry.Directory ? folder : file);
                    return true;
                });
            Descriptors.WriteLabel(path, directory ? folder : file);
        }
    }

    internal sealed class Sessions
    {
        private readonly string _dir = Account.LocalData + @"\TunaBot\isolador";
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer { MaxJsonLength = 64 * 1024 * 1024 };

        public Sessions()
        {
            Directory.CreateDirectory(_dir);
        }

        public static void Exclusive(Action work)
        {
            using (var mutex = new Mutex(false, "Local\\TunaBotConfineLabels"))
            {
                bool owned = false;
                try
                {
                    try
                    {
                        owned = mutex.WaitOne(60000);
                    }
                    catch (AbandonedMutexException)
                    {
                        owned = true;
                    }
                    if (!owned) throw new TimeoutException("Another isolated agent did not release the folder labels.");
                    work();
                }
                finally
                {
                    if (owned) mutex.ReleaseMutex();
                }
            }
        }

        public string Save(SessionRecord record)
        {
            string file = Path.Combine(_dir, "sessao-" + record.pid + "-" + record.started + ".json");
            string partial = file + ".tmp";
            File.WriteAllText(partial, _json.Serialize(record), Encoding.UTF8);
            if (File.Exists(file)) File.Delete(file);
            File.Move(partial, file);
            return file;
        }

        public void Remove(string file)
        {
            try
            {
                File.Delete(file);
            }
            catch (IOException)
            {
            }
            catch (UnauthorizedAccessException)
            {
            }
        }

        public Dictionary<string, SessionRecord> Load()
        {
            var found = new Dictionary<string, SessionRecord>();
            foreach (string file in Directory.GetFiles(_dir, "sessao-*.json"))
            {
                SessionRecord record = null;
                try
                {
                    record = _json.Deserialize<SessionRecord>(File.ReadAllText(file, Encoding.UTF8));
                }
                catch (ArgumentException)
                {
                }
                catch (InvalidOperationException)
                {
                }
                if (record == null) Remove(file);
                else found[file] = Complete(record);
            }
            return found;
        }

        public static SessionRecord Complete(SessionRecord record)
        {
            if (record.open == null) record.open = new List<string>();
            if (record.privateRoots == null) record.privateRoots = new List<string>();
            if (record.chain == null) record.chain = new List<string>();
            if (record.lowRoots == null) record.lowRoots = new List<string>();
            if (record.shields == null) record.shields = new List<string>();
            if (record.closed == null) record.closed = new List<string>();
            if (record.vaults == null) record.vaults = new List<string>();
            if (record.guards == null) record.guards = new List<string>();
            return record;
        }

        public static void Merge(SessionRecord target, SessionRecord record)
        {
            Paths.Union(target.open, record.open);
            Paths.Union(target.privateRoots, record.privateRoots);
            Paths.Union(target.chain, record.chain);
            Paths.Union(target.lowRoots, record.lowRoots);
            Paths.Union(target.shields, record.shields);
            Paths.Union(target.closed, record.closed);
            Paths.Union(target.vaults, record.vaults);
            Paths.Union(target.guards, record.guards);
        }

        public static bool Alive(SessionRecord record)
        {
            try
            {
                using (Process process = Process.GetProcessById(record.pid))
                    return !process.HasExited && process.StartTime.ToUniversalTime().Ticks == record.started;
            }
            catch (ArgumentException)
            {
                return false;
            }
            catch (InvalidOperationException)
            {
                return false;
            }
            catch (Win32Exception)
            {
                return false;
            }
        }
    }

    internal static class Vaults
    {
        public const int ShallowLimit = 800;

        public static void Close(string root, int limit, List<string> open, List<string> failed)
        {
            if (!Paths.Exists(root) || Paths.Covers(open, root)) return;
            bool directory = Paths.IsDirectory(root);
            if (!Paths.LeadsTo(open, root) && !Labels.Close(root, directory, true)) failed.Add(root);
            if (!directory) return;
            int left = limit;
            Tree.Walk(root, delegate(Entry entry)
            {
                if (Paths.Covers(open, entry.Path)) return false;
                if (Interlocked.Decrement(ref left) < 0) return false;
                if (!Paths.LeadsTo(open, entry.Path)) Labels.Close(entry.Path, entry.Directory, true);
                return true;
            });
        }

        public static void Reopen(string root, List<string> open)
        {
            if (!Paths.Exists(root)) return;
            bool directory = Paths.IsDirectory(root);
            Labels.Reopen(root, directory);
            if (!directory) return;
            Tree.Walk(root, delegate(Entry entry)
            {
                bool closed = Labels.IsClosed(entry.Path);
                if (closed) Labels.Reopen(entry.Path, entry.Directory);
                return closed || Paths.LeadsTo(open, entry.Path);
            });
        }
    }

    internal static class Gates
    {
        public static List<string> Chain(List<string> privateRoots, List<string> open)
        {
            var chain = new List<string>();
            foreach (string root in privateRoots)
            {
                foreach (string target in open)
                {
                    string dir = Paths.Parent(target);
                    while (dir != null && Paths.InsideOrEqual(root, dir))
                    {
                        if (!Paths.Covers(open, dir)) Paths.Add(chain, dir);
                        dir = Paths.Parent(dir);
                    }
                }
            }
            return chain;
        }

        public static void Apply(SessionRecord live, List<string> stale, List<string> failed)
        {
            List<string> chain = Chain(live.privateRoots, live.open);
            foreach (string dir in stale) if (!Paths.Contains(chain, dir)) Clear(dir);
            foreach (string root in live.open) if (Labels.IsClosed(root)) Vaults.Reopen(root, Paths.Nothing);
            foreach (string root in live.privateRoots)
            {
                if (!Paths.Exists(root)) continue;
                if (Paths.Contains(chain, root) || Paths.Covers(live.open, root)) Labels.Reopen(root, true);
                else if (!Labels.Close(root, true, false)) failed.Add(root);
            }
            foreach (string dir in chain)
            {
                if (!Paths.IsDirectory(dir)) continue;
                foreach (Entry entry in Tree.Children(dir))
                {
                    if (entry.Link) continue;
                    if (Paths.Covers(live.open, entry.Path) || Paths.Contains(chain, entry.Path))
                        Labels.Reopen(entry.Path, entry.Directory);
                    else if (!Labels.Close(entry.Path, entry.Directory, false)) failed.Add(entry.Path);
                }
            }
            foreach (string dir in chain) Labels.CloseNewChildren(dir);
            foreach (string root in live.vaults) Vaults.Close(root, Vaults.ShallowLimit, live.open, failed);
            foreach (string root in live.closed) Vaults.Close(root, int.MaxValue, Paths.Nothing, failed);
        }

        private static void Clear(string dir)
        {
            foreach (Entry entry in Tree.Children(dir)) if (!entry.Link) Labels.Reopen(entry.Path, entry.Directory);
            Labels.Reopen(dir, true);
        }
    }

    internal static class Drives
    {
        private const uint FILE_PERSISTENT_ACLS = 0x8;

        private static readonly List<string> SystemFolders = new List<string>
        {
            "Windows", "Program Files", "Program Files (x86)", "ProgramData", "Users", "Documents and Settings",
            "System Volume Information", "Recovery", "PerfLogs", "Config.Msi", "MSOCache",
        };

        public static List<string> Local(bool withPermissions)
        {
            var found = new List<string>();
            foreach (DriveInfo drive in DriveInfo.GetDrives())
            {
                if (drive.DriveType != DriveType.Fixed && drive.DriveType != DriveType.Removable) continue;
                uint serial;
                uint component;
                uint flags;
                if (!Native.GetVolumeInformationW(drive.Name, null, 0, out serial, out component, out flags, null, 0)) continue;
                if (withPermissions == ((flags & FILE_PERSISTENT_ACLS) != 0)) found.Add(drive.Name);
            }
            return found;
        }

        public static List<string> Unprotected()
        {
            List<string> found = Local(false);
            foreach (DriveInfo drive in DriveInfo.GetDrives())
                if (drive.DriveType == DriveType.Network) found.Add(drive.Name);
            return found;
        }

        public static List<string> Folders()
        {
            var found = new List<string>();
            foreach (string drive in Local(true))
            {
                foreach (Entry entry in Tree.Children(drive))
                {
                    string name = entry.Path.Substring(drive.Length);
                    if (entry.Directory && !entry.Link && name[0] != '$' && !Paths.Contains(SystemFolders, name))
                        found.Add(entry.Path);
                }
            }
            return found;
        }
    }

    internal static class LinkedProjects
    {
        private const int EntryLimit = 20000;

        private static readonly List<string> SkippedFolders = new List<string> { ".git", "node_modules", ".venv", "venv", "__pycache__" };

        public static List<string> SecretFiles(List<string> folders, string names)
        {
            var found = new ConcurrentBag<string>();
            if (string.IsNullOrEmpty(names)) return new List<string>();
            var secret = new Regex(names, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
            foreach (string folder in folders)
            {
                string project = OriginalOf(folder);
                if (project == null || !Paths.IsDirectory(project)) continue;
                int left = EntryLimit;
                Tree.Walk(project, delegate(Entry entry)
                {
                    if (Interlocked.Decrement(ref left) < 0) return false;
                    string name = entry.Path.Substring(entry.Path.LastIndexOf('\\') + 1);
                    if (entry.Directory) return !Paths.Contains(SkippedFolders, name);
                    if (secret.IsMatch(name)) found.Add(entry.Path);
                    return true;
                });
            }
            return new List<string>(found);
        }

        private static string OriginalOf(string folder)
        {
            string link = Paths.Join(folder, ".git");
            if (!Paths.Exists(link) || Paths.IsDirectory(link)) return null;
            string text = File.ReadAllText(link, Encoding.UTF8).Trim();
            if (!text.StartsWith("gitdir:", StringComparison.Ordinal)) return null;
            string git = Paths.Normalize(text.Substring(7));
            int cut = git.LastIndexOf(@"\.git\worktrees\", StringComparison.OrdinalIgnoreCase);
            return cut < 0 ? null : git.Substring(0, cut);
        }
    }

    internal static class Rescue
    {
        public static void Run(string tasks)
        {
            foreach (Entry project in Tree.Children(tasks))
            {
                if (!project.Directory || project.Link) continue;
                foreach (Entry task in Tree.Children(project.Path))
                {
                    if (!task.Directory || task.Link || !Labels.IsLow(task.Path)) continue;
                    Descriptors.Guard(task.Path, false);
                    Labels.ClearLow(task.Path);
                }
            }
            List<string> roots = Drives.Folders();
            Paths.Add(roots, Account.Home);
            foreach (string root in roots)
            {
                Labels.Reopen(root, true);
                foreach (Entry entry in Tree.Children(root)) if (!entry.Link) Restore(entry);
            }
        }

        private static void Restore(Entry entry)
        {
            if (!Labels.IsClosed(entry.Path)) return;
            bool inside = entry.Directory && Labels.ClosesWhatIsInside(entry.Path);
            Labels.Reopen(entry.Path, entry.Directory);
            if (inside) foreach (Entry child in Tree.Children(entry.Path)) if (!child.Link) Restore(child);
        }
    }

    internal static class GitCopy
    {
        private const uint GENERIC_WRITE = 0x40000000;
        private const uint OPEN_EXISTING = 3;
        private const uint OPEN_LINK_ITSELF = 0x02200000;
        private const uint FSCTL_SET_REPARSE_POINT = 0x000900A4;
        private const uint IO_REPARSE_TAG_MOUNT_POINT = 0xA0000003;

        public static bool Ready(string copy)
        {
            return File.Exists(copy + @"\pronto");
        }

        public static void Prepare(string source, string copy)
        {
            if (Ready(copy)) return;
            string partial = copy + "-parcial";
            if (Directory.Exists(partial)) Directory.Delete(partial, true);
            if (Directory.Exists(copy)) Directory.Delete(copy, true);
            foreach (string name in new[] { "bin", "cmd", @"usr\bin" }) CopyFolder(source + "\\" + name, partial + "\\" + name);
            LinkFolders(source, partial, new List<string> { "bin", "cmd", "usr", "dev", "tmp" });
            LinkFolders(source + @"\usr", partial + @"\usr", new List<string> { "bin" });
            File.WriteAllText(partial + @"\pronto", source);
            Directory.Move(partial, copy);
        }

        public static void UseInstead(string source, string copy)
        {
            string[] entries = (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';');
            for (int index = 0; index < entries.Length; index++)
            {
                string entry = Paths.Normalize(entries[index].Trim('"'));
                if (Paths.InsideOrEqual(source, entry)) entries[index] = copy + entry.Substring(source.Length);
            }
            Environment.SetEnvironmentVariable("PATH", string.Join(";", entries));
            Environment.SetEnvironmentVariable("CLAUDE_CODE_GIT_BASH_PATH", copy + @"\bin\bash.exe");
        }

        private static void CopyFolder(string source, string target)
        {
            Directory.CreateDirectory(target);
            foreach (string file in Directory.GetFiles(source)) File.Copy(file, Path.Combine(target, Path.GetFileName(file)));
            foreach (string dir in Directory.GetDirectories(source)) CopyFolder(dir, Path.Combine(target, Path.GetFileName(dir)));
        }

        private static void LinkFolders(string source, string target, List<string> skipped)
        {
            foreach (string dir in Directory.GetDirectories(source))
            {
                string name = Path.GetFileName(dir);
                if (!Paths.Contains(skipped, name)) Link(Path.Combine(target, name), dir);
            }
        }

        private static void Link(string path, string target)
        {
            Directory.CreateDirectory(path);
            byte[] name = Encoding.Unicode.GetBytes(@"\??\" + target);
            byte[] shown = Encoding.Unicode.GetBytes(target);
            var buffer = new byte[20 + name.Length + shown.Length];
            BitConverter.GetBytes(IO_REPARSE_TAG_MOUNT_POINT).CopyTo(buffer, 0);
            BitConverter.GetBytes((ushort)(buffer.Length - 8)).CopyTo(buffer, 4);
            BitConverter.GetBytes((ushort)name.Length).CopyTo(buffer, 10);
            BitConverter.GetBytes((ushort)(name.Length + 2)).CopyTo(buffer, 12);
            BitConverter.GetBytes((ushort)shown.Length).CopyTo(buffer, 14);
            name.CopyTo(buffer, 16);
            shown.CopyTo(buffer, 18 + name.Length);
            using (SafeFileHandle handle = Native.CreateFileW(
                path, GENERIC_WRITE, 0, IntPtr.Zero, OPEN_EXISTING, OPEN_LINK_ITSELF, IntPtr.Zero))
            {
                int returned;
                if (handle.IsInvalid || !Native.DeviceIoControl(
                    handle, FSCTL_SET_REPARSE_POINT, buffer, buffer.Length, IntPtr.Zero, 0, out returned, IntPtr.Zero))
                    throw new IOException("Could not link " + path);
            }
        }
    }

    internal static class OldContainers
    {
        private static List<string> Profiles()
        {
            var names = new List<string>();
            string packages = Account.LocalData + @"\Packages";
            if (Directory.Exists(packages))
                foreach (string folder in Directory.GetDirectories(packages, "tunabot.confine*"))
                    names.Add(Path.GetFileName(folder));
            return names;
        }

        private static HashSet<string> Accounts(List<string> profiles)
        {
            var accounts = new HashSet<string>();
            foreach (string profile in profiles)
            {
                IntPtr sid;
                if (Native.DeriveAppContainerSidFromAppContainerName(profile, out sid) != 0) continue;
                accounts.Add(new SecurityIdentifier(sid).Value);
                Native.FreeSid(sid);
            }
            return accounts;
        }

        private static bool StillRunning()
        {
            var known = new HashSet<int> { Process.GetCurrentProcess().Id };
            foreach (SessionRecord record in new Sessions().Load().Values) known.Add(record.pid);
            bool found = false;
            foreach (Process process in Process.GetProcessesByName("TunaBotConfine"))
                using (process) found |= !known.Contains(process.Id);
            return found;
        }

        private static void Release(string root, HashSet<string> accounts)
        {
            if (!Paths.Exists(root)) return;
            Descriptors.Forget(root, accounts);
            if (!Paths.IsDirectory(root)) return;
            Tree.Walk(root, delegate(Entry entry)
            {
                Descriptors.Forget(entry.Path, accounts);
                return true;
            });
        }

        public static void Release(List<string> roots)
        {
            HashSet<string> accounts = Accounts(Profiles());
            if (accounts.Count > 0) foreach (string root in roots) Release(root, accounts);
        }

        public static void Forget(List<string> roots)
        {
            List<string> profiles = Profiles();
            if (profiles.Count == 0 || StillRunning()) return;
            HashSet<string> accounts = Accounts(profiles);
            foreach (string root in roots)
            {
                if (!Paths.IsDirectory(root)) continue;
                Sessions.Exclusive(delegate { Descriptors.Forget(root, accounts); });
                foreach (Entry entry in Tree.Children(root))
                    if (!entry.Link) Sessions.Exclusive(delegate { Release(entry.Path, accounts); });
            }
            foreach (string profile in profiles) Native.DeleteAppContainerProfile(profile);
        }
    }

    internal static class Program
    {
        private const uint CREATE_SUSPENDED = 0x00000004;
        private const uint CREATE_UNICODE_ENVIRONMENT = 0x00000400;
        private const uint STARTF_USESTDHANDLES = 0x00000100;
        private const uint DISABLE_MAX_PRIVILEGE = 0x1;
        private const uint LUA_TOKEN = 0x4;
        private const uint TOKEN_ALL_ACCESS = 0xF01FF;
        private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;
        private const uint SE_GROUP_INTEGRITY = 0x20;
        private const uint INFINITE = 0xFFFFFFFF;
        private const int JobObjectExtendedLimitInformation = 9;
        private const int TokenIntegrityLevel = 25;
        private const int Failed = 125;

        private static string QuoteArg(string arg)
        {
            if (string.IsNullOrEmpty(arg)) return "\"\"";
            if (arg.IndexOfAny(new[] { ' ', '\t', '\n', '\v', '"' }) < 0) return arg;
            var quoted = new StringBuilder("\"");
            int slashes = 0;
            foreach (char c in arg)
            {
                if (c == '\\')
                {
                    slashes++;
                    continue;
                }
                quoted.Append('\\', c == '"' ? slashes * 2 + 1 : slashes);
                slashes = 0;
                quoted.Append(c);
            }
            quoted.Append('\\', slashes * 2);
            return quoted.Append('"').ToString();
        }

        private static IntPtr LowIntegrityToken()
        {
            IntPtr own;
            if (!Native.OpenProcessToken(Native.GetCurrentProcess(), TOKEN_ALL_ACCESS, out own))
                throw new Win32Exception(Marshal.GetLastWin32Error(), "OpenProcessToken");
            var sid = new SecurityIdentifier("S-1-16-4096");
            var bytes = new byte[sid.BinaryLength];
            sid.GetBinaryForm(bytes, 0);
            GCHandle pinned = GCHandle.Alloc(bytes, GCHandleType.Pinned);
            try
            {
                IntPtr token;
                if (!Native.CreateRestrictedToken(
                    own, DISABLE_MAX_PRIVILEGE | LUA_TOKEN, 0, IntPtr.Zero, 0, IntPtr.Zero, 0, IntPtr.Zero, out token))
                    throw new Win32Exception(Marshal.GetLastWin32Error(), "CreateRestrictedToken");
                var level = new Native.SID_AND_ATTRIBUTES
                {
                    Sid = pinned.AddrOfPinnedObject(),
                    Attributes = SE_GROUP_INTEGRITY,
                };
                if (!Native.SetTokenInformation(token, TokenIntegrityLevel, ref level, (uint)Marshal.SizeOf(level)))
                    throw new Win32Exception(Marshal.GetLastWin32Error(), "SetTokenInformation");
                return token;
            }
            finally
            {
                pinned.Free();
                Native.CloseHandle(own);
            }
        }

        private static IntPtr KillOnCloseJob()
        {
            IntPtr job = Native.CreateJobObjectW(IntPtr.Zero, null);
            if (job == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error(), "CreateJobObjectW");
            var limits = new Native.JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            int size = Marshal.SizeOf(limits);
            IntPtr info = Marshal.AllocHGlobal(size);
            try
            {
                Marshal.StructureToPtr(limits, info, false);
                if (!Native.SetInformationJobObject(job, JobObjectExtendedLimitInformation, info, (uint)size))
                    throw new Win32Exception(Marshal.GetLastWin32Error(), "SetInformationJobObject");
            }
            finally
            {
                Marshal.FreeHGlobal(info);
            }
            return job;
        }

        private static void Reconcile(Sessions sessions, SessionRecord added, string finished, List<string> failed)
        {
            SessionRecord live = Sessions.Complete(new SessionRecord());
            SessionRecord gone = Sessions.Complete(new SessionRecord());
            var files = new List<string>();
            foreach (KeyValuePair<string, SessionRecord> pair in sessions.Load())
            {
                SessionRecord record = pair.Value;
                if (added != null && record.pid == added.pid && record.started == added.started) continue;
                bool alive = pair.Key != finished && Sessions.Alive(record);
                Sessions.Merge(alive ? live : gone, record);
                if (!alive) files.Add(pair.Key);
            }
            if (added != null) Sessions.Merge(live, added);
            foreach (string root in gone.closed)
                if (!Paths.Contains(live.closed, root)) Vaults.Reopen(root, Paths.Nothing);
            foreach (string root in gone.vaults)
                if (!Paths.Contains(live.vaults, root)) Vaults.Reopen(root, gone.open);
            foreach (string root in gone.privateRoots)
                if (!Paths.Contains(live.privateRoots, root)) Labels.Reopen(root, true);
            Gates.Apply(live, gone.chain, failed);
            foreach (string path in gone.shields) if (!Paths.Contains(live.shields, path)) Labels.ClearShield(path);
            foreach (string dir in gone.guards) if (!Paths.Contains(live.guards, dir)) Descriptors.Guard(dir, false);
            foreach (string root in gone.lowRoots) if (!Paths.Contains(live.lowRoots, root)) Labels.ClearLow(root);
            foreach (string file in files) sessions.Remove(file);
        }

        private static int SelfTest()
        {
            try
            {
                Native.CloseHandle(LowIntegrityToken());
                Native.CloseHandle(KillOnCloseJob());
                Console.WriteLine("TUNABOT_CONFINE_SELF_TEST_OK:LOW_INTEGRITY");
                return 0;
            }
            catch (Win32Exception error)
            {
                Console.Error.WriteLine("TUNABOT_CONFINE_SELF_TEST_FAIL: " + error.Message);
                return Failed;
            }
        }

        public static int Main(string[] args)
        {
            string action = args.Length > 0 ? args[0] : "";
            if (action == "--self-test") return SelfTest();
            if (action == "--open-drives")
            {
                foreach (string drive in Drives.Unprotected()) Console.WriteLine(drive);
                return 0;
            }
            if (action == "--forget-containers")
            {
                OldContainers.Forget(Paths.Clean(new List<string>(args).GetRange(1, args.Length - 1)));
                return 0;
            }
            if (action == "--sweep" && args.Length <= 2)
            {
                string tasks = args.Length == 2 ? Paths.Normalize(args[1]) : "";
                var sessions = new Sessions();
                Sessions.Exclusive(delegate
                {
                    Reconcile(sessions, null, null, new List<string>());
                    if (sessions.Load().Count == 0) Rescue.Run(tasks);
                });
                return 0;
            }
            if (action != "--config" || args.Length != 2)
            {
                Console.Error.WriteLine(
                    "Usage: TunaBotConfine.exe --config <json> | --sweep [<tasks>] | --open-drives | --forget-containers <dir>... | --self-test");
                return Failed;
            }
            ConfineConfig config;
            try
            {
                config = new JavaScriptSerializer { MaxJsonLength = 64 * 1024 * 1024 }
                    .Deserialize<ConfineConfig>(File.ReadAllText(args[1], Encoding.UTF8));
                if (config == null || string.IsNullOrWhiteSpace(config.command))
                    throw new InvalidOperationException("missing command");
                if (config.deleteConfigAfterRead) File.Delete(args[1]);
            }
            catch (Exception error)
            {
                Console.Error.WriteLine("TUNABOT_CONFINE_ERROR: invalid config: " + error.Message);
                return Failed;
            }
            return Run(config);
        }

        private static string RefusedRoot(List<string> writable)
        {
            string windows = Paths.Normalize(Environment.GetFolderPath(Environment.SpecialFolder.Windows));
            string programs = Paths.Normalize(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles));
            foreach (string root in writable)
            {
                if (root.Length <= 3 || !Paths.IsDirectory(root) || Paths.InsideOrEqual(root, Account.Home)) return root;
                if (Paths.InsideOrEqual(windows, root) || Paths.InsideOrEqual(programs, root)) return root;
            }
            return null;
        }

        private static List<string> OpenTools(ConfineConfig config)
        {
            List<string> open = Paths.Clean(config.readOnlyRoots);
            string source = Paths.Normalize(config.gitRoot);
            string copy = Paths.Normalize(config.gitCopy);
            if (source.Length == 0 || copy.Length == 0) return open;
            try
            {
                Sessions.Exclusive(delegate { GitCopy.Prepare(source, copy); });
            }
            catch (IOException error)
            {
                Console.Error.WriteLine("TUNABOT_CONFINE_GIT: " + error.Message);
            }
            catch (UnauthorizedAccessException error)
            {
                Console.Error.WriteLine("TUNABOT_CONFINE_GIT: " + error.Message);
            }
            if (!GitCopy.Ready(copy)) return open;
            GitCopy.UseInstead(source, copy);
            Paths.Add(open, copy);
            return open;
        }

        private static void Prepare(ConfineConfig config, SessionRecord record, List<string> writable, Sessions sessions,
            Action<string> saved)
        {
            List<string> shielded = Paths.Clean(config.protectedPaths).FindAll(Paths.Exists);
            foreach (string dir in Paths.Clean(config.lowContainers))
                if (Paths.IsDirectory(dir)) Labels.MakeLowContainer(dir);
            OldContainers.Release(record.open);
            var known = new List<string>();
            foreach (SessionRecord other in sessions.Load().Values)
            {
                Paths.Union(known, other.lowRoots);
                Paths.Union(record.chain, Gates.Chain(record.privateRoots, other.open));
                Paths.Union(record.chain, Gates.Chain(other.privateRoots, record.open));
            }
            foreach (string root in writable)
            {
                string parent = Paths.Parent(root);
                if (parent != null && Labels.PassesLowToChildren(parent)) continue;
                if (!Labels.IsLow(root) || Paths.Contains(known, root)) record.lowRoots.Add(root);
            }
            foreach (string path in shielded)
            {
                for (string dir = Paths.Parent(path); dir != null && Paths.Covers(writable, dir); dir = Paths.Parent(dir))
                    Paths.Add(record.guards, dir);
                if (Paths.Covers(record.lowRoots, path)) Paths.Add(record.shields, path);
            }
            saved(sessions.Save(record));
            var failed = new List<string>();
            Reconcile(sessions, record, null, failed);
            var skipped = new List<string>(shielded);
            Paths.Union(skipped, record.closed);
            foreach (string root in writable) if (!Labels.IsLow(root)) Labels.MakeLow(root, skipped);
            foreach (string path in shielded) Labels.Shield(path);
            foreach (string dir in record.guards) Descriptors.Guard(dir, true);
            if (Environment.GetEnvironmentVariable("TUNABOT_CONFINE_DEBUG") != "1") return;
            foreach (string path in failed) Console.Error.WriteLine("TUNABOT_CONFINE_OPEN: " + path);
        }

        private static int Run(ConfineConfig config)
        {
            Process self = Process.GetCurrentProcess();
            List<string> writable = Paths.Clean(config.writableRoots);
            string refused = RefusedRoot(writable);
            if (refused != null)
            {
                Console.Error.WriteLine("TUNABOT_CONFINE_ERROR: Refused to grant write access on: " + refused);
                return Failed;
            }
            string file = null;
            IntPtr token = IntPtr.Zero;
            IntPtr job = IntPtr.Zero;
            var created = new Native.PROCESS_INFORMATION();
            int cleaned = 0;
            Action cleanup = delegate
            {
                if (Interlocked.Exchange(ref cleaned, 1) != 0) return;
                if (created.hThread != IntPtr.Zero) Native.CloseHandle(created.hThread);
                if (created.hProcess != IntPtr.Zero) Native.CloseHandle(created.hProcess);
                if (job != IntPtr.Zero) Native.CloseHandle(job);
                if (token != IntPtr.Zero) Native.CloseHandle(token);
                if (file == null) return;
                var sessions = new Sessions();
                Sessions.Exclusive(delegate { Reconcile(sessions, null, file, new List<string>()); });
            };
            Native.ConsoleCtrlDelegate stopped = delegate
            {
                cleanup();
                return false;
            };
            Native.SetConsoleCtrlHandler(stopped, true);
            try
            {
                if (config.environment != null)
                    foreach (KeyValuePair<string, string> pair in config.environment)
                        Native.SetEnvironmentVariableW(pair.Key, pair.Value);
                SessionRecord record = Sessions.Complete(new SessionRecord
                {
                    pid = self.Id,
                    started = self.StartTime.ToUniversalTime().Ticks,
                    privateRoots = Paths.Clean(config.privateRoots),
                    closed = Paths.Clean(config.denyAllPaths),
                    vaults = Paths.Clean(config.vaults),
                });
                if (config.closeDriveFolders) Paths.Union(record.privateRoots, Drives.Folders());
                Paths.Union(record.closed, LinkedProjects.SecretFiles(writable, config.secretNames));
                Paths.Union(record.open, writable);
                Paths.Union(record.open, OpenTools(config));
                record.chain = Gates.Chain(record.privateRoots, record.open);
                var sessions = new Sessions();
                Sessions.Exclusive(delegate
                {
                    Prepare(config, record, writable, sessions, delegate(string path) { file = path; });
                });

                token = LowIntegrityToken();
                job = KillOnCloseJob();
                var commandLine = new StringBuilder(QuoteArg(config.command));
                if (config.args != null)
                    foreach (string arg in config.args)
                        commandLine.Append(' ').Append(config.verbatimArguments ? arg : QuoteArg(arg));
                var startup = new Native.STARTUPINFO();
                startup.cb = Marshal.SizeOf(startup);
                startup.dwFlags = STARTF_USESTDHANDLES;
                startup.hStdInput = Native.GetStdHandle(-10);
                startup.hStdOutput = Native.GetStdHandle(-11);
                startup.hStdError = Native.GetStdHandle(-12);
                string directory = string.IsNullOrWhiteSpace(config.cwd) ? null : Paths.Normalize(config.cwd);
                if (!Native.CreateProcessAsUserW(
                    token, null, commandLine, IntPtr.Zero, IntPtr.Zero, true,
                    CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT, IntPtr.Zero, directory, ref startup, out created))
                    throw new Win32Exception(Marshal.GetLastWin32Error(), "CreateProcessAsUserW");
                if (!Native.AssignProcessToJobObject(job, created.hProcess))
                {
                    int code = Marshal.GetLastWin32Error();
                    Native.TerminateProcess(created.hProcess, Failed);
                    throw new Win32Exception(code, "AssignProcessToJobObject");
                }
                if (Native.ResumeThread(created.hThread) == uint.MaxValue)
                    throw new Win32Exception(Marshal.GetLastWin32Error(), "ResumeThread");
                Native.WaitForSingleObject(created.hProcess, INFINITE);
                uint exit;
                return Native.GetExitCodeProcess(created.hProcess, out exit) ? unchecked((int)exit) : Failed;
            }
            catch (Exception error)
            {
                Console.Error.WriteLine("TUNABOT_CONFINE_ERROR: " + error.Message);
                return Failed;
            }
            finally
            {
                cleanup();
                Native.SetConsoleCtrlHandler(stopped, false);
            }
        }
    }
}
