package room

import (
	"collaborative-whiteboard/apps/backend/internal/domain"
	"testing"
)

func TestNativePolicyBlocksNewPrimitivesButPreservesHistoryControls(t *testing.T) {
	off := ClientInfo{NativePluginEnabled: func(string) bool { return false }}
	makeCommand := func(kind string, payload map[string]any) domain.Command {
		return domain.NewCommand(map[string]any{"type": "scene-op", "sceneOperation": map[string]any{"kind": kind, "payload": payload}})
	}
	for _, kind := range []string{"path", "shape", "text", "sticky", "sticker"} {
		cmd := makeCommand("element.create", map[string]any{"descriptor": map[string]any{"elementKind": kind}})
		if nativeCommandEnabled(off, cmd) {
			t.Fatalf("disabled %s still accepted", kind)
		}
	}
	for _, kind := range []string{"element.append", "text.patch", "element.erase"} {
		if nativeCommandEnabled(off, makeCommand(kind, nil)) {
			t.Fatalf("disabled %s still accepted", kind)
		}
	}
	component := makeCommand("component.replace", map[string]any{"descriptor": map[string]any{"elementKind": "component", "component": map[string]any{"fallback": []any{map[string]any{"elementKind": "shape"}}}}})
	if nativeCommandEnabled(off, component) {
		t.Fatal("component fallback bypassed the native policy")
	}
	for _, kind := range []string{"history.toggle", "element.transform", "page.clear"} {
		if !nativeCommandEnabled(off, makeCommand(kind, nil)) {
			t.Fatalf("history/control %s was incorrectly blocked", kind)
		}
	}
}
