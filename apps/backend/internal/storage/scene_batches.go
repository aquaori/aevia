package storage

import (
	"collaborative-whiteboard/apps/backend/internal/domain"
	"context"
	"database/sql"
)

type SceneBatchRecord struct {
	UserID, Digest string
	RoomSeq        uint64
}

func (s *Store) SceneBatch(ctx context.Context, roomID, batchID string) (SceneBatchRecord, bool, error) {
	var record SceneBatchRecord
	err := s.db.QueryRowContext(ctx, `SELECT user_id,digest,room_seq FROM scene_batches WHERE room_id=? AND batch_id=?`, roomID, batchID).Scan(&record.UserID, &record.Digest, &record.RoomSeq)
	if err == sql.ErrNoRows {
		return record, false, nil
	}
	return record, err == nil, err
}

func (s *Store) SaveSceneBatch(roomID, batchID, userID, digest string, commands []domain.Command, seq uint64, capabilities []string) error {
	copied := make([]domain.Command, len(commands))
	for i, command := range commands {
		copied[i] = command.Snapshot()
	}
	return s.writer.enqueue(writeRequest{kind: "scene-batch", roomID: roomID, batchID: batchID, userID: userID, digest: digest, commands: copied, roomSeq: seq, capabilities: capabilities}, true)
}

func (s *Store) RoomCapabilities(ctx context.Context, roomID string) (map[string]bool, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT capability FROM room_capabilities WHERE room_id=?`, roomID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make(map[string]bool)
	for rows.Next() {
		var capability string
		if err := rows.Scan(&capability); err != nil {
			return nil, err
		}
		result[capability] = true
	}
	return result, rows.Err()
}
