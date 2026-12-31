// Official Windows 10/11 (build >= 20348) per-process WASAPI loopback capture via
// ActivateAudioInterfaceAsync("VAD\\Process_Loopback", AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK).
// Strictly captures ONLY the verified Apex process tree (INCLUDE_TARGET_PROCESS_TREE).
// NEVER falls back to default render/capture endpoints (no system mix, no microphone).
// Streams short 16 kHz mono 16-bit PCM frames to stdout and discards buffers immediately.
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

public static class ApexProcessLoopback {
    const string VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK = "VAD\\Process_Loopback";
    const uint AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK = 1;
    const uint PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE = 0;
    const ushort VT_BLOB = 65;

    const int AUDCLNT_SHAREMODE_SHARED = 0;
    const uint AUDCLNT_STREAMFLAGS_LOOPBACK = 0x00020000;
    const uint AUDCLNT_STREAMFLAGS_EVENTCALLBACK = 0x00040000;
    const uint AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM = 0x80000000;
    const uint AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY = 0x08000000;
    const uint AUDCLNT_BUFFERFLAGS_SILENT = 0x00000002;
    const uint WAIT_OBJECT_0 = 0x00000000;
    const uint WAIT_TIMEOUT = 0x00000102;
    const int MIN_PROCESS_LOOPBACK_BUILD = 20348;

