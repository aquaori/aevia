apg.registerCommand("burst-celebrate", () => {
  apg.broadcastEphemeral({ kind: "reaction-brush", emoji: "🎉" });
});

apg.registerCommand("burst-fire", () => {
  apg.broadcastEphemeral({ kind: "reaction-brush", emoji: "🔥" });
});

apg.registerCommand("burst-love", () => {
  apg.broadcastEphemeral({ kind: "reaction-brush", emoji: "❤️" });
});
