# Stability implementation and local verification

The integrated implementation is in `feat/stability-rollout`. Git history and the pull request record its publication status; the measurements below describe local validation. The original room database was opened read-only for backup; edits in the real-data probe affected only its separate SQLite copy.

## Delivered behavior

- History work uses real task boundaries, background scheduling where available, approximately 2 ms merge/sort slices and a 250 ms scheduling fallback. Preparation builds detached indexes, journals concurrent inserts and checks page/window generations before publication. The public command-map identity is retained.
- IndexedDB stores only new history blocks. Block data and the durable cursor advance in one transaction. Budgets are 32 MiB per page and 128 MiB per room-instance/user scope. Cache failures retain only a valid durable prefix.
- `page-history-flow-v1` uses one outstanding block, processing/persistence ACK credit, cancellation, duplicate handling and retry on gaps. Blocks target 32 commands/64 KiB; an existing single large command is indivisible. Historical snapshot reading, filtering and sorting run off the room actor with bounded history slots.
- History credit has its own bounded gateway rate budget. It cannot consume live-edit tokens. Both legacy and credit streams have a 1 ms minimum inter-block pause, below the independent control budget. This fixes the 30-second stalled-credit retries found with default production limits.
- APG output is a transactional 1–8-operation batch, one persisted room sequence and one replay event. Pending output is persisted/retried as a batch, and rejected members are rolled back together. Create/replace state crosses the render-worker bridge as one batch; painting waits for batch completion.
- APG supports verified archived PNG/JPEG/WebP images and semantic components with bounded data, native fallbacks and explicit version upgrades. Image/component replay and undo require no plugin execution. New scene capabilities are negotiated and persisted as room requirements. See [apg/future-work.md](apg/future-work.md) for supported limits and rollout compatibility.
- Member join/leave notices reuse one notification ID. Online count and the member list still update for every event, without mounting one new toast per member.
- Independent managed test steps continue after failures; failed dependencies are explicitly skipped. Failure cleanup preserves the primary error. The quick-gate CLI now imports its TypeScript dependency correctly across the ESM/CommonJS boundary.
- Dense-scene join checks wait for loading completion and fonts, retain observer/reference/diff screenshots and bounded browser/WS diagnostics on failure, and classify visual disagreement as correctness failure.

## Real room 123123

The read-only backup contains 28,511 operations and 27,221,267 UTF-8 payload bytes. Page 0 has 23,691 hidden historical records to backfill. The probe uses public admission/WebSocket/UI paths, draws during transfer, waits for the public history-complete notification and compares a fresh client's canvas.

Before isolating ACK credit, default gateway write limits rejected credits. Two attempts stalled for 30 seconds; a third completed. A live edit changed the snapshot version, requiring a fresh transfer on one retry. Raw received records included duplicates; they must not be presented as unique history.

After the fix, one attempt received 741 blocks and exactly 23,691 unique records in **3.52 s**, with no retry. Trusted pointer-event delay P95 was **4.83 ms** during transfer and **5.42 ms** afterwards. No long task was observed in the measured interval, and fresh-replay pixel difference was **0.002113**, below 0.015. This is a local single-run comparison on a database copy, not a production latency guarantee.

Raw observations: `outputs/implementation/actual-room/before-rate-limit.json`, `after-rate-limit.json`, `source-metadata.json`, `source-files.json` and the local diff image. The original database was not used as a write target.

## Repeated history probe

One preliminary run and five formal runs used a separate room with 28,511 cleared operations. All five formal runs completed and agreed with a fresh replay. Median network backfill time was **2.99 s**. Each run collected 15 trusted pointer events during backfill and 15 in its same-device, post-backfill comparison; per-run P95 differences ranged from **-5.12 to +13.21 ms**. No long task was observed in these intervals. A prior 12,000-operation probe observed one 61 ms task; a tracing repeat did not reproduce it.

These pointer-event delay observations are not INP, and the synthetic fixture does not reproduce the real room's payload distribution. The real-data copy check above supplies that separate check. A history Worker was therefore not added. If later measurements identify remaining history computation blocking input, its intended design is independent HTTP fetching with the large data retained in the Worker, avoiding copies of each accumulated WS object.

