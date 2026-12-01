package gateway

import (
	"strings"
	"testing"

	"collaborative-whiteboard/apps/backend/internal/apg"
)

func TestApgEphemeralPermissionAndSizeLimit(t *testing.T) {
	if !isRealtimeEvent("apg-ephemeral") {
		t.Fatal("expected apg-ephemeral to be classified as realtime event")
	}

	client := &wsClient{}
	if !client.validateIncoming("apg-ephemeral", map[string]any{"kind": "reaction-burst", "emoji": "🎉"}) {
		t.Fatal("expected small apg-ephemeral payload to pass validation")
	}
	if client.validateIncoming("apg-ephemeral", map[string]any{"kind": "cursor-chat", "text": strings.Repeat("a", 2500)}) {
		t.Fatal("expected oversized apg-ephemeral payload to be rejected")
	}

	manifestJSON := []byte(`{
		"manifestVersion": 2,
		"apiVersion": 1,
		"id": "aevia.cursor-reactions",
		"name": "Cursor Chat & Reactions",
		"version": "1.0.0",
		"scope": "user",
		"main": "main.js",
		"permissions": ["realtime.ephemeral", "ui.preview"],
		"contributes": {
			"commands": [{"id": "chat", "label": "Cursor Chat", "shortcut": "Alt+Shift+6"}]
		}
	}`)
	if _, err := apg.ValidateManifestJSON(manifestJSON); err != nil {
		t.Fatalf("expected realtime.ephemeral manifest to validate: %v", err)
	}
}
