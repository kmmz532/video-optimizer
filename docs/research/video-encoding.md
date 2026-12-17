# Video encoding research and benchmark plan

Reviewed 2026-12-16. Distinguish research findings from browser-specific hypotheses. Published encoder results are not transferable speedup guarantees.

## Evidence

- Laude et al., [A Comprehensive Video Codec Comparison](https://www.cambridge.org/core/journals/apsipa-transactions-on-signal-and-information-processing/article/comprehensive-video-codec-comparison/C1BEFBC1983E06BE4D67B239AC0F26A4), 2019: compare rate-distortion and encoder time jointly, at matched configurations. No universal fastest/best codec.
- [Evaluation of Hardware-based Video Encoders on Modern GPUs for UHD Live-Streaming](https://waseda.elsevierpure.com/en/publications/evaluation-of-hardware-based-video-encoders-on-modern-gpus-for-uh/), 2024: hardware generation and implementation matter; evaluate speed, power, PSNR, SSIM and VMAF.
- [Content adaptive spatial–temporal rescaling for video coding optimization](https://www.sciencedirect.com/science/article/pii/S0957417424013496), 2024: content characteristics influence suitable resolution and frame rate; fixed presets are only heuristics.
- [Low-complexity content-aware encoding optimization of batch video](https://www.sciencedirect.com/science/article/abs/pii/S1047320324002517), 2024: low-cost content features can inform encoding parameters. Do not adopt trained models or exhaustive encoding by default; interactive latency matters.
- [Per-title and per-segment CRF estimation using DNNs for quality-based video coding](https://doi.org/10.1016/j.eswa.2023.120289), 2023: evidence for content-dependent rate/quality prediction, not a direct browser bitrate estimator.
- [RFC 9559: Matroska Media Container Format Specification](https://www.rfc-editor.org/rfc/rfc9559), 2024: container overhead depends on muxing layout. Distinguish container from codec. Do not infer compression ratio from extensions.
- [W3C WebCodecs](https://www.w3.org/TR/webcodecs/): hardware acceleration preferences are hints; startup latency and steady-state throughput differ. [MDN usage guide](https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API/Using_the_WebCodecs_API): release frames promptly, avoid unnecessary copies and unbounded queues.

## Decisions and experiments

1. Retain native Mediabunny/WebCodecs as the normal path, FFmpeg.wasm for compatibility. Retain worker reuse and bounded input/output strategies. Do not require cross-origin isolation for the normal path.
2. Test hardware preference only where supported by the pinned library; compare auto vs prefer-hardware on actual devices, including startup, throughput and quality. No forced acceleration.
3. Preserve stream-copy option for eligible cuts; compare packet copy vs full transcode, checking exact boundaries, timestamps, audio and metadata.
4. Evaluate bitrate estimate with bounded sample features (motion, spatial complexity) and optional short trial encodes. Prefer a single final encode; compare estimate error and extra time before introducing sampling. Do not assume 4% mux overhead for every container; measure actual packet totals vs file size.
5. Compare codecs at matched perceptual quality, not simply equal bitrates. Measure VMAF/SSIM/PSNR externally with FFmpeg where available. For container comparisons remux identical streams rather than re-encoding. Validate decoder support separately.
6. Corpus: static screen recordings, high-motion game footage, camera footage, animation, vertical clips, low-bitrate inputs and long files. Cross browser: Chromium/Firefox/Safari, desktop and mobile. Repeat cold and warm runs, report median and variation, elapsed time, encoded FPS, real-time factor, bytes, estimate error, peak memory and output validity. Avoid identifying user media; use licensed fixtures. Record encoder/library versions, settings, actual output codec and device.

No comparative speedup or quality improvement is established by these references alone. Current CI fixtures establish correctness, not general throughput. Measure before making performance claims.

Implemented: validated hardware preference hint (default automatic), native initialization timing and size-estimate logging; FFmpeg accurate input seeking before decode. These are testable changes, not measured speedup claims. PWA shell and compatibility cache are budgeted independently; no heavy library is loaded on installation.

## Reproducible diagnostic

The checks workflow runs on main pushes and can be triggered manually (workflow_dispatch) to generate the static-bars and moving-pattern fixtures and collect two runs per codec/acceleration combination. VP8 and VP9 are compared at the same 0.5 Mbps budget, native dimensions and FPS. The report records actual codec validation, initialization and encoding times, real-time factor, estimated vs actual bytes, and FFmpeg SSIM. Unsupported non-default acceleration preferences are recorded as errors. SSIM may be null if the local FFmpeg comparison fails. These are synthetic fixtures in headless Chromium, not evidence of hardware use, representative perceptual quality, or cross-device speedup. For local runs, use the same fixture commands and `node tests/benchmark.mjs OUTPUT_DIR SOURCE...` with Playwright installed and the site served on port 8765. No benchmark assets or tooling are precached.

Identical-settings output reuse avoids redundant compression and makes the existing result's actual size available without sampling. Do not extrapolate measured bytes to different settings. This is a deterministic optimization, not content-adaptive encoding. The benchmark warms the worker with a different-container conversion before each measured trial to avoid measuring cached-result reuse.

Source-aware automatic quality now uses source bits/pixel/frame as a cheap rate-density heuristic, preserving resolution and avoiding an explicit FPS transform. This is distinct from motion/spatial complexity estimation; the 70–92% budget is a conservative policy choice, not a research-derived optimum. Evaluate with SSIM and matched-quality benchmarks before changing the curve. No full scan or sample re-encode is required.

### Observed diagnostic (run 49768532961)

Headless Chromium, 640×360, 4 s, 0.5 Mbps, two trials: moving fixture VP8 mean 148.5 ms, VP9 256.65 ms (VP8 about 42% less encoding time, but 252458 vs 210486 output bytes); static fixture VP8 96.9 ms, VP9 96.45 ms (essentially equal), with VP9 substantially smaller. Explicit prefer-hardware VP8 failed on the runner. These observations justify an optional speed-first codec preference, not changing the default or promising device-independent speedups. Audio packet-copy eligibility is restricted to full-range automatic-rate jobs with a compatible codec and sampled audio rate at most 80% of its budget. Sampling is not a strict size guarantee. Do not use real-time frame-dropping encoder modes for offline compression.

## Additional research direction

- Jangda et al., [Not So Fast: Analyzing the Performance of WebAssembly vs. Native Code](https://www.usenix.org/conference/atc19/presentation/jangda), 2019: avoid extrapolating general-purpose WASM benchmarks to current codecs; retain WebCodecs and measure actual workloads.
- Menon et al., [Green Video Complexity Analysis for Efficient Encoding in Adaptive Video Streaming](https://arxiv.org/abs/2304.12384), 2023: low-pass DCT and SIMD for complexity analysis. A low-resolution spatial gradient proxy on preexisting storyboard frames is a candidate diagnostic, not VCA. Widely spaced thumbnails cannot measure motion reliably. Compare with adjacent-frame samples, current bitrate-density baseline and optional trial encoding, including analysis latency and memory. Keep the default rate curve until matched-quality results justify a change.
- See [interaction research](ui.md) for preview and progress work. No new codec runtime, learned model or trial encoding is introduced.

## Automatic-quality experiment and regression review

- [ITU-T P.910 (2023 edition)](https://www.itu.int/epublications/publication/itu-t-p-910-2023-10-subjective-video-quality-assessment-methods-for-multimedia-applications) describes spatial/temporal information for selecting diverse scenes. Our diagnostic uses normalized mean absolute luminance gradients and adjacent-frame differences on 96×54 images, not the standard SI/TI calculation. Three windows of four frames are sampled; analysis time includes FFmpeg startup and seeking. The 2026 edition is available separately; we cite the accessible 2023 text for the definitions.
- Herglotz et al., [The Bjøntegaard Bible](https://doi.org/10.1109/TIP.2023.3346695), 2024: compare actual rate/distortion curves and inspect their differences; metrics and interpolation can change conclusions. Three diagnostic configurations do not establish BD-rate or matched perceptual quality. [Netflix per-title encoding](https://netflixtechblog.com/per-title-encode-optimization-7e99442b62a2) is engineering precedent, not a transferable optimal rule.
- Compare baseline automatic quality, an experimental multiplier (0.85–1.00, based on maximum sampled gradient/difference) and a 0.80 multiplier control. All use the same rate-budget logic, source dimensions/FPS, output extension, auto codec and automatic audio policy. Report actual video/audio packet bytes, actual codec, estimated size error, SSIM, PSNR, analysis/encoding times and unsupported/infeasible cases. Fixtures: static, moving, moving with Opus, moving with AAC in MP4. SSIM/PSNR are full-reference proxies, not subjective guarantees; assess VMAF and licensed diverse real clips separately. Keep the production rate curve until evidence supports changing it. Do not add full-video trial encodes or FFmpeg to the normal browser path.
- Regression review: runs 49768532961, 49770164883 and 49772272933 yielded identical fixed-rate silent VP8/VP9 output sizes and SSIM. This does not cover automatic rates or audio; the new quality experiment addresses those gaps. Console diagnostics now include effective rate mode, bitrate, audio rate, source audio estimate and duration without logging file names or media bytes. The default automatic preset's requested audio rate is at most the sampled source rate, so its 80%-headroom audio-copy eligibility condition ordinarily cannot be met. Manual quality presets with automatic rates may qualify; do not infer actual packet copy solely from eligibility.

### First automatic-quality comparison (run 49774211593)

| Fixture | Baseline bytes / SSIM / PSNR | Content candidate bytes / SSIM / PSNR | 80%-rate bytes / SSIM / PSNR |
| --- | --- | --- | --- |
| Motion WebM | 328350 / .980165 / 38.275682 | 305715 / .977914 / 37.776475 | 278095 / .975418 / 37.17452 |
| Motion WebM+audio | 386767 / .980583 / 38.414937 | 359643 / .978810 / 37.96654 | 327383 / .975092 / 37.121489 |
| Motion MP4+audio | 490690 / .988957 / 41.349078 | 443433 / .986409 / 40.341409 | 392215 / .983282 / 39.269142 |

[CI run](https://github.com/kmmz532/video-compressor/actions/runs/49774211593). Static fixture was infeasible under the previous 100 kbps minimum. Candidate output was smaller but all three measured quality scores decreased; no claim of improved rate-distortion efficiency. Keep the default curve and reduce the native policy floor to 8 kbps to permit evaluation of already-small inputs (compatibility stays at 100 kbps). Verify actual output, including whether encoding increases file size; the UI reports that case rather than implying successful size reduction. The floor is an application policy, not a universal supported bitrate. The next benchmark uses this same policy and records the static result or unsupported case. No production frame analysis yet.
