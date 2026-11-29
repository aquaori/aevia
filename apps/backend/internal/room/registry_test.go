package room

import (
	"context"
	"encoding/json"
	"path/filepath"
	"testing"
	"time"

	"collaborative-whiteboard/apps/backend/internal/config"
	"collaborative-whiteboard/apps/backend/internal/domain"
	"collaborative-whiteboard/apps/backend/internal/storage"
)

func testConfig(t *testing.T) config.Config {
	t.Helper()
	cfg := config.Config{
		DBPath:                 filepath.Join(t.TempDir(), "test.sqlite"),
		RoomReliableQueue:      64,
		RoomRealtimeQueue:      64,
		ConnectionSendMessages: 64,
		DBBatchSize:            16,
		DBBatchWindow:          time.Millisecond,
		InitCommandChunkSize:   100,
		InitFlatPointChunkSize: 2000,
		InitPreloadPageCount:   2,
		PageCacheRadius:        1,
		WALCheckpointInterval:  time.Hour,
		WALCheckpointBytes:     1 << 30,
		WALTruncateBytes:       1 << 31,
	}
	return cfg
}

func newTestStore(t *testing.T, cfg config.Config) *storage.Store {
	t.Helper()
	store, err := storage.Open(cfg)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { _ = store.Close() })
	if err := store.CreateRoom(context.Background(), domain.Room{
		RoomID: "room-1", Name: "room-1", CreatedAt: domain.NowMillis(), TotalPage: 1,
	}); err != nil {
		t.Fatalf("create room: %v", err)
	}
	return store
}

func TestRegistryGetReturnsSameActor(t *testing.T) {
	cfg := testConfig(t)
	registry := NewRegistry(newTestStore(t, cfg), cfg)
	t.Cleanup(func() { registry.Shutdown(context.Background()) })

	first, err := registry.Get(context.Background(), "room-1")
	if err != nil {
		t.Fatalf("first get: %v", err)
	}
	second, err := registry.Get(context.Background(), "room-1")
	if err != nil {
		t.Fatalf("second get: %v", err)
	}
	if first != second {
		t.Fatal("expected repeated lookups to share one actor")
	}
}

func TestRegistryGetUnknownRoom(t *testing.T) {
	cfg := testConfig(t)
	registry := NewRegistry(newTestStore(t, cfg), cfg)
	t.Cleanup(func() { registry.Shutdown(context.Background()) })

	if _, err := registry.Get(context.Background(), "does-not-exist"); err == nil {
		t.Fatal("expected an error for a room that does not exist")
	}
}

func TestDeletedRoomGetsFreshActorWhenRecreated(t *testing.T) {
	ctx := context.Background()
	cfg := testConfig(t)
	store := newTestStore(t, cfg)
	registry := NewRegistry(store, cfg)
	t.Cleanup(func() { registry.Shutdown(ctx) })
	old, err := registry.Get(ctx, "room-1")
	if err != nil {
		t.Fatal(err)
	}
	if err := registry.Delete(ctx, "room-1"); err != nil {
		t.Fatal(err)
	}
	if !old.Stopped() {
		t.Fatal("old actor remained active")
	}
	if err := store.CreateRoom(ctx, domain.Room{RoomID: "room-1", Name: "new-room", CreatedAt: domain.NowMillis() + 1000, TotalPage: 1}); err != nil {
		t.Fatal(err)
	}
	fresh, err := registry.Get(ctx, "room-1")
	if err != nil {
		t.Fatal(err)
	}
	if fresh == old || fresh.state.Room.Name != "new-room" {
		t.Fatal("recreated room reused old state")
	}
}

func TestRegistryRejectsLoadsDuringDeletion(t *testing.T) {
	cfg := testConfig(t)
	registry := NewRegistry(newTestStore(t, cfg), cfg)
	registry.deleting["room-1"] = true
	if _, err := registry.Get(context.Background(), "room-1"); err != ErrActorStopped {
		t.Fatalf("got %v", err)
	}
}

