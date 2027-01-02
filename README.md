# Mantis · Object finder

[Web app](https://mantis-blush.vercel.app)

Choose an object, type a request such as “find my bottle”, or speak in English or Hindi. Allow camera access and pan slowly. Mantis checks multiple frames before announcing a direction. Brief cues, vibration, high contrast, larger text and visible directions are available in settings.

The detector recognizes supported categories, including bottles, phones and cats. It cannot distinguish your particular belongings, measure distance or guarantee a clear path. Poor lighting, reflections and small objects can cause misses or false positives. Use it for finding objects, never for navigation.

## How it works

- Web runs the bundled YOLOv8n COCO model with ONNX Runtime in a worker. Choose GPU processing on compatible browsers or use the CPU path. Select **Save for offline use** while connected and wait for confirmation before disconnecting.
- Android bundles the interface and model, uses CameraX for preview and analysis, and runs inference with native ONNX Runtime. It uses system speech services. Voice availability varies by device and installed language packs.
- Camera inference runs on the device. Speech recognition may send audio to your browser or system speech provider. Typing and category selection work without microphone permission. History, location notes and optional reference photos are stored locally. Clearing app or site data removes them. A saved observation is not a live location.

## Web development

Use a recent Node.js LTS release. Run `npm ci`, then `npm run dev` and open http://127.0.0.1:4173. Restart after source changes. Other devices need HTTPS for camera access.

`npm test` checks query parsing, tracking, directions and frame geometry. `npm run build` produces the static site in `dist/`. Vercel settings are in vercel.json. Serve .mjs as JavaScript and .wasm as application/wasm.

## Android builds

Install npm dependencies first. Set JAVA_HOME to JDK 17 and ANDROID_HOME to an Android SDK with platform 35 and build tools 35.0.0. From the repository root run `android\gradlew.bat -p android assembleDebug` or `./android/gradlew -p android assembleDebug`. The minimum Android API is 26.

On Windows use `.\android\release.ps1` to build and verify a signed release. Only for a new signing identity, use `.\android\release.ps1 -CreateKey` once. The keystore and Windows account-protected password live under `~/.android/mantis-signing`. Securely back up the key and password separately before changing machines. Never commit them. Updates require the same signing identity. APKs are under `android/app/build/outputs/apk/`.

## Device checks before distribution

Try the same supported objects under daylight and low light, then test multiple instances, loss and reacquisition. Compare **Show timing** on the same device after warm-up. Check rotation, pause and resume, permission denial, offline startup, speech interruption and TalkBack focus order. Frame processing time alone does not measure end-to-end guidance latency.

The project uses the existing YOLOv8n COCO weights, Microsoft ONNX Runtime and Manrope. Runtime and font license files are included in the web build. Review the applicable model license before redistribution.
