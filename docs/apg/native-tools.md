# Deployment-managed native APG tools

The six packages in `plugins/official/native-*` are system plugins. Only the deployment
administrator controls them through the APG CLI. Room owners, regular users and guests
cannot enable or disable them. They are not browser preferences and are not bundled into
the frontend catalog.

| Package | Existing capability |
| --- | --- |
| `aevia.native-brushes` | Pen, pencil and highlighter, including the default pen |
| `aevia.native-shapes` | Line, arrow, rectangle, rounded rectangle and ellipse |
| `aevia.native-text` | Text and sticky notes |
| `aevia.native-stickers` | The four existing version-1 emoji stickers |
| `aevia.native-eraser` | Path eraser and object eraser |
| `aevia.native-palette` | The existing twelve colour swatches |

From the repository root, an administrator can initialize signed native packages once:

```powershell
npm run apg:setup-native
npm run apg -- disable aevia.native-brushes
npm run apg -- enable aevia.native-brushes
```

The setup command honors `APG_DIR` and `APG_TRUST_STORE` relative to the backend directory,
creates a local signing key under the deployment user's `.aevia/apg-signing` directory, outside the source/web root, and adds its public key to the
trust store. It installs/enables missing packages only; rerunning it preserves existing
enabled/disabled state. Existing deployment packages still use the normal update and
reauthorization workflow. Restart the Go backend after updating this implementation.

The backend catalog is the sole source of available input tools. An empty, invalid or
unavailable catalog cannot restore a hidden default pen. The frontend polls catalog changes;
its existing refresh interval is 15 seconds. Disabled input falls back to selection, including
keyboard and preset paths. The server shares a bounded 250 ms deployment-policy cache across
sockets and rejects disabled creates, path appends (including binary), text writes, erasure
and batch/component fallback writes. No package verification or full-room scan is added to
every pointer sample. Revocation can therefore reject stale-client writes before its next
catalog refresh.

`contributes.tools` is v2-only, system-only, and bounded to 64 `{id,label,base,sticker?}`
entries selecting supported host input modes. A sticker names an existing version-1 asset.
Both manifest validators reject user-scoped native tools, unknown keys and invalid bases.
The tool registry and render engine remain installed so historical content, undo/redo and
replay still work after plugin disablement. Selection, history, clear and page/session
controls are host services. No import/export, upload or new drawing primitive is introduced.

Regression evidence includes role-independent server rejection of JSON, binary and batch
writes, the shared Go/frontend manifest corpus, pointer guards, read-only system-plugin UI,
and the external `native-plugin-tools` case: two guest browsers observe CLI revocation,
forged writes are rejected, reload/replay preserves existing ink, and CLI re-enablement
restores drawing. Tests run in isolated signed APG directories.
