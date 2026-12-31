// Offline only. Compile together with src-tauri/src/monitor_ddc.cs using C# 5.
namespace M10s {
    using System;
    using System.Collections.Generic;
    using System.IO;
    using System.Runtime.InteropServices;

    public static class Offline {
        public static void Main() {
            string dir = Path.Combine(Path.GetTempPath(), "M10s-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(dir);
            try {
                Test(dir);
                BeforeWrite(dir);
                SwappedBackup(dir);
                Interrupted(dir);
                Recovery(dir);
            } finally { Directory.Delete(dir, true); }
            Console.WriteLine("M10S offline tests passed");
        }

        static void Assert(bool ok) {
            if (!ok) throw new Exception("M10S assertion failed");
        }

        static void Fails(string reason, Action operation) {
            try { operation(); }
            catch (Exception e) { if (e.Message == reason) return; throw; }
            throw new Exception("Expected " + reason);
        }

        static Control Probe(Originals store, Control c) {
            c.original = store.Load(c, out c.pending);
            return c;
        }

        static uint? Saved(Originals store, Control c) {
            bool pending;
            return store.Load(c, out pending);
        }

        sealed class Fake : IPanel {
            internal uint level = 40, type = 1;
            internal uint? firstLevel;
            internal int writes;
            internal string caps = "vcp(10 12)";
            internal bool disconnected, reject, failRead;
            internal Action beforeSet;
            internal Action<Fake> afterRead;

            public void Check() {
                if (disconnected) throw new Exception("IDENTITY");
            }

            public HashSet<int> Capabilities() {
                return Rules.Parse(caps);
            }

            public Control Read(int code) {
                if (failRead && writes > 0) return null;
                Control result = Rules.Verified(code, type, level, 100);
                if (afterRead != null) afterRead(this);
                return result;
            }

            public bool Set(int code, uint value) {
                if (beforeSet != null) beforeSet();
                writes++;
                level = writes == 1 ? (firstLevel ?? value) : value;
                return !reject || writes > 1;
            }
        }

        static void Test(string dir) {
            Assert(Rules.Parse("(prot(monitor)cmds(10 12)vcp(02 14(01 10 12) 60(10 (12))))").Count == 0);
            Assert(Rules.Parse("(model(x)vcp(10 12 14(01 02) 16 18 60(10 12))mccs_ver(2.2))")
                .SetEquals(new int[] { 16, 18 }));
            Assert(Rules.Parse("VCP(10 (00 01) 12 14(10))").SetEquals(new int[] { 18 }));
            foreach (string s in new string[] { "vcp(10 12", "(vcp(10)))", "vcp(10 10)", "vcp(1012)",
                "vcp(10) vcp(12)", "vcp(1G 12)", "cmds(10 12)", "vcp(12()10(00)" })
                Fails("CAPABILITIES", () => Rules.Parse(s));
            string id = Target.Instance(@"\\?\DISPLAY#SNY07EE#5&42&0&UID88#{deadbeef}");
            Assert(id == @"DISPLAY\SNY07EE\5&42&0&UID88");
            Assert(Target.Model(id, "SDM27Q10S*10"));
            Assert(!Target.Model(id, "SDM27Q10S*11"));
            Assert(!Target.Model(id.Replace("07EE", "07EF"), "SDM27Q10S*10"));
            Assert(Target.Instance(@"MONITOR\SNY07EE\UID88") == "");
            Assert(!Rules.Valid(0, 0) && !Rules.Valid(101, 100) && !Rules.Valid(1, 65536));
            Assert(Rules.Verified(16, 0, 50, 100) == null && Rules.Verified(20, 1, 50, 100) == null);
            Assert(Rules.Verified(18, 1, 0, 255).max == 255);
            Assert(Marshal.SizeOf(typeof(Native.DisplayPath)) == 72 && Marshal.SizeOf(typeof(Native.Mode)) == 64);

            var store = new Originals(dir, Rules.Hash("fake"));
            var panel = new Fake();
            Control c = panel.Read(16);
            Fails("STALE", () => Worker.Change(panel, store, c, "apply", 41, 100, 80, -1));
            Fails("STALE", () => Worker.Change(panel, store, c, "apply", 40, 200, 80, -1));
            Fails("STALE", () => Worker.Change(panel, store, new Control { code = 20 }, "apply", 40, 100, 80, -1));
            Fails("STALE", () => Worker.Change(panel, null, c, "apply", 40, 100, 80, -1));
            Fails("RANGE", () => Worker.Change(panel, store, c, "apply", 40, 100, 101, -1));
            Fails("BACKUP", () => Worker.Change(panel, store, c, "restore", 40, 100, 0, -1));
            Assert(panel.writes == 0 && !Saved(store, c).HasValue);

            panel.beforeSet = () => Assert(Saved(store, c) == 40);
            Assert(Worker.Change(panel, store, c, "apply", 40, 100, 80, -1) == 80);
            c = Probe(store, panel.Read(16));
            Assert(!Saved(new Originals(dir, Rules.Hash("another")), c).HasValue);
            Assert(!Saved(store, panel.Read(18)).HasValue);
            Assert(Worker.Change(panel, store, c, "apply", 80, 100, 0, 40) == 0);
            c = panel.Read(16);
            c.original = Saved(store, c);
            Assert(c.original == 40);
            Assert(Worker.Change(panel, store, c, "restore", 0, 100, 0, 40) == 40);
            Assert(panel.writes == 3 && panel.level == 40 && Saved(store, c) == 40);

            var restore = new Fake { level = 60, reject = true };
            c = restore.Read(16);
            c.original = Saved(store, c);
            Fails("REVERTED", () => Worker.Change(restore, store, c, "restore", 60, 100, 0, 40));
            Assert(restore.writes == 2 && restore.level == 60 && Saved(store, c) == 40);
            restore.firstLevel = 45;
            restore.writes = 0;
            Fails("RECOVERY", () => Worker.Change(restore, store, c, "restore", 60, 100, 0, 40));
            Assert(restore.writes == 1 && restore.level == 45 && Saved(store, c) == 40);
            var stale = new Fake { level = 50 };
            c = Probe(store, panel.Read(16));
            Fails("STALE", () => Worker.Change(stale, store, c, "apply", 40, 100, 60, 40));
            Assert(stale.writes == 0 && Saved(store, c) == 40);
            string file = Path.Combine(dir, Rules.Hash("fake") + "-10.bak");
            File.WriteAllText(file, "damaged");
            Fails("BACKUP", () => Worker.Change(panel, store, c, "apply", 40, 100, 70, 40));
            Assert(File.ReadAllText(file) == "damaged" && panel.writes == 3);
        }

        static void BeforeWrite(string dir) {
            var store = new Originals(dir, Rules.Hash("preflight"));
            var panel = new Fake { level = 30 };
            Control c = panel.Read(16);
            panel.level = 45;
            Fails("STALE", () => Worker.Change(panel, store, c, "apply", 30, 100, 60, -1));
            Assert(panel.writes == 0 && !Saved(store, c).HasValue && !c.original.HasValue);
            panel.level = 30;
            panel.caps = "vcp(10(00 01) 12)";
            Fails("UNSUPPORTED", () => Worker.Change(panel, store, c, "apply", 30, 100, 60, -1));
            Assert(panel.writes == 0 && !Saved(store, c).HasValue);
            panel.caps = "vcp(10 12)";
            panel.type = 0;
            Fails("STALE", () => Worker.Change(panel, store, c, "apply", 30, 100, 60, -1));
            Assert(panel.writes == 0 && !Saved(store, c).HasValue);
            panel.type = 1;
            panel.afterRead = p => {
                Assert(Saved(store, c) == 30);
                p.disconnected = true;
            };
            Fails("IDENTITY", () => Worker.Change(panel, store, c, "apply", 30, 100, 60, -1));
            Assert(panel.writes == 0 && !Saved(store, c).HasValue);

            // An existing record must survive even if its value equals expected.
            store.Stage(c);
            store.Resolve(c, 30, true);
            panel.disconnected = false;
            Fails("IDENTITY", () => Worker.Change(panel, store, c, "apply", 30, 100, 60, 30));
            Assert(panel.writes == 0 && Saved(store, c) == 30);
            panel = new Fake { level = 60, caps = "vcp(10(00 01) 12)" };
            c = panel.Read(16);
            c.original = Saved(store, c);
            Fails("UNSUPPORTED", () => Worker.Change(panel, store, c, "restore", 60, 100, 0, 30));
            Assert(panel.writes == 0 && Saved(store, c) == 30);
        }

        static void SwappedBackup(string dir) {
            string key = Rules.Hash("legacy");
            string file = Path.Combine(dir, key + "-10.bak");
            Action<int> legacy = n => {
                string data = "v1|" + key + "|16|100|" + n;
                File.WriteAllText(file, data + "|" + Rules.Hash(data));
            };
            var store = new Originals(dir, key);
            var panel = new Fake { level = 75 };
            legacy(40);
            Control shown = Probe(store, panel.Read(16));
            Assert(shown.original == 40 && !shown.pending);
            legacy(20);
            Control fresh = Probe(store, panel.Read(16));
            Assert(fresh.original == 20);
            Fails("BACKUP", () => Worker.Change(panel, store, fresh, "restore", 75, 100, 0, 40));
            Fails("BACKUP", () => Worker.Change(panel, store, fresh, "apply", 75, 100, 60, 40));
            Fails("BACKUP", () => Worker.Change(panel, store, fresh, "apply", 75, 100, 60, -1));
            File.Delete(file);
            Fails("BACKUP", () => Worker.Change(panel, store, Probe(store, panel.Read(16)), "apply", 75, 100, 60, 40));
            Assert(!File.Exists(file));
            // Swap during the last hardware check, after the worker read the file.
            panel.afterRead = p => legacy(20);
            legacy(40);
            Fails("BACKUP", () => Worker.Change(panel, store, shown, "restore", 75, 100, 0, 40));
            legacy(40);
            Fails("BACKUP", () => Worker.Change(panel, store, shown, "apply", 75, 100, 60, 40));
            Assert(panel.writes == 0 && panel.level == 75 && Saved(store, shown) == 20);
            panel.afterRead = null;
            Assert(Worker.Change(panel, store, fresh, "restore", 75, 100, 0, 20) == 20);
        }

        static void Interrupted(string dir) {
            string key = Rules.Hash("interrupted");
            var panel = new Fake { level = 30 };
            // Durable state at termination, before Confirm or inside Set.
            new Originals(dir, key).Stage(panel.Read(16));
            panel.level = 45;
            var store = new Originals(dir, key);
            Control c = Probe(store, panel.Read(16));
            Assert(c.pending && c.original == 30);
            Fails("BACKUP", () => Worker.Change(panel, store, c, "apply", 45, 100, 60, -1));
            Fails("BACKUP", () => Worker.Change(panel, store, c, "apply", 45, 100, 60, 30));
            Fails("BACKUP", () => Worker.Change(panel, store, c, "restore", 45, 100, 0, 30));
            Fails("BACKUP", () => Worker.Change(panel, store, c, "discard", 45, 100, 0, 20));
            panel.level = 50;
            Fails("STALE", () => Worker.Change(panel, store, c, "discard", 45, 100, 0, 30));
            Assert(panel.writes == 0 && Probe(store, panel.Read(16)).pending && Saved(store, c) == 30);
            panel.level = 45;
            string file = Path.Combine(dir, key + "-10.bak");
            string pending = file + ".pending";
            string record = File.ReadAllText(pending);
            File.Copy(pending, file);
            Fails("BACKUP", () => Worker.Change(panel, store, c, "keep", 45, 100, 0, 30));
            Assert(File.ReadAllText(file) == record && File.ReadAllText(pending) == record);
            File.Delete(file);
            string other = "v1|" + key + "|16|100|20";
            panel.afterRead = p => File.WriteAllText(pending, other + "|" + Rules.Hash(other));
            Fails("BACKUP", () => Worker.Change(panel, store, c, "discard", 45, 100, 0, 30));
            Assert(Saved(store, c) == 20 && !File.Exists(file));
            panel.afterRead = null;
            File.WriteAllText(pending, record);
            Assert(Worker.Change(panel, store, c, "discard", 45, 100, 0, 30) == 45);
            Assert(panel.writes == 0 && !c.pending && c.original == null);
            Assert(Worker.Change(panel, store, c, "apply", 45, 100, 60, -1) == 60);
            c = Probe(store, panel.Read(16));
            Assert(!c.pending && c.original == 45);
            Fails("BACKUP", () => Worker.Change(panel, store, c, "discard", 60, 100, 0, 45));

            // A driver write succeeded but readback never completed.
            panel = new Fake { level = 30, failRead = true };
            store = new Originals(dir, Rules.Hash("in-flight"));
            c = panel.Read(16);
            Fails("RECOVERY", () => Worker.Change(panel, store, c, "apply", 30, 100, 60, -1));
            panel.failRead = false;
            c = Probe(store, panel.Read(16));
            Assert(c.pending && c.original == 30 && c.current == 60);
            Assert(Worker.Change(panel, store, c, "keep", 60, 100, 0, 30) == 60);
            Assert(panel.writes == 1 && !c.pending && c.original == 30);
            Assert(Worker.Change(panel, store, c, "restore", 60, 100, 0, 30) == 30);
            Assert(panel.writes == 2 && panel.level == 30);
        }

        static void Recovery(string dir) {
            var store = new Originals(dir, Rules.Hash("recovery"));
            var osd = new Fake { level = 30, firstLevel = 45 };
            Control c = osd.Read(16);
            Fails("RECOVERY", () => Worker.Change(osd, store, c, "apply", 30, 100, 60, -1));
            Assert(osd.writes == 1 && osd.level == 45 && Saved(store, c) == 30);

            c = Probe(store, osd.Read(16));
            Assert(c.pending);
            Worker.Change(osd, store, c, "keep", 45, 100, 0, 30);
            c = Probe(store, new Fake { level = 30 }.Read(16));

            // The driver reports failure but the first readback sees our 60.
            // Change the panel between that readback and the rollback check.
            foreach (Action<Fake> change in new Action<Fake>[] {
                p => p.level = 45, p => p.caps = "vcp(10(00 01) 12)", p => p.type = 0
            }) {
                var panel = new Fake { level = 30, reject = true };
                panel.afterRead = p => { if (p.writes == 1) change(p); };
                Fails("RECOVERY", () => Worker.Change(panel, store, c, "apply", 30, 100, 60, 30));
                Assert(panel.writes == 1 && Saved(store, c) == 30);
            }
            var rejected = new Fake { level = 30, reject = true };
            Fails("REVERTED", () => Worker.Change(rejected, store, c, "apply", 30, 100, 60, 30));
            Assert(rejected.writes == 2 && rejected.level == 30);
            var unchanged = new Fake { level = 30, firstLevel = 30 };
            Fails("REVERTED", () => Worker.Change(unchanged, store, c, "apply", 30, 100, 60, 30));
            Assert(unchanged.writes == 1 && unchanged.level == 30);
            var lost = new Fake { level = 30, failRead = true };
            Fails("RECOVERY", () => Worker.Change(lost, store, c, "apply", 30, 100, 60, 30));
            Assert(lost.writes == 1 && Saved(store, c) == 30);

            var swapped = new Fake { level = 30, reject = true };
            int readsAfterWrite = 0;
            swapped.afterRead = p => {
                if (p.writes == 1 && ++readsAfterWrite == 2) p.disconnected = true;
            };
            Fails("RECOVERY", () => Worker.Change(swapped, store, c, "apply", 30, 100, 60, 30));
            Assert(swapped.disconnected && swapped.writes == 1 && swapped.level == 60);

            // Disconnect during the final successful read, including rollback.
            foreach (int last in new int[] { 1, 2 }) {
                var panel = new Fake { level = 30, reject = last == 2 };
                panel.afterRead = p => { if (p.writes == last) p.disconnected = true; };
                Fails("RECOVERY", () => Worker.Change(panel, store, c, "apply", 30, 100, 60, 30));
                Assert(panel.disconnected && panel.writes == last && Saved(store, c) == 30);
            }
        }
    }
}
