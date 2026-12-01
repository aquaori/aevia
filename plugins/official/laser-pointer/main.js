/// <reference path="../../../../packages/plugin-sdk/index.d.ts" />
// @ts-check

apg.registerCommand("toggle-laser", () => {
  apg.broadcastEphemeral({ kind: "overlay-mode", mode: "laser" });
  apg.preview("已切换虹彩激光指示笔模式（Esc 退出）");
});

apg.registerCommand("toggle-spotlight", () => {
  apg.broadcastEphemeral({ kind: "overlay-mode", mode: "spotlight" });
  apg.preview("已切换聚光灯讲解模式（Esc 退出）");
});

apg.registerCommand("clear", () => {
  apg.broadcastEphemeral({ kind: "overlay-mode", mode: "none" });
  apg.preview("已关闭讲解特效");
});
