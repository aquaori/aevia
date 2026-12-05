import { isUserPaletteEnabled, type ApgCatalog, type ApgCatalogPlugin } from "./apgCatalog";
import type { ApgInvocation } from "./apgSandbox";

/** A file the user asked the plugin to save. `text` is inert data, never markup. */
export interface ApgDownloadFile { name: string; mime: string; text: string }
export type ApgCanvasExportStyle = "raw" | "transparent" | "studio-card" | "blueprint" | "studio-dialog";
export interface ApgCanvasExportRequest { style: ApgCanvasExportStyle }
export type ApgEphemeralPayload =
  | { kind: "reaction-burst"; emoji: string; count?: number }
  | { kind: "reaction-brush"; emoji: string }
  | { kind: "cursor-chat"; text: string; ttlMs?: number }
  | { kind: "overlay-mode"; mode: "none" | "laser" | "spotlight" | "cursor-chat-input" }
  | { kind: "studio-timer"; action: "setup" | "start" | "stop"; durationMs?: number; label?: string }
  | { kind: "dot-vote"; action: "setup" | "start" | "clear"; maxVotes?: number; topic?: string }
  | { kind: "poll-vote"; action: "setup" | "clear" }
  | { kind: "blueprint-guides"; action: "toggle-grid" | "toggle-ruler" | "add-h" | "add-v" | "clear"; grid?: "thirds" | "golden" }
  | { kind: "snapshot-compare"; action: "capture" | "toggle" | "clear" };
type Effect =
  | { kind: "ui.preview"; value: string }
  | { kind: "ui.download"; value: ApgDownloadFile }
  | { kind: "ui.export"; value: ApgCanvasExportRequest }
  | { kind: "realtime.ephemeral"; value: ApgEphemeralPayload }
  | { kind: "scene.write" | "storage.shared"; value: unknown };

const APG_DOWNLOAD_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const APG_DOWNLOAD_MIMES = new Set(["application/json", "text/plain", "text/csv", "text/markdown"]);
const APG_EXPORT_STYLES = new Set<ApgCanvasExportStyle>(["raw", "transparent", "studio-card", "blueprint", "studio-dialog"]);
const APG_OVERLAY_MODES = new Set(["none", "laser", "spotlight", "cursor-chat-input"]);

function parseApgExport(value: unknown): ApgCanvasExportRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("APG invalid export request");
  const record = value as Record<string, unknown>;
  if (typeof record.style !== "string" || !APG_EXPORT_STYLES.has(record.style as ApgCanvasExportStyle)) {
    throw new Error("APG unsupported export style");
  }
  return { style: record.style as ApgCanvasExportStyle };
}