func TestJoinRejectsGuestRevokedWhileQueued(t *testing.T) {
	cfg := testConfig(t)
	store := newTestStore(t, cfg)
	ctx := context.Background()
	if err := store.CreateGuest(ctx, "room-1", "guest", "editor"); err != nil {
		t.Fatal(err)
	}
	registry := NewRegistry(store, cfg)
	t.Cleanup(func() { registry.Shutdown(ctx) })
	actor, err := registry.Get(ctx, "room-1")
	if err != nil {
		t.Fatal(err)
	}
	// The socket passed its gateway check, then the guest was kicked before the
	// actor processed the already queued join.
	if err := store.UpdateGuest(ctx, "room-1", "owner", "guest", "kick"); err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	defer close(done)
	_, err = actor.Join(ClientInfo{ID: "stale", UserID: "guest", Send: make(chan Outbound, 64), Done: done}, 0, 0)
	if err == nil {
		t.Fatal("revoked guest joined through an already queued request")
	}
}

// TestRegistryReplacesStoppedActor is the regression test for the eviction bug:
// a stopped actor used to stay in the registry map, so every later join was
// handed a dead actor, blocked forever waiting for a reply that could not come,
// and leaked its goroutine plus a connection-limiter slot. A room left empty
// past the idle timeout became permanently unjoinable.
func TestRegistryReplacesStoppedActor(t *testing.T) {
	cfg := testConfig(t)
	registry := NewRegistry(newTestStore(t, cfg), cfg)
	t.Cleanup(func() { registry.Shutdown(context.Background()) })

	stopped, err := registry.Get(context.Background(), "room-1")
	if err != nil {
		t.Fatalf("initial get: %v", err)
	}

	// Force the actor to exit the way idle eviction does.
	stopped.Shutdown(context.Background())
	waitForStopped(t, stopped)

	replacement, err := registry.Get(context.Background(), "room-1")
	if err != nil {
		t.Fatalf("get after stop: %v", err)
	}
	if replacement == stopped {
		t.Fatal("expected a fresh actor after the previous one stopped")
	}
	if replacement.Stopped() {
		t.Fatal("expected the replacement actor to be running")
	}

	// And it must actually serve traffic rather than hang.
	result, err := replacement.Join(testClientInfo(), 0, 0)
	if err != nil {
		t.Fatalf("join replacement: %v", err)
	}
	if result.Room.RoomID != "room-1" {
		t.Fatalf("unexpected join result: %+v", result.Room)
	}
}

