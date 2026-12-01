package room

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"

	"collaborative-whiteboard/apps/backend/internal/domain"
)

var ErrClientUpgradeRequired = errors.New("client upgrade required")

func (a *Actor) handleSceneBatch(client ClientInfo, data map[string]any) {
	id := domain.String(data["batchId"])
	raw, ok := data["commands"].([]any)
	if id == "" || !ok || len(raw) < 1 || len(raw) > 8 {
		a.reject(client, "scene-batch", "INVALID_BATCH", "A batch must contain 1..8 operations.", id)
		return
	}
	commands := make([]domain.Command, 0, len(raw))
	seen := make(map[string]bool)
	group := ""
	page := -1
	required := []string{"scene-batch-v1"}
	for _, value := range raw {
		cmd := commandFromData(value)
		if cmd == nil || seen[cmd.ID()] {
			a.reject(client, "scene-batch", "INVALID_BATCH", "Duplicate or invalid operation.", id)
			return
		}
		cmd.SetIdentity(client.UserID, a.roomID)
		op := sceneOperation(cmd)
		kind := domain.String(op["kind"])
		if kind != "element.create" && kind != "component.replace" {
			a.reject(client, "scene-batch", "INVALID_BATCH", "Batch members must create or replace native components.", id)
			return
		}
		p, valid := cmd.PageID()
		g := domain.String(op["historyGroupId"])
		if len(commands) == 0 {
			page = p
			group = g
		}
		owners := a.state.historyGroupOwners[g]
		if !valid || p != page || g == "" || g != group || (len(owners) > 0 && (len(owners) != 1 || owners[client.UserID] == 0)) {
			a.reject(client, "scene-batch", "FORBIDDEN", "Invalid batch page or history ownership.", id)
			return
		}
		payload, _ := op["payload"].(map[string]any)
		descriptor, _ := payload["descriptor"].(map[string]any)
		if domain.String(descriptor["elementKind"]) == "image" {
			required = append(required, "scene-image-v1")
		}
		if domain.String(descriptor["elementKind"]) == "component" || kind == "component.replace" {
			required = append(required, "scene-component-v1")
			component, _ := descriptor["component"].(map[string]any)
			fallback, _ := component["fallback"].([]any)
			for _, raw := range fallback {
				child, _ := raw.(map[string]any)
				if domain.String(child["elementKind"]) == "image" {
					required = append(required, "scene-image-v1")
				}
			}
		}

		seen[cmd.ID()] = true
		commands = append(commands, cmd)
	}
	encoded, err := json.Marshal(commands)
	if err != nil {
		return
	}
	hash := sha256.Sum256(encoded)
	digest := hex.EncodeToString(hash[:])
	old, exists, err := a.store.SceneBatch(context.Background(), a.roomID, id)
	if err != nil {
		a.reject(client, "scene-batch", "DB_READ_FAILED", "Cannot verify batch identity.", id)
		return
	}
	if exists {
		if old.UserID != client.UserID || old.Digest != digest {
			a.reject(client, "scene-batch", "DUPLICATE_OPERATION", "Batch identity conflicts with an earlier commit.", id)
			return
		}
		a.ack(client, "accepted", map[string]any{"cmdId": id, "opId": id, "roomSeq": old.RoomSeq})
		return
	}
	for _, command := range commands {
		if !nativeCommandEnabled(client, command) {
			a.reject(client, "scene-batch", "PLUGIN_DISABLED", "部署管理员已停用此工具插件。", id)
			return
		}
		op := sceneOperation(command)
		kind := domain.String(op["kind"])
		payload, _ := op["payload"].(map[string]any)
		descriptor, _ := payload["descriptor"].(map[string]any)
		if kind == "component.replace" {
			var current domain.Command
			for _, candidate := range a.state.Commands {
				previous := sceneOperation(candidate)
				if domain.String(previous["elementId"]) != domain.String(op["elementId"]) || (domain.String(previous["kind"]) != "element.create" && domain.String(previous["kind"]) != "component.replace") {
					continue
				}
				if current == nil || compareSceneOrder(commandSceneOrder(candidate), commandSceneOrder(current)) > 0 {
					current = candidate
				}
			}
			if current == nil {
				a.reject(client, "scene-batch", "INVALID_COMPONENT", "Component does not exist.", id)
				return
			}
			previousPayload, _ := sceneOperation(current)["payload"].(map[string]any)
			previousDescriptor, _ := previousPayload["descriptor"].(map[string]any)
			previousComponent, _ := previousDescriptor["component"].(map[string]any)
			component, _ := descriptor["component"].(map[string]any)
			oldVersion, _ := domain.Int(previousComponent["schemaVersion"])
			newVersion, _ := domain.Int(component["schemaVersion"])
			if previousComponent == nil || domain.String(previousComponent["componentId"]) != domain.String(component["componentId"]) || domain.String(previousComponent["componentType"]) != domain.String(component["componentType"]) || domain.String(previousComponent["pluginId"]) != domain.String(component["pluginId"]) || newVersion < oldVersion {
				a.reject(client, "scene-batch", "INVALID_COMPONENT", "Component identity or version conflicts with its history.", id)
				return
			}
		}
	}
	for _, command := range commands {
		if _, exists := a.state.Commands[command.ID()]; exists {
			a.reject(client, "scene-batch", "DUPLICATE_OPERATION", "Operation identity already exists.", id)
			return
		}
	}
	for _, capability := range required {
		if !client.Capabilities[capability] {
			a.reject(client, "scene-batch", "UPGRADE_REQUIRED", "Update this client before using the feature.", id)
			return
		}
		for _, peer := range a.state.Clients {
			if !peer.Capabilities[capability] {
				a.reject(client, "scene-batch", "UPGRADE_REQUIRED", "An online room client needs an update before this feature can be used.", id)
				return
			}
		}
	}
	if !a.ensureWritable(client, "scene-batch", id) {
		return
	}
	seq := a.state.RoomSeq + 1
	for _, command := range commands {
		command.Set("roomSeq", seq)
	}
	if err := a.store.SaveSceneBatch(a.roomID, id, client.UserID, digest, commands, seq, required); err != nil {
		a.enterReadOnly("batch persistence failed", err)
		a.reject(client, "scene-batch", "DB_WRITE_FAILED", "Batch was not committed.", id)
		return
	}
	a.state.RoomSeq = seq
	if a.requiredCapabilities == nil {
		a.requiredCapabilities = make(map[string]bool)
	}
	for _, capability := range required {
		a.requiredCapabilities[capability] = true
	}
	for _, command := range commands {
		a.state.UpsertCommand(command)
		a.metrics.Commands.Add(1)
	}
	result := map[string]any{"batchId": id, "cmdId": id, "opId": id, "roomSeq": seq, "commands": commands}
	a.recordAndBroadcast(client.ID, "scene-batch", result, Envelope{Type: "scene-batch", Data: result}, nil)
	a.ack(client, "accepted", result)
}
