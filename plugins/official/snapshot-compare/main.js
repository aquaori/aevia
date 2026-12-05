/// <reference path="../../../../packages/plugin-sdk/index.d.ts" />
// @ts-check

apg.registerCommand("capture", () => {
  apg.broadcastEphemeral(/** @type {any} */ ({ kind: "snapshot-compare", action: "capture" }));
  apg.preview("已定格「改前快照」，继续修改后可随时拉帘对比");
});

apg.registerCommand("toggle-compare", () => {
  apg.broadcastEphemeral(/** @type {any} */ ({ kind: "snapshot-compare", action: "toggle" }));
  apg.preview("已切换改稿前后拉帘对比");
});

apg.registerCommand("clear", () => {
  apg.broadcastEphemeral(/** @type {any} */ ({ kind: "snapshot-compare", action: "clear" }));
  apg.preview("已清除改前快照");
});