// TestJoinOnStoppedActorFailsFast pins the other half of the fix: requests
// against a stopped actor must return an error instead of blocking forever.
func TestJoinOnStoppedActorFailsFast(t *testing.T) {
	cfg := testConfig(t)
	registry := NewRegistry(newTestStore(t, cfg), cfg)
	t.Cleanup(func() { registry.Shutdown(context.Background()) })

	actor, err := registry.Get(context.Background(), "room-1")
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	actor.Shutdown(context.Background())
	waitForStopped(t, actor)

	done := make(chan error, 1)
	go func() {
		_, joinErr := actor.Join(testClientInfo(), 0, 0)
		done <- joinErr
	}()

	select {
	case joinErr := <-done:
		if joinErr == nil {
			t.Fatal("expected joining a stopped actor to fail")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("Join blocked on a stopped actor instead of returning an error")
	}

	if _, err := actor.PageReview(); err == nil {
		t.Fatal("expected PageReview on a stopped actor to fail")
	}
	if _, err := actor.Snapshot(0); err == nil {
		t.Fatal("expected Snapshot on a stopped actor to fail")
	}
}

func TestRegistryStatsExcludesStoppedActors(t *testing.T) {
	cfg := testConfig(t)
	registry := NewRegistry(newTestStore(t, cfg), cfg)
	t.Cleanup(func() { registry.Shutdown(context.Background()) })

	actor, err := registry.Get(context.Background(), "room-1")
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	if len(registry.Stats()) != 1 {
		t.Fatalf("expected one live room in stats, got %d", len(registry.Stats()))
	}

	actor.Shutdown(context.Background())
	waitForStopped(t, actor)
	// lookup drops the stale entry; Stats must not keep reporting dead rooms.
	registry.lookup("room-1")

	if stats := registry.Stats(); len(stats) != 0 {
		t.Fatalf("expected stopped rooms to be dropped from stats, got %v", stats)
	}
}

func testClientInfo() ClientInfo {
	return ClientInfo{
		ID: ClientID("client-1"), UserID: "u1", UserName: "alice",
		Send: make(chan Outbound, 256),
	}
}

func TestSlowInitialSnapshotDoesNotBlockRoom(t *testing.T) {
	cfg := testConfig(t)
	store := newTestStore(t, cfg)
	if err := store.CreateGuest(context.Background(), "room-1", "u1", "editor"); err != nil {
		t.Fatal(err)
	}
	registry := NewRegistry(store, cfg)
	t.Cleanup(func() { registry.Shutdown(context.Background()) })
	actor, err := registry.Get(context.Background(), "room-1")
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	defer close(done)
	client := testClientInfo()
	client.Send = make(chan Outbound, 1)
	client.Done = done
	if _, err = actor.Join(client, 0, 0); err != nil {
		t.Fatal(err)
	}
	reviewed := make(chan error, 1)
	go func() { _, err := actor.PageReview(); reviewed <- err }()
	select {
	case err := <-reviewed:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(time.Second):
		t.Fatal("slow snapshot blocked room actor")
	}
}

func waitForStopped(t *testing.T, actor *Actor) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if actor.Stopped() {
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("actor did not stop in time")
}

func TestNotifyUserPresenceLifecycle(t *testing.T) {
	for _, closeConnection := range []bool{true, false} {
		name := "role change"
		if closeConnection {
			name = "forced leave"
		}
		t.Run(name, func(t *testing.T) {
			watcher := make(chan Outbound, 8)
			target := make(chan Outbound, 8)
			historyCtx, cancel := context.WithCancel(context.Background())
			defer cancel()
			// Isolate notifications from periodic pressure broadcasts.
			a := &Actor{state: NewState(domain.Room{RoomID: "room-1", TotalPage: 1}, nil), pressureLastChecked: time.Now().Add(time.Hour), historySessions: map[ClientID]*pageHistorySession{"target": {cancel: cancel}}}
			a.state.Clients["watcher"] = ClientInfo{ID: "watcher", UserID: "owner", Send: watcher}
			a.state.Clients["target"] = ClientInfo{ID: "target", UserID: "guest", UserName: "Bob", Send: target}
			kind := "role.changed"
			if closeConnection {
				kind = "access.revoked"
			}
			a.handle(notifyUserMessage{UserID: "guest", Type: kind, Role: "viewer", Close: closeConnection})
			if event := <-target; event.JSON.(Envelope).Type != kind {
				t.Fatal("target notice missing")
			}
			if !closeConnection {
				if len(a.state.Clients) != 2 || len(watcher) != 0 || historyCtx.Err() != nil {
					t.Fatal("role change disconnected a member")
				}
				return
			}
			if event := <-target; !event.Close {
				t.Fatal("revoked client was not closed")
			}
			if len(a.state.Clients) != 1 || historyCtx.Err() == nil {
				t.Fatal("forced leave did not remove client and cancel history")
			}
			if len(watcher) != 1 {
				t.Fatalf("expected one membership update, got %d", len(watcher))
			}
			event := <-watcher
			var notice Envelope
			if event.JSON != nil {
				notice = event.JSON.(Envelope)
			} else if err := json.Unmarshal(event.Text, &notice); err != nil {
				t.Fatal(err)
			}
			if notice.Type != "online-count-change" || notice.Data["type"] != "leave" || notice.Data["userId"] != "guest" || notice.Data["userName"] != "Bob" {
				t.Fatalf("invalid leave notice: %+v", notice)
			}
			count, ok := domain.Int(notice.Data["onlineCount"])
			if !ok || count != 1 {
				t.Fatalf("stale online count: %+v", notice)
			}
			a.handleLeave(leaveMessage{ClientID: "target"})
			if len(watcher) != 0 {
				t.Fatal("socket cleanup duplicated leave notice")
			}
		})
	}
}