    [StructLayout(LayoutKind.Sequential)]
    struct AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS {
        public uint TargetProcessId;
        public uint ProcessLoopbackMode;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct AUDIOCLIENT_ACTIVATION_PARAMS {
        public uint ActivationType;
        public AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS ProcessLoopbackParams;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct BLOB {
        public uint cbSize;
        public IntPtr pBlobData;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct PROPVARIANT {
        public ushort vt;
        public ushort wReserved1;
        public ushort wReserved2;
        public ushort wReserved3;
        public BLOB blobVal;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct WAVEFORMATEX {
        public ushort wFormatTag;
        public ushort nChannels;
        public uint nSamplesPerSec;
        public uint nAvgBytesPerSec;
        public ushort nBlockAlign;
        public ushort wBitsPerSample;
        public ushort cbSize;
    }

    [ComImport, Guid("94EA2B94-E9CC-49E0-C0FF-EE64CA8F5B90"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAgileObject {}

    [ComImport, Guid("72A22D78-CDE4-431D-B8CC-843A71199B6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IActivateAudioInterfaceAsyncOperation {
        [PreserveSig]
        int GetActivateResult(out int activateResult, [MarshalAs(UnmanagedType.IUnknown)] out object activatedInterface);
    }

    [ComImport, Guid("41D949AB-9862-444A-80F6-C261334DA5EB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IActivateAudioInterfaceCompletionHandler {
        void ActivateCompleted(IActivateAudioInterfaceAsyncOperation activateOperation);
    }

    [ComImport, Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioClient {
        [PreserveSig] int Initialize(int shareMode, uint streamFlags, long hnsBufferDuration, long hnsPeriodicity, IntPtr pFormat, IntPtr audioSessionGuid);
        [PreserveSig] int GetBufferSize(out uint numBufferFrames);
        [PreserveSig] int GetStreamLatency(out long phnsLatency);
        [PreserveSig] int GetCurrentPadding(out uint numPaddingFrames);
        [PreserveSig] int IsFormatSupported(int shareMode, IntPtr pFormat, out IntPtr ppClosestMatch);
        [PreserveSig] int GetMixFormat(out IntPtr ppDeviceFormat);
        [PreserveSig] int GetDevicePeriod(out long phnsDefaultDevicePeriod, out long phnsMinimumDevicePeriod);
        [PreserveSig] int Start();
        [PreserveSig] int Stop();
        [PreserveSig] int Reset();
        [PreserveSig] int SetEventHandle(IntPtr eventHandle);
        [PreserveSig] int GetService(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
    }

    [ComImport, Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioCaptureClient {
        [PreserveSig] int GetBuffer(out IntPtr ppData, out uint numFramesToRead, out uint dwFlags, out ulong pu64DevicePosition, out ulong pu64QPCPosition);
        [PreserveSig] int ReleaseBuffer(uint numFramesRead);
        [PreserveSig] int GetNextPacketSize(out uint pNumFramesInNextPacket);
    }

    [DllImport("mmdevapi.dll", ExactSpelling = true, PreserveSig = true)]
    static extern int ActivateAudioInterfaceAsync(
        [MarshalAs(UnmanagedType.LPWStr)] string deviceInterfacePath,
        ref Guid riid,
        ref PROPVARIANT activationParams,
        IActivateAudioInterfaceCompletionHandler completionHandler,
        out IActivateAudioInterfaceAsyncOperation activationOperation);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr CreateEvent(IntPtr lpEventAttributes, bool bManualReset, bool bInitialState, string lpName);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr hObject);

    sealed class CompletionHandler : IActivateAudioInterfaceCompletionHandler, IAgileObject {
        public readonly ManualResetEventSlim Done = new ManualResetEventSlim(false);
        public int Hr = unchecked((int)0x80004005);
        public object Interface;

        public void ActivateCompleted(IActivateAudioInterfaceAsyncOperation op) {
            try {
                int getHr = op.GetActivateResult(out Hr, out Interface);
                if (getHr < 0 && Hr >= 0) {
                    Hr = getHr;
                }
            } catch (Exception ex) {
                Hr = Marshal.GetHRForException(ex);
            } finally {
                Done.Set();
            }
        }
    }

    public static bool IsVerifiedApexPid(uint pid) {
        if (pid == 0) return false;
        try {
            using (Process p = Process.GetProcessById((int)pid)) {
                string name = (p.ProcessName ?? string.Empty).ToLowerInvariant();
                return name == "r5apex" || name == "r5apex_dx12";
            }
        } catch {
            return false;
        }
    }

    static bool IsProcessAlive(int pid) {
        if (pid <= 0) return false;
        try {
            using (Process p = Process.GetProcessById(pid)) {
                return !p.HasExited;
            }
        } catch {
            return false;
        }
    }

    public static int Run(uint targetPid, int parentPid, int windowsBuild) {
        if (windowsBuild < MIN_PROCESS_LOOPBACK_BUILD) {
            Console.Error.WriteLine("UNSUPPORTED_WINDOWS_BUILD");
            Console.Error.Flush();
            return 2;
        }
        if (!IsVerifiedApexPid(targetPid)) {
            Console.Error.WriteLine("APEX_PID_UNVERIFIED");
            Console.Error.Flush();
            return 3;
        }

        int stopRequested = 0;
        Thread stdinWatcher = new Thread(() => {
            try {
                string line;
                while ((line = Console.In.ReadLine()) != null) {
                    if (line.Trim().Equals("STOP", StringComparison.OrdinalIgnoreCase)) {
                        Interlocked.Exchange(ref stopRequested, 1);
                        break;
                    }
                }
            } catch {
                // Pipe closed -> stop cleanly.
            } finally {
                Interlocked.Exchange(ref stopRequested, 1);
            }
        });
        stdinWatcher.IsBackground = true;
        stdinWatcher.Start();

        IntPtr blobPtr = IntPtr.Zero;
        IntPtr wfxPtr = IntPtr.Zero;
        IntPtr sampleEvent = IntPtr.Zero;
        IActivateAudioInterfaceAsyncOperation asyncOp = null;
        IAudioClient audioClient = null;
        IAudioCaptureClient captureClient = null;
        bool started = false;

        try {
            var actParams = new AUDIOCLIENT_ACTIVATION_PARAMS {
                ActivationType = AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
                ProcessLoopbackParams = new AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS {
                    TargetProcessId = targetPid,
                    ProcessLoopbackMode = PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE,
                }
            };
            int paramSize = Marshal.SizeOf(typeof(AUDIOCLIENT_ACTIVATION_PARAMS));
            blobPtr = Marshal.AllocHGlobal(paramSize);
            Marshal.StructureToPtr(actParams, blobPtr, false);

            var prop = new PROPVARIANT {
                vt = VT_BLOB,
                blobVal = new BLOB {
                    cbSize = (uint)paramSize,
                    pBlobData = blobPtr,
                }
            };

            Guid iidAudioClient = typeof(IAudioClient).GUID;
            var handler = new CompletionHandler();
            int hr = ActivateAudioInterfaceAsync(
                VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
                ref iidAudioClient,
                ref prop,
                handler,
                out asyncOp);
            if (hr < 0) {
                Console.Error.WriteLine("ACTIVATE_ASYNC_FAILED:0x" + hr.ToString("X8"));
                Console.Error.Flush();
                return 4;
            }
            if (!handler.Done.Wait(5000)) {
                Console.Error.WriteLine("ACTIVATE_TIMEOUT");
                Console.Error.Flush();
                return 5;
            }
            if (handler.Hr < 0 || handler.Interface == null) {
                Console.Error.WriteLine("ACTIVATE_RESULT_FAILED:0x" + handler.Hr.ToString("X8"));
                Console.Error.Flush();
                return 6;
            }

            audioClient = (IAudioClient)handler.Interface;
            var wfx = new WAVEFORMATEX {
                wFormatTag = 1, // WAVE_FORMAT_PCM
                nChannels = 1,
                nSamplesPerSec = 16000,
                wBitsPerSample = 16,
                nBlockAlign = 2,
                nAvgBytesPerSec = 32000,
                cbSize = 0,
            };
            wfxPtr = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(WAVEFORMATEX)));
            Marshal.StructureToPtr(wfx, wfxPtr, false);

            uint flags = AUDCLNT_STREAMFLAGS_LOOPBACK
                | AUDCLNT_STREAMFLAGS_EVENTCALLBACK
                | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
                | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
            // 200 ms shared-mode buffer duration (in 100-ns units).
            hr = audioClient.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 2000000, 0, wfxPtr, IntPtr.Zero);
            if (hr < 0) {
                Console.Error.WriteLine("AUDIOCLIENT_INIT_FAILED:0x" + hr.ToString("X8"));
                Console.Error.Flush();
                return 7;
            }

            sampleEvent = CreateEvent(IntPtr.Zero, false, false, null);
            if (sampleEvent == IntPtr.Zero) {
                Console.Error.WriteLine("CREATE_EVENT_FAILED");
                Console.Error.Flush();
                return 8;
            }
            hr = audioClient.SetEventHandle(sampleEvent);
            if (hr < 0) {
                Console.Error.WriteLine("SET_EVENT_FAILED:0x" + hr.ToString("X8"));
                Console.Error.Flush();
                return 9;
            }

            Guid iidCapture = typeof(IAudioCaptureClient).GUID;
            object rawCapture;
            hr = audioClient.GetService(ref iidCapture, out rawCapture);
            if (hr < 0 || rawCapture == null) {
                Console.Error.WriteLine("GET_CAPTURE_CLIENT_FAILED:0x" + hr.ToString("X8"));
                Console.Error.Flush();
                return 10;
            }
            captureClient = (IAudioCaptureClient)rawCapture;

            hr = audioClient.Start();
            if (hr < 0) {
                Console.Error.WriteLine("AUDIOCLIENT_START_FAILED:0x" + hr.ToString("X8"));
                Console.Error.Flush();
                return 11;
            }
            started = true;

            Console.Out.WriteLine("READY:16000:1:16");
            Console.Out.Flush();

            var clock = Stopwatch.StartNew();
            long lastWatchdogMs = 0;
            byte[] scratch = new byte[16000 * 2];
            int exitCode = 0;

            while (Interlocked.CompareExchange(ref stopRequested, 0, 0) == 0) {
                uint wait = WaitForSingleObject(sampleEvent, 100);
                long nowMs = clock.ElapsedMilliseconds;
                if (nowMs - lastWatchdogMs >= 500) {
                    lastWatchdogMs = nowMs;
                    if (!IsVerifiedApexPid(targetPid)) {
                        Console.Error.WriteLine("APEX_PROCESS_EXITED");
                        Console.Error.Flush();
                        exitCode = 16;
                        break;
                    }
                    if (parentPid > 0 && !IsProcessAlive(parentPid)) {
                        break;
                    }
                }
                if (wait != WAIT_OBJECT_0 && wait != WAIT_TIMEOUT) {
                    Console.Error.WriteLine("WAIT_EVENT_FAILED:" + wait);
                    Console.Error.Flush();
                    exitCode = 12;
                    break;
                }

                uint packetFrames;
                while (Interlocked.CompareExchange(ref stopRequested, 0, 0) == 0) {
                    int phr = captureClient.GetNextPacketSize(out packetFrames);
                    if (phr < 0) {
                        Console.Error.WriteLine("GET_NEXT_PACKET_FAILED:0x" + phr.ToString("X8"));
                        Console.Error.Flush();
                        exitCode = 13;
                        Interlocked.Exchange(ref stopRequested, 1);
                        break;
                    }
                    if (packetFrames == 0) {
                        break;
                    }
                    IntPtr dataPtr;
                    uint numFrames;
                    uint bufFlags;
                    ulong devPos;
                    ulong qpcPos;
                    int ghr = captureClient.GetBuffer(out dataPtr, out numFrames, out bufFlags, out devPos, out qpcPos);
                    if (ghr < 0) {
                        Console.Error.WriteLine("GET_BUFFER_FAILED:0x" + ghr.ToString("X8"));
                        Console.Error.Flush();
                        exitCode = 14;
                        Interlocked.Exchange(ref stopRequested, 1);
                        break;
                    }
                    int rhr = 0;
                    try {
                        int byteCount = (int)(numFrames * 2);
                        if (byteCount > 0) {
                            if (byteCount > scratch.Length) {
                                scratch = new byte[byteCount];
                            }
                            if ((bufFlags & AUDCLNT_BUFFERFLAGS_SILENT) != 0 || dataPtr == IntPtr.Zero) {
                                Array.Clear(scratch, 0, byteCount);
                            } else {
                                Marshal.Copy(dataPtr, scratch, 0, byteCount);
                            }
                            string b64 = Convert.ToBase64String(scratch, 0, byteCount);
                            Console.Out.WriteLine("PCM:" + clock.ElapsedMilliseconds + ":" + b64);
                            Console.Out.Flush();
                        }
                    } finally {
                        rhr = captureClient.ReleaseBuffer(numFrames);
                    }
                    if (rhr < 0) {
                        Console.Error.WriteLine("RELEASE_BUFFER_FAILED:0x" + rhr.ToString("X8"));
                        Console.Error.Flush();
                        exitCode = 15;
                        Interlocked.Exchange(ref stopRequested, 1);
                        break;
                    }
                }
            }
            return exitCode;
        } catch (Exception ex) {
            int exHr = Marshal.GetHRForException(ex);
            Console.Error.WriteLine("AUDIO_LOOP_EXCEPTION:0x" + exHr.ToString("X8") + ":" + ex.Message);
            Console.Error.Flush();
            return 17;
        } finally {
            if (started && audioClient != null) {
                try { audioClient.Stop(); } catch {}
            }
            if (captureClient != null) {
                try { Marshal.FinalReleaseComObject(captureClient); } catch {}
            }
            if (audioClient != null) {
                try { Marshal.FinalReleaseComObject(audioClient); } catch {}
            }
            if (asyncOp != null) {
                try { Marshal.FinalReleaseComObject(asyncOp); } catch {}
            }
            if (sampleEvent != IntPtr.Zero) {
                CloseHandle(sampleEvent);
            }
            if (wfxPtr != IntPtr.Zero) {
                Marshal.FreeHGlobal(wfxPtr);
            }
            if (blobPtr != IntPtr.Zero) {
                Marshal.FreeHGlobal(blobPtr);
            }
        }
    }
}
