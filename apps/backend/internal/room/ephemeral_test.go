package room

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"collaborative-whiteboard/apps/backend/internal/domain"
)

func newTestActorWithClients(clients ...ClientInfo) *Actor {
	a := &Actor{
		roomID: "111111",
		state: State{
			Clients: make(map[ClientID]ClientInfo, len(clients)),
		},
	}
	for _, c := range clients {
		a.state.Clients[c.ID] = c
	}
	return a
}

func drainJSONEnvelopes(ch chan Outbound) []Envelope {
	var out []Envelope
	for {
		select {
		case msg := <-ch:
			if env, ok := msg.JSON.(Envelope); ok {
				out = append(out, env)
			} else if len(msg.Text) > 0 {
				var env Envelope
				if err := json.Unmarshal(msg.Text, &env); err == nil {
					out = append(out, env)
				}
			}
		default:
			return out
		}
	}
}

func TestEphemeralSnapshotAndInitiatorOnlyStop(t *testing.T) {
	alice := ClientInfo{ID: "c1", UserID: "alice", UserName: "Alice", Send: make(chan Outbound, 16)}
	bob := ClientInfo{ID: "c2", UserID: "bob", UserName: "Bob", Send: make(chan Outbound, 16)}
	charlie := ClientInfo{ID: "c3", UserID: "charlie", UserName: "Charlie", Send: make(chan Outbound, 16)}
	actor := newTestActorWithClients(alice, bob)

	// Alice starts a timer, a dot-vote session, and an option poll
	actor.handleApgEphemeral(alice, map[string]any{
		"kind":       "studio-timer",
		"action":     "start",
		"label":      "Sprint",
		"durationMs": float64(60000),
		"endsAt":     float64(time.Now().Add(time.Minute).UnixMilli()),
	})
	actor.handleApgEphemeral(alice, map[string]any{
		"kind":     "dot-vote",
		"action":   "start",
		"topic":    "Pick top idea",
		"maxVotes": float64(3),
	})
	actor.handleApgEphemeral(bob, map[string]any{
		"kind":  "dot-vote-add",
		"dotId": "dot-1",
		"x":     0.4,
		"y":     0.5,
	})
	actor.handleApgEphemeral(alice, map[string]any{
		"kind":    "poll-vote",
		"action":  "start",
		"pollId":  "poll-1",
		"topic":   "Lunch?",
		"options": []string{"A", "B"},
	})
	actor.handleApgEphemeral(bob, map[string]any{
		"kind":        "poll-vote-cast",
		"pollId":      "poll-1",
		"optionIndex": float64(1),
	})

	// Non-initiator Bob cannot stop Alice's timer, dot-vote, or poll
	actor.handleApgEphemeral(bob, map[string]any{"kind": "studio-timer", "action": "stop"})
	actor.handleApgEphemeral(bob, map[string]any{"kind": "dot-vote", "action": "clear"})
	actor.handleApgEphemeral(bob, map[string]any{"kind": "poll-vote", "action": "clear"})
	if actor.ephemeral.timer == nil || actor.ephemeral.dotVote == nil || actor.ephemeral.poll == nil {
		t.Fatalf("expected non-initiator stop attempts to be ignored")
	}

	// Late-joiner Charlie receives full snapshot of active sessions + dots + votes
	actor.sendEphemeralSnapshot(charlie)
	envs := drainJSONEnvelopes(charlie.Send)
	if len(envs) != 5 {
		t.Fatalf("expected 5 snapshot envelopes (timer, dot-vote, dot-add, poll, vote), got %d", len(envs))
	}

	// Initiator Alice can stop her sessions
	actor.handleApgEphemeral(alice, map[string]any{"kind": "studio-timer", "action": "stop"})
	actor.handleApgEphemeral(alice, map[string]any{"kind": "dot-vote", "action": "clear"})
	actor.handleApgEphemeral(alice, map[string]any{"kind": "poll-vote", "action": "clear"})
	if actor.ephemeral.timer != nil || actor.ephemeral.dotVote != nil || actor.ephemeral.poll != nil {
		t.Fatalf("expected initiator stop to clear all active sessions")
	}
}

