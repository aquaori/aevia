apg.registerCommand("poll-setup", () => {
  apg.broadcastEphemeral({ kind: "poll-vote", action: "setup" });
});
