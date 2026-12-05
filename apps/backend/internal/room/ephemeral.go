package room

import (
	"context"
	"time"
)

type ephemeralState struct {
	timer            map[string]any
	dotVote          map[string]any
	dotVoteDots      []map[string]any
	poll             map[string]any
	pollVotes        map[string]map[string]any
	spotlight        map[string]any
	spotlightOwnerID string
	pluginPolicy     map[string]any
	commentPins      []map[string]any
}

func cloneAnyMap(src map[string]any) map[string]any {
	if src == nil {
		return nil
	}
	dst := make(map[string]any, len(src))
	for k, v := range src {
		dst[k] = v
	}
	return dst
}

func (a *Actor) isRoomOwner(client ClientInfo) bool {
	if !client.Account || a.store == nil {
		return false
	}
	role, banned, err := a.store.MemberRole(context.Background(), a.roomID, client.UserID)
	return err == nil && !banned && role == "owner"
}

func (a *Actor) isAuthorizedToStop(session map[string]any, client ClientInfo) bool {
	if session == nil || a.isRoomOwner(client) {
		return true
	}
	initiatorID, _ := session["initiatorId"].(string)
	if initiatorID == "" {
		initiatorID, _ = session["userId"].(string)
	}
	return initiatorID == "" || initiatorID == client.UserID
}

func (a *Actor) handleApgEphemeral(client ClientInfo, raw map[string]any) {
	payload := withTrustedIdentity(client, raw)
	kind, _ := payload["kind"].(string)
	action, _ := payload["action"].(string)

	switch kind {
	case "studio-timer":
		switch action {
		case "start":
			payload["initiatorId"] = client.UserID
			payload["initiatorName"] = client.UserName
			a.ephemeral.timer = cloneAnyMap(payload)
		case "stop":
			if !a.isAuthorizedToStop(a.ephemeral.timer, client) {
				return
			}
			a.ephemeral.timer = nil
		}

	case "dot-vote":
		switch action {
		case "start":
			payload["initiatorId"] = client.UserID
			payload["initiatorName"] = client.UserName
			a.ephemeral.dotVote = cloneAnyMap(payload)
			a.ephemeral.dotVoteDots = nil
		case "clear", "stop":
			if !a.isAuthorizedToStop(a.ephemeral.dotVote, client) {
				return
			}
			a.ephemeral.dotVote = nil
			a.ephemeral.dotVoteDots = nil
		}

	case "dot-vote-add":
		if a.ephemeral.dotVote != nil && len(a.ephemeral.dotVoteDots) < 500 {
			a.ephemeral.dotVoteDots = append(a.ephemeral.dotVoteDots, cloneAnyMap(payload))
		}

	case "dot-vote-remove":
		if dotID, _ := payload["dotId"].(string); dotID != "" && len(a.ephemeral.dotVoteDots) > 0 {
			filtered := a.ephemeral.dotVoteDots[:0]
			for _, d := range a.ephemeral.dotVoteDots {
				if id, _ := d["dotId"].(string); id != dotID {
					filtered = append(filtered, d)
				}
			}
			a.ephemeral.dotVoteDots = filtered
		}

	case "poll-vote":
		switch action {
		case "start":
			payload["initiatorId"] = client.UserID
			payload["initiatorName"] = client.UserName
			a.ephemeral.poll = cloneAnyMap(payload)
			a.ephemeral.pollVotes = make(map[string]map[string]any)
		case "clear", "stop":
			if !a.isAuthorizedToStop(a.ephemeral.poll, client) {
				return
			}
			a.ephemeral.poll = nil
			a.ephemeral.pollVotes = nil
		}

	case "poll-vote-cast":
		if a.ephemeral.poll == nil {
			return
		}
		if a.ephemeral.pollVotes == nil {
			a.ephemeral.pollVotes = make(map[string]map[string]any)
		}
		// Lock vote once cast per user so voters cannot peek and switch.
		if _, exists := a.ephemeral.pollVotes[client.UserID]; exists {
			return
		}
		a.ephemeral.pollVotes[client.UserID] = cloneAnyMap(payload)

	case "spotlight-pos":
		if a.ephemeral.spotlightOwnerID != "" && a.ephemeral.spotlightOwnerID != client.UserID {
			// Enforce room-wide spotlight mutual exclusion: bounce current holder back to requester.
			if a.ephemeral.spotlight != nil {
				sendOutbound(client.Send, Outbound{JSON: Envelope{Type: "apg-ephemeral", Data: cloneAnyMap(a.ephemeral.spotlight)}})
			}
			return
		}
		a.ephemeral.spotlightOwnerID = client.UserID
		a.ephemeral.spotlight = cloneAnyMap(payload)

	case "spotlight-clear":
		if a.ephemeral.spotlightOwnerID != client.UserID && !a.isRoomOwner(client) {
			return
		}
		a.ephemeral.spotlightOwnerID = ""
		a.ephemeral.spotlight = nil

	case "room-plugin-policy":
		if !a.isRoomOwner(client) {
			return
		}
		a.ephemeral.pluginPolicy = cloneAnyMap(payload)

	case "cursor-chat":
		if text, _ := payload["text"].(string); text != "" && len(a.ephemeral.commentPins) < 200 {
			a.ephemeral.commentPins = append(a.ephemeral.commentPins, cloneAnyMap(payload))
		}
	}

	a.broadcastExcept(client.ID, Envelope{Type: "apg-ephemeral", Data: payload}, nil)
}

