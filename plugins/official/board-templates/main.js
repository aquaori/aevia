/// <reference path="../../../../packages/plugin-sdk/index.d.ts" />
// @ts-check

// Each template uses <= 8 native scene elements so a single Ctrl+Z undoes the whole frame cleanly.

apg.registerCommand("swot", () => {
  apg.mutate([
    { kind: "shape.create", shape: "rounded-rectangle", start: { x: 0.14, y: 0.14 }, end: { x: 0.49, y: 0.48 }, color: "#10b981", fillColor: "#ecfdf5", opacity: 0.85, size: 2 },
    { kind: "shape.create", shape: "rounded-rectangle", start: { x: 0.51, y: 0.14 }, end: { x: 0.86, y: 0.48 }, color: "#f43f5e", fillColor: "#fff1f2", opacity: 0.85, size: 2 },
    { kind: "shape.create", shape: "rounded-rectangle", start: { x: 0.14, y: 0.52 }, end: { x: 0.49, y: 0.86 }, color: "#6366f1", fillColor: "#eef2ff", opacity: 0.85, size: 2 },
    { kind: "shape.create", shape: "rounded-rectangle", start: { x: 0.51, y: 0.52 }, end: { x: 0.86, y: 0.86 }, color: "#f59e0b", fillColor: "#fffbeb", opacity: 0.85, size: 2 },
    { kind: "text.create", box: { x: 0.16, y: 0.16, width: 0.28, height: 0.06 }, text: "S · 优势 Strengths", color: "#047857", fontSize: 18 },
    { kind: "text.create", box: { x: 0.53, y: 0.16, width: 0.28, height: 0.06 }, text: "W · 劣势 Weaknesses", color: "#be123c", fontSize: 18 },
    { kind: "text.create", box: { x: 0.16, y: 0.54, width: 0.28, height: 0.06 }, text: "O · 机会 Opportunities", color: "#4338ca", fontSize: 18 },
    { kind: "text.create", box: { x: 0.53, y: 0.54, width: 0.28, height: 0.06 }, text: "T · 威胁 Threats", color: "#b45309", fontSize: 18 },
  ]);
  apg.preview("已铺设 SWOT 四象限模板");
});

apg.registerCommand("kanban", () => {
  apg.mutate([
    { kind: "shape.create", shape: "rounded-rectangle", start: { x: 0.10, y: 0.15 }, end: { x: 0.35, y: 0.86 }, color: "#64748b", fillColor: "#f8fafc", opacity: 0.9, size: 2 },
    { kind: "shape.create", shape: "rounded-rectangle", start: { x: 0.375, y: 0.15 }, end: { x: 0.625, y: 0.86 }, color: "#6366f1", fillColor: "#eef2ff", opacity: 0.9, size: 2 },
    { kind: "shape.create", shape: "rounded-rectangle", start: { x: 0.65, y: 0.15 }, end: { x: 0.90, y: 0.86 }, color: "#10b981", fillColor: "#ecfdf5", opacity: 0.9, size: 2 },
    { kind: "text.create", box: { x: 0.12, y: 0.17, width: 0.21, height: 0.06 }, text: "📋 待办 To Do", color: "#334155", fontSize: 18 },
    { kind: "text.create", box: { x: 0.395, y: 0.17, width: 0.21, height: 0.06 }, text: "⚡ 进行中 Doing", color: "#4338ca", fontSize: 18 },
    { kind: "text.create", box: { x: 0.67, y: 0.17, width: 0.21, height: 0.06 }, text: "✅ 已完成 Done", color: "#047857", fontSize: 18 },
    { kind: "sticky.create", box: { x: 0.125, y: 0.26, width: 0.20, height: 0.14 }, text: "双击编辑你的第一条任务卡", color: "#1e293b", fillColor: "#fef9c3", fontSize: 14 },
    { kind: "sticky.create", box: { x: 0.40, y: 0.26, width: 0.20, height: 0.14 }, text: "拖拽便签跨泳道推进状态", color: "#1e293b", fillColor: "#e0e7ff", fontSize: 14 },
  ]);
  apg.preview("已铺设敏捷看板三泳道模板");
});

