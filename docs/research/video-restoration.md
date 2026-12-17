# Video restoration research and evaluation

## Implemented baseline

The optional FFmpeg.wasm path composes temporal/spatial denoising (hqdn3d), Lanczos upscaling, unsharp masking and color/brightness correction. See [FFmpeg filter documentation](https://ffmpeg.org/ffmpeg-filters.html). This is conventional signal processing, not AI or recovery of ground truth. Noise removal can destroy fine texture; sharpening may amplify ringing; scaling cannot reconstruct missing detail. Measure before choosing default strength. The runtime is lazy and the existing opt-in offline cache is shared with legacy conversion.

## Learned approaches to evaluate

- [Real-ESRGAN, Wang et al., ICCVW 2021](https://arxiv.org/abs/2107.10833): practical blind image restoration trained on synthetic degradations. Framewise inference is a plausible prototype; generated details can be inaccurate and inconsistent over time. Start with a small 2x model, not a large 4x model by default.
- [BasicVSR++, Chan et al., CVPR 2022](https://arxiv.org/abs/2104.13371): temporal propagation/alignment uses information across frames. Better suited to temporal consistency than independent image restoration, but operator compatibility, recurrent state and memory need investigation.
- [FastDVDnet, Tassano et al., CVPR 2020](https://arxiv.org/abs/1907.01361): multi-frame video denoising without explicit optical flow. Evaluate temporal windows and scene cuts rather than assuming a single-frame denoiser is equivalent.
- [ONNX Runtime Web](https://onnxruntime.ai/docs/tutorials/web/) and [WebGPU EP](https://onnxruntime.ai/docs/tutorials/web/ep-webgpu.html): candidate runtime for opt-in on-device neural processing. WebGPU supports a subset of operators; check actual exported model and device, not merely navigator.gpu. WASM fallback can be much slower. Pin and verify licenses of runtime, model weights and export; make runtime/model sizes explicit and cache independently only by opt-in.

## Acceptance criteria

Compare restoration with Lanczos and conventional filters on synthetic downsample/blur/noise/compression fixtures and licensed real video, with different content and motion. Use paired ground-truth SSIM/PSNR when available; assess perceived details, ringing, color shifts and temporal flicker separately. Record actual file sizes, encode/inference times, peak memory and mobile/WebGPU capability. Do not compare only metrics against the degraded input. Allow a short representative preview before a long render. Preserve timing, primary audio, cancellation, local processing and the 128 KiB shell budget. Never silently use an AI model or upload source footage. No learned model has been integrated yet.

## Native fast path

WebGL 2 spatial edge-aware smoothing, four-neighbor sharpening and color correction in one pass with linear texture sampling, using [Mediabunny processing](https://mediabunny.dev/api/ConversionVideoOptions). This is not HQDN3D (no temporal history) or Lanczos. SwiftShader CI validates function rather than hardware speed. Compare output quality, latency and memory on actual devices; hardware encoding is a browser preference, not guaranteed.

## Audio and detail preservation

Full-range automatic restoration prioritizes audio packet copy; test with ffprobe packet payload hashes, not just codec names. When transcode is necessary, the automatic fallback budget is 192–256 kbps. GPU 2x scaling now uses nine bilinear samples implementing separable Catmull-Rom interpolation at source resolution (not a pre-upscaled frame), bounded sharpening and a higher automatic video bitrate. These are conservative conventional enhancements, not AI reconstruction. Compare texture, ringing, source-relative metrics and latency on diverse clips.

### Stair-step artifacts

The optional GPU anti-aliasing filter uses diagonal luminance gradients to estimate the edge tangent and averages nearby samples along it, blending only near diagonal edges. This is a lightweight spatial heuristic, not deblocking, deinterlacing, or learned super-resolution. Synthetic staircase tests check intermediate levels and flat-region preservation. Real already-upscaled/compressed footage requires visual comparison; stronger smoothing can soften detail. Avoid combining strong sharpening with strong anti-aliasing by default.

Already-upscaled stair steps may span multiple source pixels. The revised GPU filter combines a near gradient and a wider diagonal gradient, increases the strong radius to 4.5 pixels, and mixes a small cross-edge contribution to smooth steps rather than merely sharpening them. Auto enables mild denoising and anti-aliasing; stronger smoothing is opt-in. No real-video perceptual gain is claimed without matched-frame comparison.

### Previously enlarged material

[MIT Foundations of Computer Vision: resampling](https://visionbook.mit.edu/upsamplig_downsampling_2.html) describes antialias filtering before downsampling. [fmtconv inverse kernels](https://amusementclub.github.io/fmtconv/doc/fmtconv.html) require the original sampling kernel and accurate grid. Our reconstruction option is deliberately simpler: downsample with Canvas high-quality smoothing, then reconstruct with the existing GPU cubic kernel. User-specified intermediate grid; no claim of exact original resolution, inverse kernel or AI restoration. Test a nearest-neighbor-enlarged staircase and output dimensions, then compare matched real frames for blur/ringing.
