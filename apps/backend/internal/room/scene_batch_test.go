package room

import (
	"context"
	"encoding/json"
	"testing"

	"collaborative-whiteboard/apps/backend/internal/domain"
)

func TestSceneBatchReplayAndIdempotency(t *testing.T) {
	store := newTestStore(t, testConfig(t))
	out := make(chan Outbound, 16)
	peerOut := make(chan Outbound, 16)
	client := ClientInfo{ID: "author", UserID: "user", Send: out, Capabilities: map[string]bool{"scene-batch-v1": true}}
	peer := ClientInfo{ID: "peer", UserID: "peer", Send: peerOut, Capabilities: map[string]bool{"scene-batch-v1": true}}
	a := &Actor{roomID: "room-1", store: store, state: NewState(domain.Room{RoomID: "room-1", TotalPage: 1}, nil)}
	a.state.Clients[client.ID] = client
	a.state.Clients[peer.ID] = peer
	member := func(id string) domain.Command {
		return domain.NewCommand(map[string]any{"id": id, "type": "scene-op", "pageId": 0, "lamport": 1, "sceneOperation": map[string]any{"kind": "element.create", "opId": id, "elementId": id, "historyGroupId": "group", "pageId": 0, "lamport": 1, "payload": map[string]any{"descriptor": map[string]any{"elementKind": "shape"}}}})
	}
	decode := func(event Outbound) Envelope {
		if value, ok := event.JSON.(Envelope); ok {
			return value
		}
		var envelope Envelope
		if err := json.Unmarshal(event.Text, &envelope); err != nil {
			t.Fatal(err)
		}
		return envelope
	}
	data := map[string]any{"batchId": "batch", "commands": []any{member("one"), member("two")}}
	a.handleSceneBatch(client, data)
	if message := decode(<-out); message.Type != "ack.accepted" {
		t.Fatalf("not accepted: %+v", message)
	}
	if message := decode(<-peerOut); message.Type != "scene-batch" || len(message.Data["commands"].([]any)) != 2 {
		t.Fatalf("partial broadcast: %+v", message)
	}
	if a.state.RoomSeq != 1 {
		t.Fatal("batch consumed multiple sequence numbers")
	}
	a.handleSceneBatch(client, data)
	if message := decode(<-out); message.Type != "ack.accepted" {
		t.Fatalf("retry rejected: %+v", message)
	}
	if a.state.RoomSeq != 1 || len(peerOut) != 0 {
		t.Fatal("retry duplicated publication")
	}
	events, ok := a.state.Deltas.Since(0)
	if !ok || len(events) != 1 || events[0].Type != "scene-batch" {
		t.Fatal("batch replay lost its boundary")
	}
	data["commands"] = []any{member("different")}
	a.handleSceneBatch(client, data)
	if message := decode(<-out); message.Type != "op-rejected" {
		t.Fatal("conflicting retry accepted")
	}
	capabilities, _ := store.RoomCapabilities(context.Background(), "room-1")
	if !capabilities["scene-batch-v1"] {
		t.Fatal("restart would forget client requirements")
	}
	peer.Capabilities = nil
	a.state.Clients[peer.ID] = peer
	a.handleSceneBatch(client, map[string]any{"batchId": "next", "commands": []any{member("three")}})
	if message := decode(<-out); message.Type != "op-rejected" {
		t.Fatal("old peer accepted new protocol")
	}
}
