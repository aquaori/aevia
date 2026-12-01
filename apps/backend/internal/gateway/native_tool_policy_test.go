package gateway

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"testing"
	"time"

	"collaborative-whiteboard/apps/backend/internal/protocol"
	"github.com/coder/websocket"
)

func TestNativeBrushRevocationRejectsJSONBinaryAndBatchWithoutLosingHistory(t *testing.T) {
	dir := t.TempDir()
	server, _ := newTestServerAtPathWithAPG(t, filepath.Join(t.TempDir(), "policy.sqlite"), dir)
	const roomID = "807711"
	do(t, server, "POST", "/create-room", map[string]any{"roomId": roomID, "roomName": "Policy"}, "")
	_, joined := do(t, server, "POST", "/join-room", map[string]any{"roomId": roomID, "userName": "Guest"}, "")
	token := joined.Data["sessionToken"].(string)
	client := dialGatewayWebsocket(t, server, token)
	defer client.Close(websocket.StatusNormalClosure, "done")
	meta := readGatewayWSType(t, client, "init-meta")
	userID := meta.Data["userId"].(string)
	readGatewayWSType(t, client, "init-complete")
	writeGatewayWSJSON(t, client, testScenePush("before-disable", userID, roomID))
	readGatewayWSType(t, client, "ack.accepted")
	if err := os.MkdirAll(filepath.Join(dir, "disabled"), 0700); err != nil {
		t.Fatal(err)
	}
	active, disabled := filepath.Join(dir, "aevia.native-brushes.apg"), filepath.Join(dir, "disabled", "aevia.native-brushes.apg")
	if err := os.Rename(active, disabled); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	checkRejected := func() {
		t.Helper()
		if got := readGatewayWSType(t, client, "op-rejected"); got.Data["code"] != "PLUGIN_DISABLED" {
			t.Fatalf("unexpected rejection: %+v", got)
		}
	}
	writeGatewayWSJSON(t, client, testScenePush("forged-create", userID, roomID))
	checkRejected()
	message := testScenePush("forged-append", userID, roomID)
	data := message["data"].(map[string]any)
	op := data["cmd"].(map[string]any)["sceneOperation"].(map[string]any)
	op["kind"] = "element.append"
	op["elementId"] = "element-before-disable"
	op["payload"] = map[string]any{"sourceStart": 1, "points": []any{}, "isComplete": true}
	metadata, _ := json.Marshal(data)
	frame := make([]byte, 12+len(metadata)+32)
	binary.BigEndian.PutUint32(frame, protocol.SceneAppendMagic)
	binary.BigEndian.PutUint32(frame[4:], uint32(len(metadata)))
	binary.BigEndian.PutUint32(frame[8:], 1)
	copy(frame[12:], metadata)
	for i, value := range []float64{.3, .4, .5, 2} {
		binary.BigEndian.PutUint64(frame[12+len(metadata)+8*i:], math.Float64bits(value))
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := client.Write(ctx, websocket.MessageBinary, frame); err != nil {
		t.Fatal(err)
	}
	checkRejected()
	batchCmd := testScenePush("forged-member", userID, roomID)["data"].(map[string]any)["cmd"]
	writeGatewayWSJSON(t, client, map[string]any{"type": "scene-batch", "data": map[string]any{"batchId": "forged-batch", "commands": []any{batchCmd}}})
	checkRejected()
	if code, _ := do(t, server, "POST", "/api/apg/catalog", map[string]any{"enabled": true}, token); code != 405 {
		t.Fatalf("guest management returned %d", code)
	}
	later := dialGatewayWebsocket(t, server, token)
	defer later.Close(websocket.StatusNormalClosure, "done")
	readGatewayWSType(t, later, "init-meta")
	ids := readGatewayInitCommandIDs(t, later)
	if len(ids) != 1 || ids[0] != "before-disable" {
		t.Fatalf("disabled writes changed history: %v", ids)
	}
	if err := os.Rename(disabled, active); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	writeGatewayWSJSON(t, client, testScenePush("after-enable", userID, roomID))
	readGatewayWSType(t, client, "ack.accepted")
}
