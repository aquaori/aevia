package room

import "collaborative-whiteboard/apps/backend/internal/domain"

func nativeDescriptorEnabled(client ClientInfo, descriptor map[string]any) bool {
	id := ""
	switch domain.String(descriptor["elementKind"]) {
	case "path":
		id = "aevia.native-brushes"
	case "shape":
		id = "aevia.native-shapes"
	case "text", "sticky":
		id = "aevia.native-text"
	case "sticker":
		id = "aevia.native-stickers"
	case "component":
		component, _ := descriptor["component"].(map[string]any)
		fallback, _ := component["fallback"].([]any)
		for _, raw := range fallback {
			child, _ := raw.(map[string]any)
			if !nativeDescriptorEnabled(client, child) {
				return false
			}
		}
	}
	return id == "" || client.NativePluginEnabled(id)
}

func nativeCommandEnabled(client ClientInfo, cmd domain.Command) bool {
	if client.NativePluginEnabled == nil {
		return true
	} // Direct actor unit fixtures have no gateway policy.
	op := sceneOperation(cmd)
	switch domain.String(op["kind"]) {
	case "element.create", "component.replace":
		payload, _ := op["payload"].(map[string]any)
		descriptor, _ := payload["descriptor"].(map[string]any)
		return nativeDescriptorEnabled(client, descriptor)
	case "element.append":
		return client.NativePluginEnabled("aevia.native-brushes")
	case "text.patch":
		return client.NativePluginEnabled("aevia.native-text")
	case "element.erase":
		return client.NativePluginEnabled("aevia.native-eraser")
	}
	return true
}