function parseApgEphemeral(value: unknown): ApgEphemeralPayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("APG invalid ephemeral payload");
  if (new TextEncoder().encode(JSON.stringify(value)).length > 2048) throw new Error("APG ephemeral payload too large");
  const record = value as Record<string, unknown>;
  if (record.kind === "reaction-burst") {
    if (typeof record.emoji !== "string" || record.emoji.trim().length === 0 || record.emoji.length > 12) throw new Error("APG invalid reaction emoji");
    const count = record.count === undefined ? 8 : Number(record.count);
    if (!Number.isInteger(count) || count < 1 || count > 12) throw new Error("APG invalid reaction count");
    return { kind: "reaction-burst", emoji: record.emoji, count };
  }
  if (record.kind === "reaction-brush") {
    if (typeof record.emoji !== "string" || record.emoji.trim().length === 0 || record.emoji.length > 12) throw new Error("APG invalid reaction emoji");
    return { kind: "reaction-brush", emoji: record.emoji };
  }
  if (record.kind === "cursor-chat") {
    if (typeof record.text !== "string" || record.text.length > 120) throw new Error("APG invalid cursor chat text");
    const ttlMs = record.ttlMs === undefined ? 3500 : Number(record.ttlMs);
    if (!Number.isFinite(ttlMs) || ttlMs < 500 || ttlMs > 6000) throw new Error("APG invalid cursor chat ttl");
    return { kind: "cursor-chat", text: record.text, ttlMs };
  }
  if (record.kind === "overlay-mode") {
    if (typeof record.mode !== "string" || !APG_OVERLAY_MODES.has(record.mode)) throw new Error("APG invalid overlay mode");
    return { kind: "overlay-mode", mode: record.mode as "none" | "laser" | "spotlight" | "cursor-chat-input" };
  }
  if (record.kind === "studio-timer") {
    if (record.action !== "setup" && record.action !== "start" && record.action !== "stop") throw new Error("APG invalid timer action");
    if (record.action === "stop" || record.action === "setup") return { kind: "studio-timer", action: record.action };
    const durationMs = Number(record.durationMs ?? 180_000);
    if (!Number.isFinite(durationMs) || durationMs < 10_000 || durationMs > 3_600_000) throw new Error("APG invalid timer duration");
    const label = typeof record.label === "string" ? record.label.slice(0, 48) : "协作倒计时";
    return { kind: "studio-timer", action: "start", durationMs, label };
  }
  if (record.kind === "dot-vote") {
    if (record.action !== "setup" && record.action !== "start" && record.action !== "clear") throw new Error("APG invalid vote action");
    if (record.action === "clear" || record.action === "setup") return { kind: "dot-vote", action: record.action };
    const maxVotes = Number(record.maxVotes ?? 3);
    if (!Number.isInteger(maxVotes) || maxVotes < 1 || maxVotes > 10) throw new Error("APG invalid maxVotes");
    const topic = typeof record.topic === "string" ? record.topic.slice(0, 64) : "圆点投票";
    return { kind: "dot-vote", action: "start", maxVotes, topic };
  }
  if (record.kind === "poll-vote") {
    if (record.action !== "setup" && record.action !== "clear") throw new Error("APG invalid poll action");
    return { kind: "poll-vote", action: record.action };
  }
  if (record.kind === "blueprint-guides") {
    const allowed = new Set(["toggle-grid", "toggle-ruler", "add-h", "add-v", "clear"]);
    if (typeof record.action !== "string" || !allowed.has(record.action)) throw new Error("APG invalid blueprint-guides action");
    const grid = record.grid === "golden" ? "golden" : record.grid === "thirds" ? "thirds" : undefined;
    return { kind: "blueprint-guides", action: record.action as "toggle-grid" | "toggle-ruler" | "add-h" | "add-v" | "clear", grid };
  }
  if (record.kind === "snapshot-compare") {
    if (record.action !== "capture" && record.action !== "toggle" && record.action !== "clear") throw new Error("APG invalid snapshot-compare action");
    return { kind: "snapshot-compare", action: record.action };
  }
  throw new Error("APG unsupported ephemeral kind");
}

