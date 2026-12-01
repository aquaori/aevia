package gateway

import (
	"strings"
	"testing"
)

func TestPluginImageMetadataBoundaries(t *testing.T) {
	valid := func() map[string]any {
		return map[string]any{"kind": "apg-image", "pluginId": "aevia.test", "packageDigest": strings.Repeat("a", 64), "contentHash": strings.Repeat("b", 64), "path": "assets/image.png", "mime": "image/png", "width": 32.0, "height": 32.0}
	}
	if !validPluginImage(valid()) {
		t.Fatal("valid image rejected")
	}
	for _, change := range []map[string]any{{"path": "assets/../image.png"}, {"path": "https://remote/image.png"}, {"mime": "image/svg+xml"}, {"width": 4097.0}, {"height": 1.5}, {"contentHash": "forged"}} {
		asset := valid()
		for k, v := range change {
			asset[k] = v
		}
		if validPluginImage(asset) {
			t.Fatalf("accepted invalid asset: %v", change)
		}
	}
	if validPluginComponent(map[string]any{"componentId": "one", "componentType": "card", "schemaVersion": 1.0, "pluginId": "aevia.test", "packageDigest": strings.Repeat("a", 64), "data": map[string]any{}, "fallback": []any{map[string]any{"elementKind": "component"}}}) {
		t.Fatal("recursive component accepted")
	}
}
