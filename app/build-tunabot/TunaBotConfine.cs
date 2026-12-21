using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Web.Script.Serialization;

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
        public bool deleteConfigAfterRead { get; set; }
    }

    internal static class Program
    {
        private const uint EXTENDED_STARTUPINFO_PRESENT = 0x00080000;
        private const uint CREATE_SUSPENDED = 0x00000004;
        private const uint CREATE_UNICODE_ENVIRONMENT = 0x00000400;
        private const uint STARTF_USESTDHANDLES = 0x00000100;
        private const uint PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES = 0x00020009;
        private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;
        private const int JobObjectExtendedLimitInformation = 9;
        private const uint SE_GROUP_ENABLED = 0x00000004;
        private const uint INFINITE = 0xFFFFFFFF;
        private const int STD_INPUT_HANDLE = -10;
        private const int STD_OUTPUT_HANDLE = -11;
        private const int STD_ERROR_HANDLE = -12;

        // AppContainer capabilities:
        // S-1-15-3-1 = internetClient (outbound HTTPS/TLS to model providers)
        // S-1-15-3-3 = privateNetworkClientServer (localhost/loopback MCP relays)
        private static readonly string[] CapabilitySids = new[] { "S-1-15-3-1", "S-1-15-3-3" };

        [StructLayout(LayoutKind.Sequential)]
        private struct SID_AND_ATTRIBUTES
        {
            public IntPtr Sid;
            public uint Attributes;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct SECURITY_CAPABILITIES
        {
            public IntPtr AppContainerSid;
            public IntPtr Capabilities;
            public uint CapabilityCount;
            public uint Reserved;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct STARTUPINFO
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

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct STARTUPINFOEX
        {
            public STARTUPINFO StartupInfo;
            public IntPtr lpAttributeList;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct PROCESS_INFORMATION
        {
            public IntPtr hProcess;
            public IntPtr hThread;
            public int dwProcessId;
            public int dwThreadId;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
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
        private struct IO_COUNTERS
        {
            public ulong ReadOperationCount;
            public ulong WriteOperationCount;
            public ulong OtherOperationCount;
            public ulong ReadTransferCount;
            public ulong WriteTransferCount;
            public ulong OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
            public IO_COUNTERS IoInfo;
            public UIntPtr ProcessMemoryLimit;
            public UIntPtr JobMemoryLimit;
            public UIntPtr PeakProcessMemoryUsed;
            public UIntPtr PeakJobMemoryUsed;
        }

        [DllImport("userenv.dll", CharSet = CharSet.Unicode)]
        private static extern int CreateAppContainerProfile(
            string pszAppContainerName,
            string pszDisplayName,
            string pszDescription,
            IntPtr pCapabilities,
            uint dwCapabilityCount,
            out IntPtr ppSidAppContainerSid);

        [DllImport("userenv.dll", CharSet = CharSet.Unicode)]
        private static extern int DeleteAppContainerProfile(string pszAppContainerName);

        [DllImport("userenv.dll", CharSet = CharSet.Unicode)]
        private static extern int DeriveAppContainerSidFromAppContainerName(
            string pszAppContainerName,
            out IntPtr ppsidAppContainerSid);

        [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool ConvertStringSidToSidW(string StringSid, out IntPtr Sid);

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern IntPtr FreeSid(IntPtr pSid);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr LocalFree(IntPtr hMem);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool InitializeProcThreadAttributeList(
            IntPtr lpAttributeList, int dwAttributeCount, int dwFlags, ref IntPtr lpSize);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool UpdateProcThreadAttribute(
            IntPtr lpAttributeList, uint dwFlags, IntPtr Attribute, IntPtr lpValue, IntPtr cbSize,
            IntPtr lpPreviousValue, IntPtr lpReturnSize);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern void DeleteProcThreadAttributeList(IntPtr lpAttributeList);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool CreateProcessW(
            string lpApplicationName,
            StringBuilder lpCommandLine,
            IntPtr lpProcessAttributes,
            IntPtr lpThreadAttributes,
            bool bInheritHandles,
            uint dwCreationFlags,
            IntPtr lpEnvironment,
            string lpCurrentDirectory,
            ref STARTUPINFOEX lpStartupInfo,
            out PROCESS_INFORMATION lpProcessInformation);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr CreateJobObjectW(IntPtr lpJobAttributes, string lpName);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool SetInformationJobObject(
            IntPtr hJob, int JobObjectInfoClass, IntPtr lpJobObjectInfo, uint cbJobObjectInfoLength);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern uint ResumeThread(IntPtr hThread);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetExitCodeProcess(IntPtr hProcess, out uint lpExitCode);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr hObject);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr GetStdHandle(int nStdHandle);

        private delegate bool ConsoleCtrlDelegate(uint ctrlType);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool SetConsoleCtrlHandler(ConsoleCtrlDelegate handler, bool add);

        private static string QuoteArg(string arg)
        {
            if (string.IsNullOrEmpty(arg)) return "\"\"";
            bool needsQuotes = false;
            foreach (char c in arg)
            {
                if (char.IsWhiteSpace(c) || c == '"')
                {
                    needsQuotes = true;
                    break;
                }
            }
            if (!needsQuotes) return arg;
            var sb = new StringBuilder();
            sb.Append('"');
            int backslashes = 0;
            foreach (char c in arg)
            {
                if (c == '\\')
                {
                    backslashes++;
                }
                else if (c == '"')
                {
                    sb.Append('\\', backslashes * 2 + 1);
                    sb.Append('"');
                    backslashes = 0;
                }
                else
                {
                    if (backslashes > 0)
                    {
                        sb.Append('\\', backslashes);
                        backslashes = 0;
                    }
                    sb.Append(c);
                }
            }
            if (backslashes > 0) sb.Append('\\', backslashes * 2);
            sb.Append('"');
            return sb.ToString();
        }

        private static string NormalizePath(string path)
        {
            if (string.IsNullOrWhiteSpace(path)) return "";
            string full = Path.GetFullPath(path.Trim());
            string root = Path.GetPathRoot(full);
            if (!string.Equals(full, root, StringComparison.OrdinalIgnoreCase))
            {
                full = full.TrimEnd('\\', '/');
            }
            return full;
        }

        private static bool IsInsideOrEqual(string root, string candidate)
        {
            string nr = NormalizePath(root);
            string nc = NormalizePath(candidate);
            if (string.IsNullOrEmpty(nr) || string.IsNullOrEmpty(nc)) return false;
            if (string.Equals(nr, nc, StringComparison.OrdinalIgnoreCase)) return true;
            return nc.StartsWith(nr + "\\", StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsReparsePoint(string path)
        {
            try
            {
                FileAttributes attrs = File.GetAttributes(path);
                return (attrs & FileAttributes.ReparsePoint) != 0;
            }
            catch
            {
                return false;
            }
        }

        private static bool IsForbiddenAclRoot(string path)
        {
            string norm = NormalizePath(path);
            if (string.IsNullOrEmpty(norm)) return true;
            string root = Path.GetPathRoot(norm);
            if (string.Equals(norm, root, StringComparison.OrdinalIgnoreCase)) return true;

            var forbiddenExact = new List<string>();
            string userProfile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            if (!string.IsNullOrEmpty(userProfile))
            {
                forbiddenExact.Add(userProfile);
                string[] personalDirs = new[]
                {
                    "Desktop", "Documents", "Downloads", "Pictures", "Videos", "Music", "OneDrive",
                    ".ssh", ".gnupg", ".aws", ".kube", ".gemini", ".claude", ".codex", ".cursor", ".config"
                };
                foreach (string d in personalDirs) forbiddenExact.Add(Path.Combine(userProfile, d));
            }
            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string[] envRoots = new[]
            {
                Environment.GetEnvironmentVariable("SystemRoot"),
                Environment.GetEnvironmentVariable("ProgramFiles"),
                Environment.GetEnvironmentVariable("ProgramFiles(x86)"),
                Environment.GetEnvironmentVariable("ProgramData"),
                Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                localAppData,
                string.IsNullOrEmpty(localAppData) ? null : Path.Combine(localAppData, "Temp"),
                Environment.GetEnvironmentVariable("TEMP", EnvironmentVariableTarget.User),
                Environment.GetEnvironmentVariable("TMP", EnvironmentVariableTarget.User),
                Environment.GetEnvironmentVariable("TEMP", EnvironmentVariableTarget.Machine),
                Environment.GetEnvironmentVariable("TMP", EnvironmentVariableTarget.Machine),
                Path.GetDirectoryName(userProfile ?? "")
            };
            foreach (string e in envRoots)
            {
                if (!string.IsNullOrWhiteSpace(e)) forbiddenExact.Add(e);
            }

            foreach (string f in forbiddenExact)
            {
                string nf = NormalizePath(f);
                if (string.IsNullOrEmpty(nf)) continue;
                if (string.Equals(norm, nf, StringComparison.OrdinalIgnoreCase)) return true;
            }

            string winDir = NormalizePath(Environment.GetEnvironmentVariable("SystemRoot") ?? @"C:\Windows");
            if (norm.StartsWith(winDir + "\\", StringComparison.OrdinalIgnoreCase)) return true;
            return false;
        }

        private static bool IsUnderSystemPackageReadableRoot(string path)
        {
            string norm = NormalizePath(path);
            string[] systemRoots = new[]
            {
                Environment.GetEnvironmentVariable("SystemRoot") ?? @"C:\Windows",
                Environment.GetEnvironmentVariable("ProgramFiles"),
                Environment.GetEnvironmentVariable("ProgramFiles(x86)"),
                Environment.GetEnvironmentVariable("ProgramData")
            };
            foreach (string sr in systemRoots)
            {
                if (!string.IsNullOrWhiteSpace(sr) && IsInsideOrEqual(sr, norm)) return true;
            }
            return false;
        }

        private static void AddDirRule(string path, SecurityIdentifier sid, FileSystemRights rights, bool inherit, HashSet<string> touchedDirs)
        {
            var di = new DirectoryInfo(path);
            var ds = di.GetAccessControl(AccessControlSections.Access);
            ds.AddAccessRule(new FileSystemAccessRule(
                sid,
                rights,
                inherit ? (InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit) : InheritanceFlags.None,
                PropagationFlags.None,
                AccessControlType.Allow));
            di.SetAccessControl(ds);
            touchedDirs.Add(path);
        }

        private static void AddFileRule(string path, SecurityIdentifier sid, FileSystemRights rights, HashSet<string> touchedFiles)
        {
            var fi = new FileInfo(path);
            var fs = fi.GetAccessControl(AccessControlSections.Access);
            fs.AddAccessRule(new FileSystemAccessRule(sid, rights, AccessControlType.Allow));
            fi.SetAccessControl(fs);
            touchedFiles.Add(path);
        }

        private static bool MatchesAnyPath(string candidate, List<string> paths)
        {
            foreach (string p in paths)
            {
                if (IsInsideOrEqual(p, candidate)) return true;
            }
            return false;
        }

        private static void GrantTree(
            string rootPath,
            SecurityIdentifier sid,
            FileSystemRights rights,
            List<string> skipSubtrees,
            HashSet<string> touchedDirs,
            HashSet<string> touchedFiles)
        {
            if (IsReparsePoint(rootPath)) return;
            if (Directory.Exists(rootPath))
            {
                var stack = new Stack<string>();
                stack.Push(rootPath);
                while (stack.Count > 0)
                {
                    string dir = stack.Pop();
                    if (IsReparsePoint(dir)) continue;
                    if (skipSubtrees != null && MatchesAnyPath(dir, skipSubtrees)) continue;
                    AddDirRule(dir, sid, rights, true, touchedDirs);
                    try
                    {
                        foreach (string file in Directory.GetFiles(dir))
                        {
                            if (IsReparsePoint(file)) continue;
                            if (skipSubtrees != null && MatchesAnyPath(file, skipSubtrees)) continue;
                            AddFileRule(file, sid, rights, touchedFiles);
                        }
                        foreach (string sub in Directory.GetDirectories(dir))
                        {
                            if (IsReparsePoint(sub)) continue;
                            if (skipSubtrees != null && MatchesAnyPath(sub, skipSubtrees)) continue;
                            stack.Push(sub);
                        }
                    }
                    catch { }
                }
            }
            else if (File.Exists(rootPath))
            {
                if (skipSubtrees != null && MatchesAnyPath(rootPath, skipSubtrees)) return;
                AddFileRule(rootPath, sid, rights, touchedFiles);
            }
        }

        private static void IsolateDir(
            string dir,
            SecurityIdentifier sid,
            bool allowReadOnly,
            HashSet<string> touchedDirs,
            HashSet<string> protectedDirs)
        {
            var di = new DirectoryInfo(dir);
            var ds = di.GetAccessControl(AccessControlSections.Access);
            if (!ds.AreAccessRulesProtected)
            {
                ds.SetAccessRuleProtection(true, true);
                di.SetAccessControl(ds);
                protectedDirs.Add(dir);
                ds = di.GetAccessControl(AccessControlSections.Access);
            }
            ds.PurgeAccessRules(sid);
            if (allowReadOnly)
            {
                ds.AddAccessRule(new FileSystemAccessRule(
                    sid,
                    FileSystemRights.ReadAndExecute | FileSystemRights.Synchronize,
                    InheritanceFlags.None,
                    PropagationFlags.None,
                    AccessControlType.Allow));
            }
            di.SetAccessControl(ds);
            touchedDirs.Add(dir);
        }

        private static void IsolateFile(
            string file,
            SecurityIdentifier sid,
            bool allowReadOnly,
            HashSet<string> touchedFiles,
            HashSet<string> protectedFiles)
        {
            var fi = new FileInfo(file);
            var fsAcl = fi.GetAccessControl(AccessControlSections.Access);
            if (!fsAcl.AreAccessRulesProtected)
            {
                fsAcl.SetAccessRuleProtection(true, true);
                fi.SetAccessControl(fsAcl);
                protectedFiles.Add(file);
                fsAcl = fi.GetAccessControl(AccessControlSections.Access);
            }
            fsAcl.PurgeAccessRules(sid);
            if (allowReadOnly)
            {
                fsAcl.AddAccessRule(new FileSystemAccessRule(
                    sid,
                    FileSystemRights.ReadAndExecute | FileSystemRights.Synchronize,
                    AccessControlType.Allow));
            }
            fi.SetAccessControl(fsAcl);
            touchedFiles.Add(file);
        }

        private static void IsolateSubtree(
            string rootPath,
            SecurityIdentifier sid,
            bool allowReadOnly,
            HashSet<string> touchedDirs,
            HashSet<string> touchedFiles,
            HashSet<string> protectedDirs,
            HashSet<string> protectedFiles)
        {
            if (IsReparsePoint(rootPath)) return;
            if (Directory.Exists(rootPath))
            {
                var stack = new Stack<string>();
                stack.Push(rootPath);
                while (stack.Count > 0)
                {
                    string dir = stack.Pop();
                    if (IsReparsePoint(dir)) continue;
                    IsolateDir(dir, sid, allowReadOnly, touchedDirs, protectedDirs);
                    try
                    {
                        foreach (string file in Directory.GetFiles(dir))
                        {
                            if (IsReparsePoint(file)) continue;
                            IsolateFile(file, sid, allowReadOnly, touchedFiles, protectedFiles);
                        }
                        foreach (string sub in Directory.GetDirectories(dir))
                        {
                            if (IsReparsePoint(sub)) continue;
                            stack.Push(sub);
                        }
                    }
                    catch { }
                }
            }
            else if (File.Exists(rootPath))
            {
                IsolateFile(rootPath, sid, allowReadOnly, touchedFiles, protectedFiles);
            }
        }

        private static void PurgeSidFromPath(string path, SecurityIdentifier sid, bool isDir)
        {
            try
            {
                if (isDir)
                {
                    if (!Directory.Exists(path)) return;
                    var di = new DirectoryInfo(path);
                    var ds = di.GetAccessControl(AccessControlSections.Access);
                    ds.PurgeAccessRules(sid);
                    di.SetAccessControl(ds);
                }
                else
                {
                    if (!File.Exists(path)) return;
                    var fi = new FileInfo(path);
                    var fs = fi.GetAccessControl(AccessControlSections.Access);
                    fs.PurgeAccessRules(sid);
                    fi.SetAccessControl(fs);
                }
            }
            catch { }
        }

        private static void RestoreInheritance(string path, bool isDir)
        {
            try
            {
                if (isDir)
                {
                    if (!Directory.Exists(path)) return;
                    var di = new DirectoryInfo(path);
                    var ds = di.GetAccessControl(AccessControlSections.Access);
                    ds.SetAccessRuleProtection(false, false);
                    di.SetAccessControl(ds);
                }
                else
                {
                    if (!File.Exists(path)) return;
                    var fi = new FileInfo(path);
                    var fs = fi.GetAccessControl(AccessControlSections.Access);
                    fs.SetAccessRuleProtection(false, false);
                    fi.SetAccessControl(fs);
                }
            }
            catch { }
        }

        private static int RunSelfTest()
        {
            string testProfile = "TunaBot.SelfTest." + Guid.NewGuid().ToString("N");
            IntPtr sidPtr = IntPtr.Zero;
            IntPtr hJob = IntPtr.Zero;
            try
            {
                int hr = CreateAppContainerProfile(testProfile, "TunaBot SelfTest", "Self-test AppContainer capability", IntPtr.Zero, 0, out sidPtr);
                if (hr != 0)
                {
                    hr = DeriveAppContainerSidFromAppContainerName(testProfile, out sidPtr);
                    if (hr != 0) throw new Win32Exception(hr, "CreateAppContainerProfile");
                }
                hJob = CreateJobObjectW(IntPtr.Zero, null);
                if (hJob == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error(), "CreateJobObjectW");
                Console.WriteLine("TUNABOT_CONFINE_SELF_TEST_OK:APPCONTAINER");
                return 0;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("TUNABOT_CONFINE_SELF_TEST_FAIL: " + ex.Message);
                return 125;
            }
            finally
            {
                if (hJob != IntPtr.Zero) CloseHandle(hJob);
                if (sidPtr != IntPtr.Zero) FreeSid(sidPtr);
                try { DeleteAppContainerProfile(testProfile); } catch { }
            }
        }

        public static int Main(string[] args)
        {
            if (args.Length == 1 && args[0] == "--self-test") return RunSelfTest();
            if (args.Length < 2 || args[0] != "--config")
            {
                Console.Error.WriteLine("Usage: TunaBotConfine.exe --config <json-path> | --self-test");
                return 125;
            }

            string configPath = args[1];
            ConfineConfig config;
            try
            {
                string json = File.ReadAllText(configPath, Encoding.UTF8);
                var serializer = new JavaScriptSerializer();
                config = serializer.Deserialize<ConfineConfig>(json);
                if (config == null || string.IsNullOrWhiteSpace(config.command))
                    throw new InvalidOperationException("Invalid confinement config: missing command.");
                if (config.deleteConfigAfterRead)
                {
                    try { File.Delete(configPath); } catch { }
                }
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("TUNABOT_CONFINE_ERROR: Failed to parse config: " + ex.Message);
                return 125;
            }

            var writableRoots = new List<string>();
            if (config.writableRoots != null)
            {
                foreach (string rawRoot in config.writableRoots)
                {
                    if (string.IsNullOrWhiteSpace(rawRoot)) continue;
                    string norm = NormalizePath(rawRoot);
                    if (IsForbiddenAclRoot(norm))
                    {
                        Console.Error.WriteLine("TUNABOT_CONFINE_ERROR: Refused to grant write access on protected system or user directory: " + norm);
                        return 125;
                    }
                    if (!Directory.Exists(norm) || IsReparsePoint(norm))
                    {
                        Console.Error.WriteLine("TUNABOT_CONFINE_ERROR: Writable root missing or reparse point: " + norm);
                        return 125;
                    }
                    writableRoots.Add(norm);
                }
            }

            var readOnlyRoots = new List<string>();
            if (config.readOnlyRoots != null)
            {
                foreach (string rawRo in config.readOnlyRoots)
                {
                    if (string.IsNullOrWhiteSpace(rawRo)) continue;
                    string norm = NormalizePath(rawRo);
                    if (IsUnderSystemPackageReadableRoot(norm)) continue;
                    if (IsForbiddenAclRoot(norm))
                    {
                        Console.Error.WriteLine("TUNABOT_CONFINE_ERROR: Refused to grant read access on protected personal/system directory: " + norm);
                        return 125;
                    }
                    if ((Directory.Exists(norm) || File.Exists(norm)) && !IsReparsePoint(norm))
                    {
                        readOnlyRoots.Add(norm);
                    }
                }
            }

            var denyWritePaths = new List<string>();
            if (config.protectedPaths != null)
            {
                foreach (string rawProt in config.protectedPaths)
                {
                    if (string.IsNullOrWhiteSpace(rawProt)) continue;
                    string norm = NormalizePath(rawProt);
                    if (!(File.Exists(norm) || Directory.Exists(norm)) || IsReparsePoint(norm)) continue;
                    foreach (string root in writableRoots)
                    {
                        if (IsInsideOrEqual(root, norm)) { denyWritePaths.Add(norm); break; }
                    }
                }
            }

            var denyAllPaths = new List<string>();
            if (config.denyAllPaths != null)
            {
                foreach (string rawDeny in config.denyAllPaths)
                {
                    if (string.IsNullOrWhiteSpace(rawDeny)) continue;
                    string norm = NormalizePath(rawDeny);
                    if (!(File.Exists(norm) || Directory.Exists(norm)) || IsReparsePoint(norm)) continue;
                    foreach (string root in writableRoots)
                    {
                        if (IsInsideOrEqual(root, norm)) { denyAllPaths.Add(norm); break; }
                    }
                }
            }

            var skipDuringWriteGrant = new List<string>();
            skipDuringWriteGrant.AddRange(denyWritePaths);
            skipDuringWriteGrant.AddRange(denyAllPaths);

            string profileName = "TunaBot.Confine." + Guid.NewGuid().ToString("N");
            var touchedDirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var touchedFiles = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var protectedDirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var protectedFiles = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            IntPtr appSidPtr = IntPtr.Zero;
            SecurityIdentifier appSid = null;
            var capSidPtrs = new List<IntPtr>();
            IntPtr capArrayPtr = IntPtr.Zero;
            IntPtr secCapPtr = IntPtr.Zero;
            IntPtr attrListPtr = IntPtr.Zero;
            IntPtr hJob = IntPtr.Zero;
            PROCESS_INFORMATION pi = new PROCESS_INFORMATION();

            bool cleanedUp = false;
            Action performCleanup = () =>
            {
                if (cleanedUp) return;
                cleanedUp = true;
                if (pi.hThread != IntPtr.Zero) { CloseHandle(pi.hThread); pi.hThread = IntPtr.Zero; }
                if (pi.hProcess != IntPtr.Zero) { CloseHandle(pi.hProcess); pi.hProcess = IntPtr.Zero; }
                if (hJob != IntPtr.Zero) { CloseHandle(hJob); hJob = IntPtr.Zero; }
                if (attrListPtr != IntPtr.Zero) { DeleteProcThreadAttributeList(attrListPtr); Marshal.FreeHGlobal(attrListPtr); attrListPtr = IntPtr.Zero; }
                if (secCapPtr != IntPtr.Zero) { Marshal.FreeHGlobal(secCapPtr); secCapPtr = IntPtr.Zero; }
                if (capArrayPtr != IntPtr.Zero) { Marshal.FreeHGlobal(capArrayPtr); capArrayPtr = IntPtr.Zero; }
                foreach (IntPtr s in capSidPtrs) { if (s != IntPtr.Zero) LocalFree(s); }
                capSidPtrs.Clear();
                if (appSid != null)
                {
                    foreach (string f in touchedFiles) PurgeSidFromPath(f, appSid, false);
                    foreach (string d in touchedDirs) PurgeSidFromPath(d, appSid, true);
                    foreach (string f in protectedFiles) RestoreInheritance(f, false);
                    foreach (string d in protectedDirs) RestoreInheritance(d, true);
                }
                if (appSidPtr != IntPtr.Zero) { FreeSid(appSidPtr); appSidPtr = IntPtr.Zero; }
                try { DeleteAppContainerProfile(profileName); } catch { }
            };

            ConsoleCtrlDelegate ctrlHandler = (ctrlType) =>
            {
                performCleanup();
                return false;
            };
            SetConsoleCtrlHandler(ctrlHandler, true);

            try
            {
                int hr = CreateAppContainerProfile(profileName, "TunaBot Isolated Workspace", "TunaBot isolated agent run", IntPtr.Zero, 0, out appSidPtr);
                if (hr != 0)
                {
                    hr = DeriveAppContainerSidFromAppContainerName(profileName, out appSidPtr);
                    if (hr != 0) throw new Win32Exception(hr, "CreateAppContainerProfile");
                }
                appSid = new SecurityIdentifier(appSidPtr);

                foreach (string root in writableRoots)
                {
                    GrantTree(root, appSid, FileSystemRights.Modify | FileSystemRights.Synchronize, skipDuringWriteGrant, touchedDirs, touchedFiles);
                }
                foreach (string ro in readOnlyRoots)
                {
                    GrantTree(ro, appSid, FileSystemRights.ReadAndExecute | FileSystemRights.Synchronize, null, touchedDirs, touchedFiles);
                }
                foreach (string prot in denyWritePaths)
                {
                    IsolateSubtree(prot, appSid, true, touchedDirs, touchedFiles, protectedDirs, protectedFiles);
                }
                foreach (string deny in denyAllPaths)
                {
                    IsolateSubtree(deny, appSid, false, touchedDirs, touchedFiles, protectedDirs, protectedFiles);
                }

                int saSize = Marshal.SizeOf(typeof(SID_AND_ATTRIBUTES));
                capArrayPtr = Marshal.AllocHGlobal(saSize * CapabilitySids.Length);
                for (int i = 0; i < CapabilitySids.Length; i++)
                {
                    IntPtr cSid;
                    if (!ConvertStringSidToSidW(CapabilitySids[i], out cSid))
                        throw new Win32Exception(Marshal.GetLastWin32Error(), "ConvertStringSidToSidW");
                    capSidPtrs.Add(cSid);
                    Marshal.StructureToPtr(
                        new SID_AND_ATTRIBUTES { Sid = cSid, Attributes = SE_GROUP_ENABLED },
                        IntPtr.Add(capArrayPtr, i * saSize),
                        false);
                }

                var secCap = new SECURITY_CAPABILITIES
                {
                    AppContainerSid = appSidPtr,
                    Capabilities = capArrayPtr,
                    CapabilityCount = (uint)CapabilitySids.Length,
                    Reserved = 0
                };
                secCapPtr = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(SECURITY_CAPABILITIES)));
                Marshal.StructureToPtr(secCap, secCapPtr, false);

                IntPtr attrSize = IntPtr.Zero;
                InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref attrSize);
                attrListPtr = Marshal.AllocHGlobal(attrSize);
                if (!InitializeProcThreadAttributeList(attrListPtr, 1, 0, ref attrSize))
                    throw new Win32Exception(Marshal.GetLastWin32Error(), "InitializeProcThreadAttributeList");

                if (!UpdateProcThreadAttribute(
                    attrListPtr,
                    0,
                    (IntPtr)PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,
                    secCapPtr,
                    (IntPtr)Marshal.SizeOf(typeof(SECURITY_CAPABILITIES)),
                    IntPtr.Zero,
                    IntPtr.Zero))
                    throw new Win32Exception(Marshal.GetLastWin32Error(), "UpdateProcThreadAttribute");

                hJob = CreateJobObjectW(IntPtr.Zero, null);
                if (hJob == IntPtr.Zero)
                    throw new Win32Exception(Marshal.GetLastWin32Error(), "CreateJobObjectW");

                var jeli = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
                jeli.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                int jeliSize = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
                IntPtr jeliPtr = Marshal.AllocHGlobal(jeliSize);
                try
                {
                    Marshal.StructureToPtr(jeli, jeliPtr, false);
                    if (!SetInformationJobObject(hJob, JobObjectExtendedLimitInformation, jeliPtr, (uint)jeliSize))
                        throw new Win32Exception(Marshal.GetLastWin32Error(), "SetInformationJobObject");
                }
                finally
                {
                    Marshal.FreeHGlobal(jeliPtr);
                }

                var si = new STARTUPINFOEX();
                si.StartupInfo.cb = Marshal.SizeOf(typeof(STARTUPINFOEX));
                si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
                si.StartupInfo.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
                si.StartupInfo.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
                si.StartupInfo.hStdError = GetStdHandle(STD_ERROR_HANDLE);
                si.lpAttributeList = attrListPtr;

                var cmdLine = new StringBuilder();
                cmdLine.Append(QuoteArg(config.command));
                if (config.args != null)
                {
                    foreach (string arg in config.args)
                    {
                        cmdLine.Append(' ');
                        cmdLine.Append(QuoteArg(arg));
                    }
                }

                string workDir = string.IsNullOrWhiteSpace(config.cwd) ? null : NormalizePath(config.cwd);
                uint flags = EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT;
                if (!CreateProcessW(
                    null,
                    cmdLine,
                    IntPtr.Zero,
                    IntPtr.Zero,
                    true,
                    flags,
                    IntPtr.Zero,
                    workDir,
                    ref si,
                    out pi))
                {
                    throw new Win32Exception(Marshal.GetLastWin32Error(), "CreateProcessW");
                }

                if (!AssignProcessToJobObject(hJob, pi.hProcess))
                    throw new Win32Exception(Marshal.GetLastWin32Error(), "AssignProcessToJobObject");

                if (ResumeThread(pi.hThread) == unchecked((uint)-1))
                    throw new Win32Exception(Marshal.GetLastWin32Error(), "ResumeThread");

                WaitForSingleObject(pi.hProcess, INFINITE);
                uint exitCode = 1;
                GetExitCodeProcess(pi.hProcess, out exitCode);
                return unchecked((int)exitCode);
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("TUNABOT_CONFINE_ERROR: " + ex.Message);
                return 125;
            }
            finally
            {
                performCleanup();
                SetConsoleCtrlHandler(ctrlHandler, false);
            }
        }
    }
}
