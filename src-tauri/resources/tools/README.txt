The Windows release workflow verifies the v3.0.2.1 ZIP against the independently
configured NVIDIA_PROFILE_INSPECTOR_V3_0_2_1_SHA256. Missing or incorrect ZIP
pins block release. Only the unique executable and allowlisted runtime files
(Reference.xml, nvidiaProfileInspector.exe.config and any included license) from
those verified bytes are staged here. CI passes the EXE SHA-256 as NPI_EXE_SHA256
at compile time. The original MIT license for v3.0.2.1 is included separately.

Silent import requires that embedded digest and a matching file in the bundled
resources/tools directory. A missing pin, missing file or mismatch disables it.
User tools directories and runtime downloads are unsupported. This check does
not validate Authenticode signatures.

For manual import, export a .nip profile and independently verify the tool from
https://github.com/Orbmu2k/nvidiaProfileInspector/releases/tag/v3.0.2.1
