package gateway

import (
	"bytes"
	"collaborative-whiteboard/apps/backend/internal/domain"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"strings"

	"collaborative-whiteboard/apps/backend/internal/apg"
	_ "golang.org/x/image/webp"
)

func validPluginImage(raw any) bool {
	a, ok := raw.(map[string]any)
	if !ok {
		return false
	}
	mime := stringValue(a["mime"])
	path := stringValue(a["path"])
	width, wok := finiteNumber(a["width"])
	height, hok := finiteNumber(a["height"])
	return stringValue(a["kind"]) == "apg-image" && stringValue(a["pluginId"]) != "" && apg.ValidDigest(stringValue(a["packageDigest"])) && apg.ValidDigest(stringValue(a["contentHash"])) &&
		strings.HasPrefix(path, "assets/") && !strings.Contains(path, "..") && !strings.Contains(path, "\\") && (mime == "image/png" || mime == "image/jpeg" || mime == "image/webp") && wok && hok && width >= 1 && height >= 1 && width <= 4096 && height <= 4096 && width == float64(int(width)) && height == float64(int(height))
}

func validPluginComponent(raw any) bool {
	c, ok := raw.(map[string]any)
	if !ok {
		return false
	}
	version, ok := finiteNumber(c["schemaVersion"])
	if !ok || version < 1 || version > 1000 || version != float64(int(version)) || !validID(c["componentId"]) || !validID(c["componentType"]) || stringValue(c["pluginId"]) == "" || !apg.ValidDigest(stringValue(c["packageDigest"])) {
		return false
	}
	data, err := json.Marshal(c["data"])
	if err != nil || len(data) > 16384 {
		return false
	}
	fallback, ok := c["fallback"].([]any)
	if !ok || len(fallback) < 1 || len(fallback) > 8 {
		return false
	}
	for _, raw := range fallback {
		d, ok := raw.(map[string]any)
		if !ok {
			return false
		}
		kind := stringValue(d["elementKind"])
		if kind == "component" || kind == "path" {
			return false
		}
		if _, _, ok := validateScenePayload("element.create", map[string]any{"descriptor": d}); !ok {
			return false
		}
	}
	return true
}

func (c *wsClient) validatePluginDescriptor(descriptor map[string]any) error {
	var id, digest string
	if stringValue(descriptor["elementKind"]) == "image" {
		a, _ := descriptor["asset"].(map[string]any)
		id = stringValue(a["pluginId"])
		digest = stringValue(a["packageDigest"])
	} else {
		component, _ := descriptor["component"].(map[string]any)
		id = stringValue(component["pluginId"])
		digest = stringValue(component["packageDigest"])
	}
	trust, err := apg.LoadTrustStore(c.apgConfig.APGTrustStore)
	if err != nil {
		return err
	}
	catalog, err := apg.LoadCatalogWithTrust(c.apgConfig.APGDir, trust, apg.TrustPolicy(c.apgConfig.APGTrustPolicy))
	if err != nil {
		return err
	}
	authorized := false
	for _, plugin := range catalog.Plugins {
		if plugin.Manifest.ID != id || plugin.Digest != digest || !plugin.Enabled || plugin.Manifest.Scope != "system" {
			continue
		}
		for _, permission := range plugin.Manifest.Permissions {
			if permission == "scene.write" {
				authorized = true
			}
		}
	}
	if !authorized {
		return errors.New("plugin is disabled, untrusted or lacks scene.write")
	}
	if stringValue(descriptor["elementKind"]) == "component" {
		component := descriptor["component"].(map[string]any)
		for _, raw := range component["fallback"].([]any) {
			d := raw.(map[string]any)
			if stringValue(d["elementKind"]) == "image" {
				if err := c.validatePluginDescriptor(d); err != nil {
					return err
				}
			}
		}
		return nil
	}
	a := descriptor["asset"].(map[string]any)
	data, err := apg.ReadArchivedAsset(c.apgConfig.APGDir, digest, stringValue(a["path"]))
	if err != nil {
		return err
	}
	if len(data) > 4*1024*1024 {
		return errors.New("image exceeds byte budget")
	}
	hash := sha256.Sum256(data)
	if hex.EncodeToString(hash[:]) != stringValue(a["contentHash"]) {
		return errors.New("image content hash mismatch")
	}
	config, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return err
	}
	mime := map[string]string{"png": "image/png", "jpeg": "image/jpeg", "webp": "image/webp"}[format]
	if config.Width != intValue(a["width"]) || config.Height != intValue(a["height"]) || mime != stringValue(a["mime"]) {
		return errors.New("image dimensions or format mismatch")
	}
	return nil
}

// An exact durable retry must remain acknowledgeable after disabling or upgrading
// the package. The actor independently checks the same author and content digest.
func (c *wsClient) committedSceneBatch(data map[string]any) bool {
	if c.store == nil {
		return false
	}
	old, exists, err := c.store.SceneBatch(context.Background(), c.claims.RoomID, stringValue(data["batchId"]))
	if err != nil || !exists || old.UserID != c.claims.UserID {
		return false
	}
	raw, _ := data["commands"].([]any)
	commands := make([]domain.Command, 0, len(raw))
	for _, value := range raw {
		fields, ok := value.(map[string]any)
		if !ok {
			return false
		}
		cmd := domain.NewCommand(fields)
		cmd.SetIdentity(c.claims.UserID, c.claims.RoomID)
		commands = append(commands, cmd)
	}
	encoded, err := json.Marshal(commands)
	if err != nil {
		return false
	}
	hash := sha256.Sum256(encoded)
	return old.Digest == hex.EncodeToString(hash[:])
}
func (c *wsClient) validatePluginDescriptorForWrite(descriptor map[string]any, committedRetry bool) error {
	if committedRetry {
		return nil
	}
	return c.validatePluginDescriptor(descriptor)
}
