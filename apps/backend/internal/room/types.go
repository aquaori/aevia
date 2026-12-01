package room

import (
	"encoding/json"

	"collaborative-whiteboard/apps/backend/internal/domain"
)

type ClientID string

type ClientInfo struct {
	NativePluginEnabled func(string) bool
	Capabilities        map[string]bool
	ID                  ClientID
	UserID              string
	UserName            string
	Account             bool
	PageID              int
	Epoch               uint64
	Send                chan Outbound
	Abort               func()
	Done                <-chan struct{}
}

type Outbound struct {
	JSON        any
	Text        []byte
	Binary      []byte
	Close       bool
	Bytes       int
	Frozen      bool
	Stream      *InitStream
	StreamReady <-chan *InitStream
}

type Envelope struct {
	Type     string         `json:"type"`
	PushType string         `json:"pushType,omitempty"`
	Data     map[string]any `json:"data"`
}

type InitStream struct {
	SnapshotVersion int
	Meta            map[string]any
	RenderChunks    []RenderChunk
	CommandChunks   []CommandChunk
	prepareCommands func() []CommandChunk
}

type RenderChunk struct {
	ChunkIndex   int
	IsLast       bool
	Points       []domain.FlatPoint
	LamportStart any
	LamportEnd   any
}

type CommandChunk struct {
	ChunkIndex int
	IsLast     bool
	Commands   []domain.Command
	encoded    []json.RawMessage
}

type PageChangeRequest struct {
	RequestID           int
	PrevPageID          *int
	NextPageID          *int
	PageID              *int
	ClientLoadedPageIDs []int
}

type DeltaEvent struct {
	RoomSeq  uint64
	Type     string
	PushType string
	Data     map[string]any
	Binary   []byte
}
