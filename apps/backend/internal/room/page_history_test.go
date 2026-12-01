package room

import (
	"testing"
	"time"

	"collaborative-whiteboard/apps/backend/internal/domain"
)

func TestPageHistoryFlowControl(t *testing.T) {
	store := newTestStore(t, testConfig(t))
	commands := make([]domain.Command, 0, 66)
	for i := 0; i < 65; i++ {
		cmd := stateTestPathCommand(string(rune('A'+i)), float64(i+1), 0, domain.Point{X: .2, Y: .2, P: .5, Lamport: 1})
		if err := store.SaveCommandAtSeq("room-1", cmd, uint64(i+1), true); err != nil {
			t.Fatal(err)
		}
		commands = append(commands, cmd)
	}
	actor := &Actor{roomID: "room-1", store: store, state: NewState(domain.Room{RoomID: "room-1", TotalPage: 1, DurableSeq: 65}, commands)}
	actor.state.ClearBefore = map[int]sceneOrderKey{0: {Lamport: 1000, OpID: "clear"}}
	out := make(chan Outbound, 8)
	done := make(chan struct{})
	defer close(done)
	client := ClientInfo{ID: "client", PageID: 0, Send: out, Done: done}
	actor.loadPageHistory(client, map[string]any{"requestId": "history", "pageId": 0, "flowControl": "page-history-flow-v1"})
	defer actor.cancelPageHistory(client.ID)
	read := func() Envelope {
		t.Helper()
		select {
		case event := <-out:
			return event.JSON.(Envelope)
		case <-time.After(2 * time.Second):
			t.Fatal("history timeout")
			return Envelope{}
		}
	}
	if read().Type != "page-history-meta" {
		t.Fatal("missing meta")
	}
	first := read()
	if first.Type != "page-history-chunk" || len(first.Data["commands"].([]domain.Command)) != 32 {
		t.Fatalf("bad first block: %+v", first)
	}
	select {
	case event := <-out:
		t.Fatalf("sent without credit: %+v", event)
	case <-time.After(20 * time.Millisecond):
	}
	actor.controlPageHistory(client, "page-history-ack", map[string]any{"requestId": "history", "chunkIndex": 0})
	if read().Data["chunkIndex"] != 1 {
		t.Fatal("missing second block")
	}
	actor.controlPageHistory(client, "page-history-cancel", map[string]any{"requestId": "history"})
	select {
	case event := <-out:
		t.Fatalf("published after cancellation: %+v", event)
	case <-time.After(20 * time.Millisecond):
	}
}