apg.registerCommand("kpt", () => {
  apg.mutate([
    { kind: "shape.create", shape: "rounded-rectangle", start: { x: 0.10, y: 0.16 }, end: { x: 0.35, y: 0.85 }, color: "#10b981", fillColor: "#ecfdf5", opacity: 0.88, size: 2 },
    { kind: "shape.create", shape: "rounded-rectangle", start: { x: 0.375, y: 0.16 }, end: { x: 0.625, y: 0.85 }, color: "#f43f5e", fillColor: "#fff1f2", opacity: 0.88, size: 2 },
    { kind: "shape.create", shape: "rounded-rectangle", start: { x: 0.65, y: 0.16 }, end: { x: 0.90, y: 0.85 }, color: "#8b5cf6", fillColor: "#f5f3ff", opacity: 0.88, size: 2 },
    { kind: "text.create", box: { x: 0.12, y: 0.18, width: 0.21, height: 0.06 }, text: "Keep · 值得保持", color: "#047857", fontSize: 18 },
    { kind: "text.create", box: { x: 0.395, y: 0.18, width: 0.21, height: 0.06 }, text: "Problem · 遇到的问题", color: "#be123c", fontSize: 18 },
    { kind: "text.create", box: { x: 0.67, y: 0.18, width: 0.21, height: 0.06 }, text: "Try · 下轮尝试", color: "#6d28d9", fontSize: 18 },
    { kind: "sticky.create", box: { x: 0.125, y: 0.28, width: 0.20, height: 0.14 }, text: "这一轮做得最棒的是…", color: "#1e293b", fillColor: "#d1fae5", fontSize: 14 },
    { kind: "sticky.create", box: { x: 0.675, y: 0.28, width: 0.20, height: 0.14 }, text: "下一轮优先改进的行动项…", color: "#1e293b", fillColor: "#ede9fe", fontSize: 14 },
  ]);
  apg.preview("已铺设 KPT 复盘框架模板");
});

apg.registerCommand("architecture", () => {
  apg.mutate([
    { kind: "shape.create", shape: "rounded-rectangle", start: { x: 0.14, y: 0.14 }, end: { x: 0.86, y: 0.29 }, color: "#6366f1", fillColor: "#eef2ff", opacity: 0.9, size: 2 },
    { kind: "shape.create", shape: "rounded-rectangle", start: { x: 0.14, y: 0.33 }, end: { x: 0.86, y: 0.48 }, color: "#0ea5e9", fillColor: "#f0f9ff", opacity: 0.9, size: 2 },
    { kind: "shape.create", shape: "rounded-rectangle", start: { x: 0.14, y: 0.52 }, end: { x: 0.86, y: 0.67 }, color: "#8b5cf6", fillColor: "#f5f3ff", opacity: 0.9, size: 2 },
    { kind: "shape.create", shape: "rounded-rectangle", start: { x: 0.14, y: 0.71 }, end: { x: 0.86, y: 0.86 }, color: "#10b981", fillColor: "#ecfdf5", opacity: 0.9, size: 2 },
    { kind: "text.create", box: { x: 0.16, y: 0.16, width: 0.36, height: 0.06 }, text: "01 · 展示与交互层 (UI / Client)", color: "#4338ca", fontSize: 17 },
    { kind: "text.create", box: { x: 0.16, y: 0.35, width: 0.36, height: 0.06 }, text: "02 · 业务与编排层 (Application)", color: "#0369a1", fontSize: 17 },
    { kind: "text.create", box: { x: 0.16, y: 0.54, width: 0.36, height: 0.06 }, text: "03 · 核心引擎与协议层 (Core Engine)", color: "#6d28d9", fontSize: 17 },
    { kind: "text.create", box: { x: 0.16, y: 0.73, width: 0.36, height: 0.06 }, text: "04 · 存储与基础设施层 (Storage / Infra)", color: "#047857", fontSize: 17 },
  ]);
  apg.preview("已铺设产品架构四层蓝图模板");
});