function parseApgDownload(value: unknown): ApgDownloadFile {
  if (!value || typeof value !== "object") throw new Error("APG invalid download");
  const keys = Object.keys(value);
  if (keys.length !== 3 || !keys.includes("name") || !keys.includes("mime") || !keys.includes("text")) throw new Error("APG invalid download");
  const file = value as Partial<ApgDownloadFile>;
  if (typeof file.name !== "string" || !APG_DOWNLOAD_NAME.test(file.name)) throw new Error("APG invalid download name");
  if (typeof file.mime !== "string" || !APG_DOWNLOAD_MIMES.has(file.mime)) throw new Error("APG invalid download type");
  if (typeof file.text !== "string") throw new Error("APG invalid download body");
  return { name: file.name, mime: file.mime, text: file.text };
}
export interface ApgSharedState { revision: number; value: unknown }
type Connection = { invoke: (invocation: ApgInvocation, program?: string) => Promise<string>; dispose: () => void };
export interface ApgHost {
  /** Capture a host-owned context identifier; results from a previous page/session are rejected. */
  contextKey(): string;
  canEdit(): boolean;
  readScene(): Promise<unknown>;
  mutate(pluginId: string, request: unknown): void;
  preview(pluginId: string, text: string): void;
  /** Save a user-requested export. The host writes it; the plugin never touches the filesystem. */
  download(pluginId: string, file: ApgDownloadFile): void;
  /** Ask the host to render and download the current canvas in a safe preset style. */
  exportCanvas?(pluginId: string, request: ApgCanvasExportRequest): void;
  /** Dispatch a validated non-persisted realtime overlay effect. */
  broadcastEphemeral?(pluginId: string, payload: ApgEphemeralPayload): void;
  readSharedState?(plugin: ApgCatalogPlugin): Promise<ApgSharedState>;
  writeSharedState?(plugin: ApgCatalogPlugin, revision: number, value: unknown): Promise<void>;
  readResource?(plugin: ApgCatalogPlugin, path: string): Promise<unknown>;
  cleanup?(pluginId: string): void;
}
export function createApgWorker(): Connection {
  const worker = new Worker(new URL("./apgSandbox.worker.ts", import.meta.url), { type: "module" });
  let next = 0;
  let closed = false;
  let pending: { id: number; timer: ReturnType<typeof setTimeout>; resolve: (value: string) => void; reject: (reason: Error) => void } | undefined;
  const dispose = () => {
    if (closed) return;
    closed = true;
    worker.terminate();
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error("APG worker disposed"));
      pending = undefined;
    }
  };
  worker.onmessage = (event: MessageEvent) => {
    if (!pending || event.data?.id !== pending.id) return;
    const current = pending;
    pending = undefined;
    clearTimeout(current.timer);
    if (typeof event.data.output !== "string" || event.data.output.length > 65536) {
      current.reject(new Error("APG invalid RPC response"));
      dispose();
    } else current.resolve(event.data.output);
  };
  worker.onerror = dispose;
  worker.onmessageerror = dispose;
  return {
    invoke(invocation, program) {
      if (closed || pending) return Promise.reject(new Error("APG worker unavailable"));
      return new Promise((resolve, reject) => {
        const id = ++next;
        const timer = setTimeout(dispose, program === undefined ? 1500 : 5000);
        pending = { id, timer, resolve, reject };
        try { worker.postMessage({ id, invocation, program }); } catch { dispose(); }
      });
    },
    dispose,
  };
}

export function authorizeApgEffects(plugin: ApgCatalogPlugin, raw: string, canEdit: boolean): Effect[] {
  if (raw.length > 65536) throw new Error("APG result too large");
  const effects: unknown = JSON.parse(raw);
  if (!Array.isArray(effects) || effects.length > 16) throw new Error("APG invalid effects");
  const permissions = new Set(plugin.manifest.permissions ?? []);
  let mutations = 0;
  return effects.map((effect): Effect => {
    if (!effect || typeof effect !== "object" || Object.keys(effect).length !== 2 || !Object.prototype.hasOwnProperty.call(effect, "kind") || !Object.prototype.hasOwnProperty.call(effect, "value")) throw new Error("APG invalid effect");
    if (effect.kind === "ui.preview" && permissions.has("ui.preview") && typeof effect.value === "string" && effect.value.length <= 4096) return effect;
    if (effect.kind === "ui.download" && permissions.has("ui.download")) return { kind: "ui.download", value: parseApgDownload(effect.value) };
    if (effect.kind === "ui.export" && permissions.has("ui.download")) return { kind: "ui.export", value: parseApgExport(effect.value) };
    if (effect.kind === "realtime.ephemeral" && permissions.has("realtime.ephemeral")) return { kind: "realtime.ephemeral", value: parseApgEphemeral(effect.value) };
    if (effect.kind === "scene.write" && permissions.has("scene.write") && plugin.manifest.scope === "system" && canEdit && ++mutations === 1) return effect;
    if (effect.kind === "storage.shared" && permissions.has("storage.shared") && plugin.manifest.scope === "system" && canEdit && ++mutations === 1 && new TextEncoder().encode(JSON.stringify(effect.value)).length <= 16384) return effect;
    throw new Error("APG capability denied");
  });
}

