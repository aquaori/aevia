apg.registerCommand("vote-setup", () => {
  apg.broadcastEphemeral({ kind: "dot-vote", action: "setup" });
});
