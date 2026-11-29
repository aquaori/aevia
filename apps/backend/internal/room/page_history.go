package room

import (
	"context"
	"encoding/json"
	"sort"
	"time"

	"collaborative-whiteboard/apps/backend/internal/domain"
)

// Reserve at least two shared snapshot slots for joins and page changes.
var pageHistorySlots = make(chan struct{}, 2)

type pageHistorySession struct {
	id     string
	cancel context.CancelFunc
	ack    chan int
}

func (a *Actor) cancelPageHistory(clientID ClientID) {
	if session := a.historySessions[clientID]; session != nil {
		session.cancel()
		delete(a.historySessions, clientID)
	}
}

func (a *Actor) controlPageHistory(client ClientInfo, kind string, data map[string]any) {
	session := a.historySessions[client.ID]
	if session == nil || session.id != domain.String(data["requestId"]) {
		return
	}
	if kind == "page-history-cancel" {
		a.cancelPageHistory(client.ID)
		return
	}
	index, valid := domain.Int(data["chunkIndex"])
	if !valid || index < 0 {
		return
	}
	select {
	case session.ack <- index:
	default:
	}
}

// Pin sequence ownership on the actor; decode/filter/sort only on the background reader.
func (a *Actor) loadPageHistory(client ClientInfo, data map[string]any) {
	requestID := domain.String(data["requestId"])
	page, ok := domain.Int(data["pageId"])
	if requestID == "" || !ok || page != client.PageID {
		return
	}
	a.cancelPageHistory(client.ID)
	ctx, cancel := context.WithCancel(context.Background())
	session := &pageHistorySession{id: requestID, cancel: cancel, ack: make(chan int, 1)}
	if a.historySessions == nil {
		a.historySessions = make(map[ClientID]*pageHistorySession)
	}
	a.historySessions[client.ID] = session
	version := a.state.RoomSeq
	watermark, cleared := a.state.ClearBefore[page]
	flow := domain.String(data["flowControl"]) == "page-history-flow-v1"
	requestedVersion, validVersion := domain.Int(data["snapshotVersion"])
	cursor := domain.String(data["cursor"])
	resumed := validVersion && uint64(requestedVersion) == version && cursor != ""
	failed := func() {
		sendStreamOutbound(&streamSender{out: client.Send, done: client.Done, abort: client.Abort, wait: true}, Outbound{JSON: Envelope{Type: "page-history-failed", Data: map[string]any{"requestId": requestID, "pageId": page}}})
	}
	if !cleared {
		go func() {
			defer cancel()
			sender := &streamSender{out: client.Send, done: ctx.Done(), abort: client.Abort, wait: true}
			sendStreamOutbound(sender, Outbound{JSON: Envelope{Type: "page-history-meta", Data: map[string]any{"requestId": requestID, "pageId": page, "snapshotVersion": version, "resumed": false}}})
			sendStreamOutbound(sender, Outbound{JSON: Envelope{Type: "page-history-complete", Data: map[string]any{"requestId": requestID, "pageId": page}}})
		}()
		return
	}
	select {
	case pageHistorySlots <- struct{}{}:
	default:
		cancel()
		go failed()
		return
	}
	snapshot, readCtx, readCancel, err := a.pinSnapshotFor(2 * time.Minute)
	if err != nil {
		<-pageHistorySlots
		cancel()
		go failed()
		return
	}
	go func() {
		defer func() { snapshot.Close(); readCancel(); cancel(); <-snapshotSlots; <-pageHistorySlots }()
		// Link cancellation to the query and to the socket without touching actor-owned maps.
		stop := context.AfterFunc(ctx, readCancel)
		defer stop()
		go func() {
			select {
			case <-client.Done:
				cancel()
			case <-readCtx.Done():
				cancel()
			case <-ctx.Done():
			}
		}()
		sender := &streamSender{out: client.Send, done: ctx.Done(), abort: client.Abort, wait: true}
		all, err := snapshot.Commands(readCtx)
		if err != nil {
			if ctx.Err() == nil {
				failed()
			}
			return
		}
		byID := make(map[string]domain.Command, len(all))
		for _, cmd := range all {
			byID[cmd.ID()] = cmd
		}
		clearBefore := map[int]sceneOrderKey{page: watermark}
		hidden := hiddenClearedPaths(byID, clearBefore)
		commands := make([]domain.Command, 0)
		for _, cmd := range all {
			p, valid := cmd.PageID()
			if valid && p == page && (!commandVisibleAfterClear(cmd, clearBefore) || isHiddenPathAppend(cmd, hidden)) && (!resumed || cmd.ID() > cursor) {
				commands = append(commands, cmd)
			}
		}
		sort.Slice(commands, func(i, j int) bool { return commands[i].ID() < commands[j].ID() })
		sendStreamOutbound(sender, Outbound{JSON: Envelope{Type: "page-history-meta", Data: map[string]any{"requestId": requestID, "pageId": page, "snapshotVersion": version, "resumed": resumed}}})
		for start, chunkIndex := 0, 0; start < len(commands); chunkIndex++ {
			end, bytes := start, 0
			for end < len(commands) && end-start < 32 {
				encoded, err := json.Marshal(commands[end])
				if err != nil {
					failed()
					return
				}
				if end > start && bytes+len(encoded) > 64*1024 {
					break
				}
				bytes += len(encoded)
				end++
			}
			sendStreamOutbound(sender, Outbound{JSON: Envelope{Type: "page-history-chunk", Data: map[string]any{"requestId": requestID, "pageId": page, "chunkIndex": chunkIndex, "cursor": commands[end-1].ID(), "commands": commands[start:end]}}})
			if sender.failed {
				return
			}
			if flow {
				timer := time.NewTimer(30 * time.Second)
				accepted := false
				for !accepted {
					select {
					case index := <-session.ack:
						accepted = index == chunkIndex
					case <-ctx.Done():
						timer.Stop()
						return
					case <-timer.C:
						failed()
						cancel()
						return
					}
				}
				timer.Stop()
			}
			// Flow-control credit must stay below its independent gateway budget.
			select {
			case <-ctx.Done():
				return
			case <-time.After(time.Millisecond):
			}
			start = end
		}
		sendStreamOutbound(sender, Outbound{JSON: Envelope{Type: "page-history-complete", Data: map[string]any{"requestId": requestID, "pageId": page}}})
	}()
}
