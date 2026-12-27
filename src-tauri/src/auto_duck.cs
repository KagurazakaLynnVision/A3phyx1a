// Windows SDK audiopolicy.h / audioclient.h. Only the managed RCWs live in PowerShell.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;

public sealed class ApexSession {
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    class Enumerator {}
    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator {
        void EnumAudioEndpoints(int flow, int mask, out IMMDeviceCollection list);
    }
    [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceCollection {
        void GetCount(out uint count);
        void Item(uint index, out IMMDevice device);
    }
    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice {
        void Activate(ref Guid iid, int context, IntPtr args, out IAudioSessionManager2 manager);
    }
    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionManager2 {
        void GetAudioSessionControl(IntPtr id, uint flags, out IntPtr control);
        void GetSimpleAudioVolume(IntPtr id, uint flags, out IntPtr volume);
        void GetSessionEnumerator(out IAudioSessionEnumerator sessions);
    }
    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionEnumerator {
        void GetCount(out int count);
        void GetSession(int index, [MarshalAs(UnmanagedType.IUnknown)] out object session);
    }
    [ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionControl2 {
        void GetState(out int state);
        void GetDisplayName(out IntPtr name);
        void SetDisplayName(IntPtr name, IntPtr context);
        void GetIconPath(out IntPtr path);
        void SetIconPath(IntPtr path, IntPtr context);
        void GetGroupingParam(out Guid group);
        void SetGroupingParam(ref Guid group, IntPtr context);
        void RegisterAudioSessionNotification(IntPtr sink);
        void UnregisterAudioSessionNotification(IntPtr sink);
        void GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
        void GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
        [PreserveSig] int GetProcessId(out uint pid);
    }
    [ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ISimpleAudioVolume {
        void SetMasterVolume(float level, IntPtr context);
        void GetMasterVolume(out float level);
        void SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, IntPtr context);
        void GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }

    public uint Pid;
    public string Instance;
    public float Level;
    public bool Muted;
    ISimpleAudioVolume volume;
    IAudioSessionControl2 control;

    public static bool IsApex(uint pid) {
        try {
            using (Process p = Process.GetProcessById((int)pid))
                return p.ProcessName.StartsWith("r5apex", StringComparison.OrdinalIgnoreCase);
        } catch (ArgumentException) { return false; }
          catch (InvalidOperationException) { return false; }
          catch (System.ComponentModel.Win32Exception) { return false; }
    }

    public static List<ApexSession> Find(bool restore) {
        var result = new List<ApexSession>();
        IMMDeviceCollection devices;
        ((IMMDeviceEnumerator)new Enumerator()).EnumAudioEndpoints(0, 1, out devices);
        uint n;
        devices.GetCount(out n);
        for (uint i = 0; i < n; i++) {
            IMMDevice device;
            devices.Item(i, out device);
            Guid iid = typeof(IAudioSessionManager2).GUID;
            IAudioSessionManager2 manager;
            device.Activate(ref iid, 23, IntPtr.Zero, out manager);
            IAudioSessionEnumerator sessions;
            manager.GetSessionEnumerator(out sessions);
            int count;
            sessions.GetCount(out count);
            for (int j = 0; j < count; j++) {
                object raw;
                sessions.GetSession(j, out raw);
                var s = new ApexSession();
                s.control = (IAudioSessionControl2)raw;
                // S_FALSE / AUDCLNT_S_NO_SINGLE_PROCESS: never change shared sessions.
                if (s.control.GetProcessId(out s.Pid) != 0 || s.Pid == 0) continue;
                if (!IsApex(s.Pid)) continue;
                s.control.GetSessionInstanceIdentifier(out s.Instance);
                if (String.IsNullOrEmpty(s.Instance)) continue;
                s.volume = (ISimpleAudioVolume)raw;
                s.volume.GetMute(out s.Muted);
                if (s.Muted && !restore) continue;
                s.volume.GetMasterVolume(out s.Level);
                result.Add(s);
            }
        }
        return result;
    }

    public void Apply(float level) {
        uint current;
        if (control.GetProcessId(out current) != 0 || current != Pid || !IsApex(Pid))
            throw new InvalidOperationException("Apex session changed");
        WriteLevel(level);
    }

    // Use the original RCW even after process exit. Never look up a replacement PID.
    public void Restore(float level) { WriteLevel(level); }

    // Never change mute, including if the user manually mutes during a knock.
    void WriteLevel(float level) {
        if (!(level >= 0 && level <= 1)) throw new ArgumentOutOfRangeException("level");
        volume.SetMasterVolume(level, IntPtr.Zero);
    }

    public static MemoryStream Chime(bool down) {
        const int rate = 16000, samples = 1920;
        var stream = new MemoryStream();
        var w = new BinaryWriter(stream);
        w.Write(0x46464952); w.Write(36 + 2 * samples); w.Write(0x45564157);
        w.Write(0x20746D66); w.Write(16); w.Write((short)1); w.Write((short)1);
        w.Write(rate); w.Write(rate * 2); w.Write((short)2); w.Write((short)16);
        w.Write(0x61746164); w.Write(2 * samples);
        for (int i = 0; i < samples; i++) {
            int t = i % (samples / 2);
            double hz = ((i < samples / 2) == down) ? 880 : 550;
            double envelope = Math.Sin(Math.PI * t / (samples / 2));
            w.Write((short)(3800 * envelope * Math.Sin(2 * Math.PI * hz * t / rate)));
        }
        w.Flush();
        stream.Position = 0;
        return stream;
    }
}
