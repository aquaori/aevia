apg.registerCommand("timer-setup", () => {
  apg.broadcastEphemeral({ kind: "studio-timer", action: "setup" });
});
