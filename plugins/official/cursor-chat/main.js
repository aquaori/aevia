apg.registerCommand("chat", () => {
  apg.broadcastEphemeral({ kind: "overlay-mode", mode: "cursor-chat-input" });
});
