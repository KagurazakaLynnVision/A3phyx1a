// Windows PowerShell 5.1 / .NET Framework, C# 5. Keep this file ASCII for stdin.
// Only standard MCCS luminance and contrast are eligible. Never infer a VCP
// code from a picture preset, feature value list or another monitor.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Management;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace M10s {
    public sealed class Control {
        public int code;
        public uint current, max;
        public uint? original;
        public bool backupError, pending;
    }

    public sealed class Snapshot {
        public string device;
        public bool identified;
        public List<Control> controls = new List<Control>();
    }

    internal static class Rules {
        internal static bool Allowed(int code) { return code == 0x10 || code == 0x12; }

        internal static bool Valid(uint current, uint max) {
            return max > 0 && max <= 65535 && current <= max;
        }

        // MC_SET_PARAMETER (1) alone does not establish continuity.
        internal static Control Verified(int code, uint type, uint current, uint max) {
            if (!Allowed(code) || type != 1 || !Valid(current, max)) return null;
            return new Control { code = code, current = current, max = max };
        }

        // Return the first index after a balanced group. Depth is bounded by
        // the length of the capabilities buffer, not the call stack.
        static int Skip(string s, int i) {
            int depth = 0;
            for (; i < s.Length; i++) {
                if (s[i] == '(') depth++;
                if (s[i] == ')' && --depth == 0) return i + 1;
            }
            throw new InvalidDataException("CAPABILITIES");
        }

        static void Space(string s, ref int i) {
            while (i < s.Length && Char.IsWhiteSpace(s[i])) i++;
        }

        internal static HashSet<int> Parse(string raw) {
            string s = raw.Trim();
            if (s.StartsWith("(")) {
                if (Skip(s, 0) != s.Length) throw new InvalidDataException("CAPABILITIES");
                s = s.Substring(1, s.Length - 2);
            }
            string body = null;
            for (int i = 0; i < s.Length;) {
                Space(s, ref i);
                int start = i;
                while (i < s.Length && s[i] != '(' && s[i] != ')') i++;
                if (start == s.Length) break;
                if (i == s.Length || s[i] != '(') throw new InvalidDataException("CAPABILITIES");
                string name = s.Substring(start, i - start).Trim();
                int end = Skip(s, i);
                if (String.Equals(name, "vcp", StringComparison.OrdinalIgnoreCase)) {
                    if (body != null) throw new InvalidDataException("CAPABILITIES");
                    body = s.Substring(i + 1, end - i - 2);
                }
                i = end;
            }
            if (body == null) throw new InvalidDataException("CAPABILITIES");
            var seen = new HashSet<int>();
            var result = new HashSet<int>();
            for (int i = 0; i < body.Length;) {
                Space(body, ref i);
                if (i == body.Length) break;
                int code;
                if (i + 2 > body.Length || !Uri.IsHexDigit(body[i]) || !Uri.IsHexDigit(body[i + 1])
                    || !Int32.TryParse(body.Substring(i, 2), NumberStyles.HexNumber,
                        CultureInfo.InvariantCulture, out code) || !seen.Add(code))
                    throw new InvalidDataException("CAPABILITIES");
                i += 2;
                if (i < body.Length && !Char.IsWhiteSpace(body[i]) && body[i] != '(')
                    throw new InvalidDataException("CAPABILITIES");
                Space(body, ref i);
                if (i < body.Length && body[i] == '(') i = Skip(body, i);
                else if (Allowed(code)) result.Add(code);
            }
            return result;
        }

        internal static string Hash(string value) {
            using (var sha = SHA256.Create())
                return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(value))).Replace("-", "");
        }
    }

    // A v1 .bak (including legacy files) is committed. Publish the same flushed
    // record as .pending first. A killed worker leaves it there until a decision.
    internal sealed class Originals {
        readonly string directory, key;
        internal Originals(string directory, string key) {
            this.directory = directory;
            this.key = key;
        }

        string Name(int code) {
            if (!Rules.Allowed(code) || !Regex.IsMatch(key, @"\A[A-F0-9]{64}\z"))
                throw new InvalidDataException("IDENTITY");
            return Path.Combine(directory, key + "-" + code.ToString("X2") + ".bak");
        }

        string Record(Control c) {
            string data = String.Format(CultureInfo.InvariantCulture, "v1|{0}|{1}|{2}|{3}",
                key, c.code, c.max, c.current);
            return data + "|" + Rules.Hash(data);
        }

        uint? ReadFile(Control c, string name) {
            string text;
            try {
                using (var f = File.OpenRead(name)) {
                    if (f.Length > 256) throw new InvalidDataException();
                    using (var r = new StreamReader(f, Encoding.ASCII, false)) text = r.ReadToEnd();
                }
            } catch (FileNotFoundException) { return null; }
              catch (DirectoryNotFoundException) { return null; }
            string[] p = text.Split('|');
            uint value;
            if (p.Length != 6 || !UInt32.TryParse(p[4], out value) || !Rules.Valid(value, c.max)
                || text != Record(new Control { code = c.code, max = c.max, current = value }))
                throw new InvalidDataException("BACKUP");
            return value;
        }

        internal uint? Load(Control c, out bool pending) {
            string path = Name(c.code);
            uint? saved = ReadFile(c, path);
            uint? staged = ReadFile(c, path + ".pending");
            pending = staged.HasValue;
            if (pending && saved.HasValue) throw new InvalidDataException("BACKUP");
            return saved ?? staged;
        }

        internal void Verify(Control c, uint? original, bool pending) {
            bool staged;
            if (Load(c, out staged) != original || staged != pending)
                throw new InvalidDataException("BACKUP");
        }

        internal void Stage(Control c) {
            if (!Rules.Valid(c.current, c.max)) throw new InvalidDataException("RANGE");
            Verify(c, null, false);
            string path = Name(c.code) + ".pending";
            Directory.CreateDirectory(directory);
            string tmp = path + "." + Guid.NewGuid().ToString("N");
            try {
                byte[] bytes = Encoding.ASCII.GetBytes(Record(c));
                using (var f = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                    f.Write(bytes, 0, bytes.Length);
                    f.Flush(true);
                }
                File.Move(tmp, path);
            } finally { File.Delete(tmp); }
            Verify(c, c.current, true);
        }

        internal void Resolve(Control c, uint original, bool keep) {
            Verify(c, original, true);
            string path = Name(c.code);
            if (keep) File.Move(path + ".pending", path);
            else File.Delete(path + ".pending");
            c.original = Load(c, out c.pending);
            if (c.pending || c.original != (keep ? (uint?)original : null))
                throw new InvalidDataException("BACKUP");
        }
    }

    internal interface IPanel {
        void Check();
        HashSet<int> Capabilities();
        Control Read(int code);
        bool Set(int code, uint value);
    }

    public static class Worker {
        static Control Confirm(IPanel panel, int code, uint max) {
            panel.Check();
            // The same code can now describe an enumerated feature. The VCP
            // reply's MC_SET_PARAMETER type alone cannot distinguish it.
            if (!panel.Capabilities().Contains(code)) throw new InvalidOperationException("UNSUPPORTED");
            Control live = panel.Read(code);
            panel.Check();
            if (live == null || live.code != code || live.max != max || !Rules.Valid(live.current, max))
                throw new InvalidOperationException("STALE");
            return live;
        }

        static bool Write(IPanel panel, int code, uint max, uint value, uint previous) {
            bool sent = false;
            try { sent = panel.Set(code, value); }
            catch (Exception) { /* The driver may have applied a failed call. */ }
            Control read = Confirm(panel, code, max);
            // A third value is evidence of another writer, even if it later changes back.
            if (read.current != value && read.current != previous)
                throw new InvalidOperationException("RECOVERY");
            return sent && read.current == value;
        }

        internal static uint Change(IPanel panel, Originals originals, Control c, string action,
                                    uint expected, uint max, uint value, int expectedOriginal) {
            bool decision = action == "keep" || action == "discard";
            if (originals == null || !Rules.Allowed(c.code) || c.backupError
                || (!decision && action != "apply" && action != "restore")
                || !Rules.Valid(expected, max) || c.max != max || c.current != expected)
                throw new InvalidOperationException("STALE");
            int saved = c.original.HasValue ? (int)c.original.Value : -1;
            if (c.pending != decision || saved != expectedOriginal || saved > max
                || (saved == -1 && action != "apply"))
                throw new InvalidOperationException("BACKUP");
            if (action == "restore") value = c.original.Value;
            if (!Rules.Valid(value, max)) throw new InvalidOperationException("RANGE");
            if (!decision && value == expected) return expected;
            bool created = !c.original.HasValue;
            if (created) {
                try { originals.Stage(c); }
                catch (Exception) { throw new InvalidOperationException("BACKUP"); }
            }
            try {
                if (Confirm(panel, c.code, max).current != expected) throw new InvalidOperationException("STALE");
            } catch {
                if (created) {
                    try { originals.Resolve(c, expected, false); }
                    catch (Exception) { throw new InvalidOperationException("BACKUP"); }
                }
                throw;
            }
            // Confirm can block. Recheck the file after it, immediately before Set.
            try {
                if (decision) {
                    originals.Resolve(c, c.original.Value, action == "keep");
                    return expected;
                }
                originals.Verify(c, c.original ?? expected, created);
            } catch (Exception) { throw new InvalidOperationException("BACKUP"); }

            // Only verified success commits a new baseline. Even failed driver
            // calls may take effect, so preserve pending on every other exit.
            bool success = false, reverted = false;
            try {
                success = Write(panel, c.code, max, value, expected);
                if (!success) {
                    Control now = Confirm(panel, c.code, max);
                    originals.Verify(c, c.original ?? expected, created);
                    reverted = now.current == expected
                        || (now.current == value && Write(panel, c.code, max, expected, value));
                }
            } catch (Exception) { }
            if (!success) throw new InvalidOperationException(reverted ? "REVERTED" : "RECOVERY");
            try {
                if (created) originals.Resolve(c, expected, true);
                else originals.Verify(c, c.original, false);
            } catch (Exception) { throw new InvalidOperationException("RECOVERY"); }
            return value;
        }

        public static Snapshot Probe() { return Run("probe", "", 0, 0, 0, 0, -1); }

        public static Snapshot Run(string action, string device, int code, uint current, uint max, uint value,
                                   int expectedOriginal) {
            using (var gate = new Mutex(false, @"Global\ApexStudio.SonyM10s.Ddc")) {
                try {
                    if (!gate.WaitOne(0)) throw new InvalidOperationException("BUSY");
                } catch (AbandonedMutexException) { /* Previous process exited. Reprobe from scratch. */ }
                try {
                    using (var panel = new Panel()) {
                        bool probe = action == "probe";
                        if (!probe && (action != "apply" && action != "restore" && action != "keep" && action != "discard"
                            || panel.Device != device || panel.Key == null || !Rules.Allowed(code)))
                            throw new InvalidOperationException("IDENTITY");
                        var state = new Snapshot { device = panel.Device, identified = panel.Key != null };
                        var store = panel.Key == null ? null : new Originals(Path.Combine(
                            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                            "ApexStudio", "MonitorDDC"), panel.Key);
                        var features = panel.Capabilities();
                        foreach (int feature in new int[] { 0x10, 0x12 }) {
                            if (!features.Contains(feature)) continue;
                            Control c = panel.Read(feature);
                            if (c == null) continue;
                            if (store != null) {
                                try { c.original = store.Load(c, out c.pending); }
                                catch (Exception) { c.pending = false; c.backupError = true; }
                            }
                            state.controls.Add(c);
                        }
                        panel.Check();
                        if (!probe) {
                            Control c = state.controls.Find(x => x.code == code);
                            if (c == null) throw new InvalidOperationException("UNSUPPORTED");
                            c.current = Change(panel, store, c, action, current, max, value, expectedOriginal);
                        }
                        return state;
                    }
                } finally { gate.ReleaseMutex(); }
            }
        }
    }

    internal sealed class Target {
        internal IntPtr monitor;
        internal string instance, key;

        internal static string Instance(string path) {
            const string prefix = @"\\?\DISPLAY#";
            if (path == null || !path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return "";
            int end = path.IndexOf("#{", StringComparison.Ordinal);
            if (end < prefix.Length) return "";
            return path.Substring(4, end - 4).Replace('#', '\\').ToUpperInvariant();
        }

        internal static bool Model(string instance, string name) {
            return instance.StartsWith(@"DISPLAY\SNY07EE\", StringComparison.Ordinal)
                && name == "SDM27Q10S*10";
        }

        static string Edid(object value) {
            var bytes = value as ushort[];
            if (bytes == null) return "";
            var text = new StringBuilder();
            foreach (ushort c in bytes) {
                if (c == 0) break;
                if (c > 127) return "";
                text.Append((char)c);
            }
            return text.ToString().Trim();
        }

        static Target Active() {
            Target result = null;
            using (var query = new ManagementObjectSearcher(@"root\wmi",
                "SELECT Active,InstanceName,UserFriendlyName,SerialNumberID FROM WmiMonitorID WHERE Active=TRUE"))
            using (var rows = query.Get()) {
                foreach (ManagementObject row in rows) using (row) {
                    string id = Regex.Replace(((string)row["InstanceName"]).ToUpperInvariant(), @"_\d+$", "");
                    if (!id.StartsWith(@"DISPLAY\SNY07EE\", StringComparison.Ordinal)) continue;
                    if (result != null) throw new InvalidOperationException("AMBIGUOUS");
                    if (!Model(id, Edid(row["UserFriendlyName"]))) throw new InvalidOperationException("IDENTITY");
                    string serial = Edid(row["SerialNumberID"]).ToUpperInvariant();
                    result = new Target { instance = id };
                    if (Regex.IsMatch(serial, @"\A[A-Z0-9-]{4,32}\z")
                        && !Regex.IsMatch(serial, @"^(0+|F+|-+|UNKNOWN|NONE|DEFAULT|123456789|SERIALNUMBER)$"))
                        result.key = Rules.Hash("SNY07EE|SDM27Q10S*10|" + serial);
                }
            }
            if (result == null) throw new InvalidOperationException("ABSENT");
            return result;
        }

        internal static Target Find() {
            Target target = Active();
            var monitors = new List<IntPtr>();
            if (!Native.EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero,
                delegate(IntPtr h, IntPtr dc, IntPtr rect, IntPtr data) {
                    monitors.Add(h);
                    return true;
                }, IntPtr.Zero)) throw new InvalidOperationException("TOPOLOGY");
            // A clone can be hidden behind a single GDI name. Require one
            // active display path per independent source and per HMONITOR.
            Native.CheckPaths(monitors.Count);
            foreach (IntPtr h in monitors) {
                Native.Info info = new Native.Info();
                info.size = Marshal.SizeOf(info);
                if (!Native.GetMonitorInfoW(h, ref info)) throw new InvalidOperationException("TOPOLOGY");
                int active = 0;
                bool match = false;
                for (uint i = 0; ; i++) {
                    Native.Device d = new Native.Device();
                    d.size = Marshal.SizeOf(d);
                    // EDD_GET_DEVICE_INTERFACE_NAME yields the PnP instance, not the adapter ID.
                    if (!Native.EnumDisplayDevicesW(info.name, i, ref d, 1)) break;
                    if ((d.flags & 1) == 0) continue; // DISPLAY_DEVICE_ACTIVE
                    active++;
                    string id = Instance(d.id);
                    if (id == target.instance) match = true;
                    else if (id.StartsWith(@"DISPLAY\SNY07EE\", StringComparison.Ordinal))
                        throw new InvalidOperationException("AMBIGUOUS");
                }
                if (!match) continue;
                if (active != 1 || target.monitor != IntPtr.Zero) throw new InvalidOperationException("AMBIGUOUS");
                target.monitor = h;
            }
            if (target.monitor == IntPtr.Zero) throw new InvalidOperationException("TOPOLOGY");
            return target;
        }
    }

    internal sealed class Panel : IPanel, IDisposable {
        readonly Target target;
        IntPtr handle;
        internal string Key { get { return target.key; } }
        internal string Device { get { return Rules.Hash(target.instance + "|" + Key); } }

        void OnePhysical() {
            uint count;
            if (!Native.GetNumberOfPhysicalMonitorsFromHMONITOR(target.monitor, out count) || count != 1)
                throw new InvalidOperationException("TOPOLOGY");
        }

        internal Panel() {
            target = Target.Find();
            OnePhysical();
            Native.Physical item;
            if (!Native.GetPhysicalMonitorsFromHMONITOR(target.monitor, 1, out item)
                || item.handle == IntPtr.Zero) throw new InvalidOperationException("TOPOLOGY");
            handle = item.handle;
            try { Check(); } catch { Dispose(); throw; }
        }

        public HashSet<int> Capabilities() {
            uint length;
            if (!Native.GetCapabilitiesStringLength(handle, out length) || length < 2 || length > 65536)
                throw new InvalidOperationException("CAPABILITIES");
            var buffer = new byte[length];
            if (!Native.CapabilitiesRequestAndCapabilitiesReply(handle, buffer, length))
                throw new InvalidOperationException("CAPABILITIES");
            int end = Array.IndexOf(buffer, (byte)0);
            if (end <= 0) throw new InvalidOperationException("CAPABILITIES");
            return Rules.Parse(Encoding.ASCII.GetString(buffer, 0, end));
        }

        public void Check() {
            Target live = Target.Find();
            if (target.monitor != live.monitor || target.instance != live.instance || Key != live.key)
                throw new InvalidOperationException("IDENTITY");
            OnePhysical();
        }

        public Control Read(int code) {
            if (!Rules.Allowed(code)) return null;
            uint type, current, max;
            if (!Native.GetVCPFeatureAndVCPFeatureReply(handle, (byte)code, out type, out current, out max))
                return null;
            return Rules.Verified(code, type, current, max);
        }

        public bool Set(int code, uint value) {
            if (!Rules.Allowed(code) || value > 65535)
                throw new InvalidOperationException("UNSUPPORTED");
            try { return Native.SetVCPFeature(handle, (byte)code, value); }
            finally { Thread.Sleep(100); } // Let the panel settle before readback.
        }

        public void Dispose() {
            if (handle != IntPtr.Zero) {
                Native.DestroyPhysicalMonitor(handle);
                handle = IntPtr.Zero;
            }
        }
    }

    internal static class Native {
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        internal struct Info {
            public int size, x1, y1, x2, y2, wx1, wy1, wx2, wy2, flags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string name;
        }
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        internal struct Device {
            public int size;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string name;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string description;
            public int flags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string id;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string key;
        }
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        internal struct Physical {
            public IntPtr handle;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string description;
        }

        // Only DISPLAYCONFIG_PATH_SOURCE_INFO.adapterId (LUID) and id are consumed.
        [StructLayout(LayoutKind.Sequential, Size = 72)]
        internal struct DisplayPath { public uint low, high, source; }
        [StructLayout(LayoutKind.Sequential, Size = 64)]
        internal struct Mode { public uint type; }

        internal static void CheckPaths(int count) {
            const uint active = 2;
            uint paths, modes;
            if (GetDisplayConfigBufferSizes(active, out paths, out modes) != 0 || paths == 0
                || paths > 256 || modes == 0 || modes > 1024) throw new InvalidOperationException("TOPOLOGY");
            var list = new DisplayPath[paths];
            var data = new Mode[modes];
            if (QueryDisplayConfig(active, ref paths, list, ref modes, data, IntPtr.Zero) != 0 || paths != count)
                throw new InvalidOperationException("TOPOLOGY");
            var sources = new HashSet<string>();
            for (int i = 0; i < paths; i++)
                if (!sources.Add(list[i].low + "|" + list[i].high + "|" + list[i].source))
                    throw new InvalidOperationException("AMBIGUOUS");
        }

        internal delegate bool Callback(IntPtr monitor, IntPtr dc, IntPtr rect, IntPtr data);
        [DllImport("user32.dll")] internal static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, Callback callback, IntPtr data);
        [DllImport("user32.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
        internal static extern bool GetMonitorInfoW(IntPtr h, ref Info info);
        [DllImport("user32.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
        internal static extern bool EnumDisplayDevicesW(string name, uint index, ref Device device, uint flags);
        [DllImport("user32.dll")] static extern int GetDisplayConfigBufferSizes(uint flags, out uint paths, out uint modes);
        [DllImport("user32.dll")] static extern int QueryDisplayConfig(uint flags, ref uint paths,
            [Out] DisplayPath[] list, ref uint modes, [Out] Mode[] data, IntPtr topology);
        [DllImport("dxva2.dll")] internal static extern bool GetNumberOfPhysicalMonitorsFromHMONITOR(IntPtr h, out uint count);
        [DllImport("dxva2.dll")] internal static extern bool GetPhysicalMonitorsFromHMONITOR(IntPtr h, uint count, out Physical item);
        [DllImport("dxva2.dll")] internal static extern bool DestroyPhysicalMonitor(IntPtr h);
        [DllImport("dxva2.dll")] internal static extern bool GetCapabilitiesStringLength(IntPtr h, out uint length);
        [DllImport("dxva2.dll")] internal static extern bool CapabilitiesRequestAndCapabilitiesReply(IntPtr h, [Out] byte[] data, uint length);
        [DllImport("dxva2.dll")] internal static extern bool GetVCPFeatureAndVCPFeatureReply(IntPtr h, byte code, out uint type, out uint current, out uint max);
        [DllImport("dxva2.dll")] internal static extern bool SetVCPFeature(IntPtr h, byte code, uint value);
    }
}