Formal history runs: `67b380e4-ea21-44a8-a10f-a43e529f1bb0`, `8c7ee6bb-5605-44d2-ae05-4abb21bf095d`, `08dcf7aa-11bb-4a7e-b29a-211fd354e51e`, `98bb1f51-dc6b-47e7-83ae-74959ab11398`, `49a59c00-8ab9-4965-a17b-9081ede4b056`.

## Concurrency findings

The earlier `dispatchMs` included screenshot/metrics work. Its 149/220/731/3403 ms series does not isolate server dispatch. The corrected harness subscribes before sending and records send callbacks, matching commit ACKs, observer receipt, first observed pixel and convergence separately. Initial connection/membership messages are drained before the workload. Fixed-per-client and fixed-total workloads are distinct; warmups are labeled separately.

Both modes were measured with one warmup and five formal samples per concurrency. The fixed-total case always sends 100 operations. Its 10/25/50/100-client median commit-ACK times were 157/198/207/345 ms. Protocol-driver received messages were 1,000/2,500/5,000/10,000: fanout grows with client count. All protocol bots share one Node process, so their cumulative JSON parsing cost is a harness limitation, not per-client production CPU.

A separate Chromium/driver diagnostic identified Vue Sonner updates as a main-thread hotspot after the join burst. Fixing the notification allocation was then remeasured at 100 clients, one warmup and five formal samples:

| Metric, fixed total 100 operations | Before notice fix | After notice fix |
| --- | ---: | ---: |
| Send callbacks | 17 ms | 15 ms |
| All commit ACKs | 345 ms | 324 ms |
| Observer receives all operations | 390 ms | 337 ms |
| First observed changed screenshot | 2,909 ms | 509 ms |
| Visual agreement observation | 3,466 ms | 1,094 ms |

Both canvases agreed in all formal runs. After the fix, only two toast nodes existed in the controlled observer (the room-join notice and the shared presence notice). Screenshot observations include browser/capture/driver scheduling and are upper bounds on first visible change; they are not internal render timings. The profile is diagnostic evidence, excluded from these uninstrumented medians.

Before runs: `5fee4fff-0f45-4f58-a34c-bc7d7e956e19` (fixed total), `24c37285-3d42-4efd-ade4-ef598dd58c08` (per client). After run: `85b0b25a-5354-4c72-bedc-8a210f317c43`. Diagnostic: `77e25706-f164-4f70-aa1a-2c223ba171b7` in the integration worktree. Summary: `outputs/implementation/performance-summary.json`.

## Verification and limits

Managed CI run `b9c40890-5862-4ba5-92cf-78474903dec4` passed every step. Subsequent production fixes to credit limiting and presence notices passed their targeted Go/frontend regressions, the real-room copy probe and the five-sample concurrency check. The final complete managed run is recorded in `outputs/implementation/pre-pr-ci.log`; read that run's manifest and report for the exact final check results. Source/catalog checks, lint, Go formatting and the quick-gate CLI are also required.

The inspected remote Nightly failure was a dense-scene pixel disagreement; its precise remote-only cause was not proven by local success. Three natural remote Nightly runs, Linux race execution and the hosted browser matrix remain unverified. The local changes have not been published, so no remote-green claim is made.

```powershell
npm run test:doctor
npm run lab:inventory:check
npm run test:ci
npx tsx tests/run-system.ts --profile=single --only=case:history-backfill-responsive --yes
npx tsx tests/run-system.ts --profile=single --only=case:apg-official-business --yes
```

For focused concurrency, use `AEVIA_CONCURRENCY_LEVELS=100`, `AEVIA_EXTERNAL_RUNS=5`, `AEVIA_EXTERNAL_WARMUP=1`, `AEVIA_CONCURRENCY_WORKLOAD=fixed-total` and select `case:boundary-incremental-redraw-freeze`. Optional `AEVIA_CONCURRENCY_TRACE=1` captures Chromium and driver profiles; keep such diagnostic runs separate from baseline samples.