func (a *Actor) sendEphemeralSnapshot(client ClientInfo) {
	if a.ephemeral.pluginPolicy != nil {
		policyCopy := cloneAnyMap(a.ephemeral.pluginPolicy)
		policyCopy["silent"] = true
		sendOutbound(client.Send, Outbound{JSON: Envelope{Type: "apg-ephemeral", Data: policyCopy}})
	}
	if a.ephemeral.timer != nil {
		if endsAt, ok := a.ephemeral.timer["endsAt"].(float64); !ok || int64(endsAt) > time.Now().UnixMilli() {
			sendOutbound(client.Send, Outbound{JSON: Envelope{Type: "apg-ephemeral", Data: cloneAnyMap(a.ephemeral.timer)}})
		} else {
			a.ephemeral.timer = nil
		}
	}
	if a.ephemeral.dotVote != nil {
		sendOutbound(client.Send, Outbound{JSON: Envelope{Type: "apg-ephemeral", Data: cloneAnyMap(a.ephemeral.dotVote)}})
		for _, dot := range a.ephemeral.dotVoteDots {
			sendOutbound(client.Send, Outbound{JSON: Envelope{Type: "apg-ephemeral", Data: cloneAnyMap(dot)}})
		}
	}
	if a.ephemeral.poll != nil {
		sendOutbound(client.Send, Outbound{JSON: Envelope{Type: "apg-ephemeral", Data: cloneAnyMap(a.ephemeral.poll)}})
		for _, vote := range a.ephemeral.pollVotes {
			sendOutbound(client.Send, Outbound{JSON: Envelope{Type: "apg-ephemeral", Data: cloneAnyMap(vote)}})
		}
	}
	if a.ephemeral.spotlight != nil {
		sendOutbound(client.Send, Outbound{JSON: Envelope{Type: "apg-ephemeral", Data: cloneAnyMap(a.ephemeral.spotlight)}})
	}
	for _, pin := range a.ephemeral.commentPins {
		sendOutbound(client.Send, Outbound{JSON: Envelope{Type: "apg-ephemeral", Data: cloneAnyMap(pin)}})
	}
}

func (a *Actor) releaseClientEphemeral(client ClientInfo) {
	if a.ephemeral.spotlightOwnerID != client.UserID {
		return
	}
	for _, other := range a.state.Clients {
		if other.UserID == client.UserID {
			return
		}
	}
	a.ephemeral.spotlightOwnerID = ""
	a.ephemeral.spotlight = nil
	a.broadcastAll(Envelope{
		Type: "apg-ephemeral",
		Data: map[string]any{
			"kind":     "spotlight-clear",
			"userId":   client.UserID,
			"userName": client.UserName,
		},
	}, nil)
}
