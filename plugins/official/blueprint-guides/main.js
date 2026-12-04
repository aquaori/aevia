/// <reference path="../../../../packages/plugin-sdk/index.d.ts" />
// @ts-check

apg.registerCommand("toggle-thirds", () => {
  apg.broadcastEphemeral(/** @type {any} */ ({ kind: "blueprint-guides", action: "toggle-grid", grid: "thirds" }));
  apg.preview("已切换三等分九宫格构图线");
});

apg.registerCommand("toggle-golden", () => {
  apg.broadcastEphemeral(/** @type {any} */ ({ kind: "blueprint-guides", action: "toggle-grid", grid: "golden" }));
  apg.preview("已切换黄金分割 φ 构图线");
});

apg.registerCommand("toggle-ruler", () => {
  apg.broadcastEphemeral(/** @type {any} */ ({ kind: "blueprint-guides", action: "toggle-ruler" }));
  apg.preview("红线测距标尺已就绪，拖动鼠标测量距离");
});

apg.registerCommand("add-h-guide", () => {
  apg.broadcastEphemeral(/** @type {any} */ ({ kind: "blueprint-guides", action: "add-h" }));
  apg.preview("已添加可拖拽水平参考线");
});

apg.registerCommand("add-v-guide", () => {
  apg.broadcastEphemeral(/** @type {any} */ ({ kind: "blueprint-guides", action: "add-v" }));
  apg.preview("已添加可拖拽垂直参考线");
});

apg.registerCommand("clear-guides", () => {
  apg.broadcastEphemeral(/** @type {any} */ ({ kind: "blueprint-guides", action: "clear" }));
  apg.preview("已清空全部蓝图辅助线与标尺");
});
