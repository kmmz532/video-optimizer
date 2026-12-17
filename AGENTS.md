# Development guidance

- Keep media processing local, off the UI thread, and avoid full-file reads.
- Prefer standard APIs and established OSS. Pin dependency versions and verify their APIs.
- Never silently discard the primary video or requested primary audio.
- Validate trim boundaries and report unsupported codecs rather than faking success.
- Test settings and real media output; measure encode time, output size and peak memory before claiming performance improvements.
- Keep docs concise. Work on main without force-pushing; preserve unrelated changes.
- Read docs/README.md before changes; prefer established libraries and standard APIs, verify compatibility and licenses, and remove redundant code/docs.
- Use accessible, unobtrusive help chips only for useful non-obvious behavior, constraints or operation guidance. Do not add help to self-explanatory labels or duplicate information. Keep essential state, labels and warnings visible.
- Version the PWA shell whenever public assets change; test offline startup, updates and actual output.
- Keep the uncompressed PWA precache below 128 KiB; large compatibility runtimes must load lazily and persist only by opt-in. Keep app-scoped caches separate.

- Share validation between UI and worker, keep asynchronous lifecycle handling testable, and update current docs rather than accumulating historical notes.
