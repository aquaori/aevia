package storage

import (
	"context"
	"math"
	"testing"

	"collaborative-whiteboard/apps/backend/internal/domain"
)

func TestSceneBatchTransaction(t *testing.T) {
	s := openTestStore(t)
	ctx := context.Background()
	if err := s.CreateRoom(ctx, domain.Room{RoomID: "batch", Name: "Batch", TotalPage: 1}); err != nil {
		t.Fatal(err)
	}
	command := func(id string) domain.Command {
		return domain.NewCommand(map[string]any{"id": id, "pageId": 0, "type": "scene-op", "roomSeq": 1})
	}
	first, bad := command("first"), command("bad")
	bad.Set("invalid", math.NaN())
	if err := s.SaveSceneBatch("batch", "bad-batch", "user", "digest", []domain.Command{first, bad}, 1, []string{"scene-batch-v1"}); err == nil {
		t.Fatal("invalid member committed")
	}
	commands, err := s.ListCommands(ctx, "batch")
	if err != nil || len(commands) != 0 {
		t.Fatalf("partial transaction: %v %v", commands, err)
	}
	if _, found, _ := s.SceneBatch(ctx, "batch", "bad-batch"); found {
		t.Fatal("failed batch identity persisted")
	}
	if err := s.SaveSceneBatch("batch", "good-batch", "user", "digest", []domain.Command{first, command("second")}, 1, []string{"scene-batch-v1"}); err != nil {
		t.Fatal(err)
	}
	commands, _ = s.ListCommands(ctx, "batch")
	if len(commands) != 2 {
		t.Fatalf("lost members: %d", len(commands))
	}
	record, found, err := s.SceneBatch(ctx, "batch", "good-batch")
	if err != nil || !found || record.RoomSeq != 1 || record.UserID != "user" {
		t.Fatalf("bad identity: %+v %v", record, err)
	}
	capabilities, err := s.RoomCapabilities(ctx, "batch")
	if err != nil || !capabilities["scene-batch-v1"] {
		t.Fatalf("capability not committed: %v %v", capabilities, err)
	}
}