func TestEphemeralSpotlightMutexAndDisconnectRelease(t *testing.T) {
	alice := ClientInfo{ID: "c1", UserID: "alice", UserName: "Alice", Send: make(chan Outbound, 8)}
	bob := ClientInfo{ID: "c2", UserID: "bob", UserName: "Bob", Send: make(chan Outbound, 8)}
	actor := newTestActorWithClients(alice, bob)

	// Alice acquires spotlight
	actor.handleApgEphemeral(alice, map[string]any{"kind": "spotlight-pos", "x": 0.3, "y": 0.4})
	_ = drainJSONEnvelopes(bob.Send)

	// Bob tries to acquire spotlight while Alice holds it -> rejected, Alice's state bounced back to Bob
	actor.handleApgEphemeral(bob, map[string]any{"kind": "spotlight-pos", "x": 0.7, "y": 0.8})
	if actor.ephemeral.spotlightOwnerID != "alice" {
		t.Fatalf("expected alice to retain spotlight ownership, got %q", actor.ephemeral.spotlightOwnerID)
	}
	bounced := drainJSONEnvelopes(bob.Send)
	if len(bounced) != 1 || bounced[0].Data["userId"] != "alice" {
		t.Fatalf("expected alice spotlight state to bounce back to bob, got %#v", bounced)
	}

	// A non-holder must leave both the server state and the remote view intact.
	actor.handleApgEphemeral(bob, map[string]any{"kind": "spotlight-clear"})
	if actor.ephemeral.spotlightOwnerID != "alice" || len(drainJSONEnvelopes(alice.Send)) != 0 {
		t.Fatal("non-holder cleared or broadcast a clear for Alice's spotlight")
	}

	// Alice disconnects -> spotlight is automatically released and spotlight-clear broadcast
	delete(actor.state.Clients, alice.ID)
	actor.releaseClientEphemeral(alice)
	if actor.ephemeral.spotlightOwnerID != "" {
		t.Fatalf("expected spotlight ownership to clear on disconnect")
	}
	cleared := drainJSONEnvelopes(bob.Send)
	if len(cleared) != 1 || cleared[0].Data["kind"] != "spotlight-clear" {
		t.Fatalf("expected spotlight-clear broadcast on disconnect, got %#v", cleared)
	}
}

func TestEphemeralRoomPolicyRequiresOwnerBeforeBroadcast(t *testing.T) {
	guest := ClientInfo{ID: "guest", UserID: "guest", Send: make(chan Outbound, 8)}
	peer := ClientInfo{ID: "peer", UserID: "peer", Send: make(chan Outbound, 8)}
	owner := ClientInfo{ID: "owner", UserID: "owner", Account: true, Send: make(chan Outbound, 8)}
	actor := newTestActorWithClients(guest, peer, owner)
	store, _, _ := newRoomActorTestHarness(t, "111112")
	actor.store = store
	if err := store.CreateOwnedRoom(context.Background(), domain.Room{RoomID: actor.roomID, Name: "Owned room"}, owner.UserID); err != nil {
		t.Fatal(err)
	}
	policy := map[string]any{"kind": "room-plugin-policy", "disabledIds": []any{"aevia.board-templates"}}

	actor.handleApgEphemeral(guest, policy)
	if actor.ephemeral.pluginPolicy != nil || len(drainJSONEnvelopes(peer.Send)) != 0 {
		t.Fatal("non-owner room policy was applied or exposed to peers")
	}
	actor.handleApgEphemeral(owner, policy)
	if actor.ephemeral.pluginPolicy == nil {
		t.Fatal("owner's room policy was ignored")
	}
	events := drainJSONEnvelopes(peer.Send)
	if len(events) != 1 || events[0].Data["kind"] != "room-plugin-policy" || events[0].Data["userId"] != owner.UserID {
		t.Fatalf("owner's policy did not reach the peer: %#v", events)
	}
	actor.sendEphemeralSnapshot(guest)
	events = drainJSONEnvelopes(guest.Send)
	if len(events) != 2 || events[1].Data["silent"] != true {
		t.Fatalf("late joiner did not receive the stored policy: %#v", events)
	}
}
