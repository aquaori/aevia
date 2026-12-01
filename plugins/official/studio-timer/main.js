apg.registerCommand("timer-setup", () => {
  apg.broadcastEphemeral({ kind: "studio-timer", action: "setup" });
});

apg.registerCommand("vote-setup", () => {
  apg.broadcastEphemeral({ kind: "dot-vote", action: "setup" });
});