export function createApgRuntime(host: ApgHost, connect: () => Connection = createApgWorker) {
  type Entry = { plugin: ApgCatalogPlugin; connection?: Connection; busy: boolean };
  const entries = new Map<string, Entry>();
  let disposed = false;
  const eligible = (plugin: ApgCatalogPlugin) => plugin.manifest.scope === "system" || isUserPaletteEnabled(plugin.manifest.id);
  const disposeEntry = (entry: Entry) => {
    host.cleanup?.(entry.plugin.manifest.id);
    const conn = entry.connection;
    entry.connection = undefined;
    if (!conn) return;
    if (entry.busy) conn.dispose();
    else void conn.invoke({ phase: "deactivate" }).catch(() => {}).finally(conn.dispose);
  };
  const reconcile = (catalog: ApgCatalog) => {
    if (disposed) return;
    const active = new Map(catalog.plugins.filter(p => p.enabled && p.program && eligible(p)).map(p => [p.manifest.id, p]));
    for (const [id, entry] of entries) {
      const plugin = active.get(id);
      if (!plugin || JSON.stringify(plugin) !== JSON.stringify(entry.plugin)) {
        entries.delete(id);
        disposeEntry(entry);
      }
    }
    for (const [id, plugin] of active) if (!entries.has(id)) entries.set(id, { plugin, busy: false });
  };
  const run = async (pluginId: string, commandId: string) => {
    const entry = entries.get(pluginId);
    if (disposed || !entry || !eligible(entry.plugin) || entry.busy || !entry.plugin.manifest.contributes.commands?.some(c => c.id === commandId)) throw new Error("APG command unavailable");
    const context = host.contextKey();
    const contribution = entry.plugin.manifest.contributes.commands!.find(c => c.id === commandId)!;
    const stillActive = () => !disposed && entries.get(pluginId) === entry && eligible(entry.plugin) && host.contextKey() === context;
    entry.busy = true;
    try {
      if (!entry.connection) {
        const connected = [...entries.values()].filter(e => e.connection);
        if (connected.length >= 8) {
          const idle = connected.find(e => !e.busy);
          if (!idle?.connection) throw new Error("APG active worker limit");
          // Release a settled sandbox without revoking host effects such as timers.
          idle.connection.dispose();
          idle.connection = undefined;
        }
        entry.connection = connect();
        const activation = await entry.connection.invoke({ phase: "activate" }, entry.plugin.program);
        if (activation !== "[]" || !stillActive()) throw new Error("APG invalid activation or revoked context");
      }
      const scene = entry.plugin.manifest.permissions?.includes("scene.read") ? await host.readScene() : undefined;
      const sharedState = entry.plugin.manifest.permissions?.includes("storage.shared") ? await host.readSharedState?.(entry.plugin) : undefined;
      const resource = contribution.resource && entry.plugin.manifest.scope === "system" ? await host.readResource?.(entry.plugin, contribution.resource) : undefined;
      if (contribution.resource && resource === undefined) throw new Error("APG resource unavailable");
      if (!stillActive()) throw new Error("APG context revoked");
      const result = await entry.connection.invoke({ phase: "command", command: commandId, input: { scene, sharedState, resource } });
      if (!stillActive()) throw new Error("APG context revoked");
      const effects = authorizeApgEffects(entry.plugin, result, host.canEdit());
      // Validate all capabilities first. Single mutation avoids pretending a multi-op transaction is atomic.
      for (const effect of effects) if (effect.kind === "scene.write") host.mutate(pluginId, effect.value);
      for (const effect of effects) if (effect.kind === "storage.shared") {
        if (!sharedState || !host.writeSharedState) throw new Error("APG shared state unavailable");
        await host.writeSharedState(entry.plugin, sharedState.revision, effect.value);
      }
      if (!stillActive()) throw new Error("APG context revoked");
      for (const effect of effects) if (effect.kind === "ui.download") host.download(pluginId, effect.value);
      for (const effect of effects) if (effect.kind === "ui.export") host.exportCanvas?.(pluginId, effect.value);
      for (const effect of effects) if (effect.kind === "realtime.ephemeral") host.broadcastEphemeral?.(pluginId, effect.value);
      for (const effect of effects) if (effect.kind === "ui.preview") host.preview(pluginId, effect.value);
    } catch (error) {
      host.cleanup?.(pluginId);
      entry.connection?.dispose();
      entry.connection = undefined;
      throw error;
    } finally { entry.busy = false; }
  };
  return { reconcile, run, dispose() {
    disposed = true;
    for (const entry of entries.values()) disposeEntry(entry);
    entries.clear();
  } };
}
