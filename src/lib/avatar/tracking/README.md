# 本地面捕交接 · 本地模型正式接入

**本副本已接入已批准的官方本地 MediaPipe Tasks Vision 0.10.35 SDK/WASM 与 `face_landmarker.task`（`float16/1`）模型。** 保持纯本地 Worker 推理、默认不开摄像头、不外发、不调用 CDN、不安装新包。音量预览和 OBS 导出仍走原 PNGTuber 路径，未做三库假渲染。

## Neon 接口

- 在直播工坊已有的 `FaceTrackingPanel` 上传入 `onFrame(frame: FaceFrame)`。一个面板持有一个 `FaceTracker`，把最新帧放到共享 ref，Mesh、LivLiv 和专业导出按自己的绘制周期读取。建议 30 fps 绘制，避免为各渲染器重复打开相机或逐帧更新 React 页面。
- `faceFrame.ts` 定义非镜像、本人左右眼、角度单位和视线方向。镜像显示由渲染器处理。`timestampMs` 使用单调时钟，`confidence` 为检测门限通过标记 0/1。无脸时 `valid=false`，继续消费回中数值。停止立即输出中性帧并清除校准。
- 仅点击后加载本地 Worker，模型就绪才申请视频。20 fps 目标采样，最多一帧在途，超过 200 ms 丢弃结果，连续 2 秒无新结果停止。正脸睁眼、嘴部放松时校准。切页卸载、后台、游戏模式及失败均停止，不自动重启。

## 本地资源接入与兼容性说明

- **官方 SDK / WASM**：直接引用已安装的 `@mediapipe/tasks-vision@0.10.35`（`package.json` 既有依赖）通过 Vite `?url&no-inline` 输出带内容散列的本地静态资源（零 CDN、零内联 `data:`）：
  - `vision_bundle.mjs`
  - `wasm/vision_wasm_internal.{js,wasm}`（Classic Worker + SIMD）
  - `wasm/vision_wasm_nosimd_internal.{js,wasm}`（Classic Worker + 无 SIMD 标量回退）
  - `wasm/vision_wasm_module_internal.{js,wasm}`（Module Worker + SIMD）
- **已批准官方模型**：`src/lib/avatar/tracking/vendor/float16/1/face_landmarker.task`（`3,758,596` bytes，SHA256 `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff`）。通过 `import.meta.glob(..., { query: '?url&no-inline' })` 加载；若分发包缺失模型仍 `fail-closed` 保持禁用。
- **Worker classic/module 兼容与失败清理**：
  - `mediapipe.ts` 默认创建 Classic Worker（兼容 SIMD 与 no-SIMD 标量回退），并校验全部资源 URL 与当前页面同源同协议。
  - `landmarker.worker.ts` 运行时通过零参 `importScripts()` 探测 Classic / Module Worker 环境，自动匹配对应的 Vite 散列 WASM 加载器与 `.wasm` 二进制（由 `locateFile` 接管散列文件名）。
  - 初始化或推理失败时，Worker 端先安全关闭并置空 `model`、清理残留 `self.ModuleFactory` / `self.Module` 再回报错误；主线程 `close()` 幂等移除监听器、解绑消息回调并 `worker.terminate()` 释放 WASM 堆。

## 许可与 NOTICE 核对（含缺失记录）

- `@mediapipe/tasks-vision@0.10.35` 的 `package.json` 声明 `"license": "Apache-2.0"`，但**npm 包内缺失独立的 `LICENSE` 与 `NOTICE` 文件**。
- 已批准的 `face_landmarker.task`（`float16/1`）单独文件**未随附 `LICENSE` / `NOTICE` 文本及 WASM/TFLite/Emscripten 上游第三方声明**。
- 上述缺失已在仓库根目录 `THIRD_PARTY_NOTICES.md` 明确登记；正式对外分发含二进制的安装包前，需补齐官方 Apache-2.0 完整许可正文及上游 MediaPipe `NOTICE` / 第三方组件声明。
- [Mesh Avatar Studio 的 mesh-avatar 0.11.1](https://github.com/shinshin86/mesh-avatar-studio/blob/main/packages/runtime/package.json) 仍未引入。

## 验证状态

- Node 24 下已通过面捕测试（`node --test tests/faceTracking*.test.ts`）、`node_modules/.bin/tsc --noEmit`、`npm run build` 及 `dist/assets/` 散列资源字节级 SHA256 完整性校验。
- **真实本地浏览器初始化验证**：当前 macOS 沙箱拦截浏览器可执行文件（Edge/Safari `Operation not permitted`，`safaridriver` `Killed: 9`，且未安装 Chrome/Playwright），**明确标记为未验证，未猜测**。需在非受限浏览器或目标 WebView 离线复核无脸图/合成图初始化、摄像头开关、眨眼左右、转头符号、丢脸回中、切页释放与无外发请求。
