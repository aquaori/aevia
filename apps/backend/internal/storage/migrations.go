package storage

import "context"

func (s *Store) migrate(ctx context.Context) error {
	_, err := s.db.ExecContext(ctx, `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA synchronous = NORMAL;

CREATE TABLE IF NOT EXISTS users (
  user_id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  token_version INTEGER NOT NULL DEFAULT 0,
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  session_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  refresh_token_hash TEXT NOT NULL,
  revoked_at INTEGER,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_profiles (
  user_id TEXT PRIMARY KEY,
  nickname TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS rooms (
  room_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  password TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  total_page INTEGER NOT NULL DEFAULT 1,
  durable_seq INTEGER NOT NULL DEFAULT 0,
  policy_version INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS room_members (
  room_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'participant',
  banned_at INTEGER,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(room_id, user_id),
  FOREIGN KEY(room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS room_policies (
  room_id TEXT PRIMARY KEY,
  default_role TEXT NOT NULL DEFAULT 'editor',
  allow_room_code INTEGER NOT NULL DEFAULT 1,
  guest_by_code INTEGER NOT NULL DEFAULT 1,
  guest_by_invite INTEGER NOT NULL DEFAULT 1,
  password_version INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY(room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS room_password_verifications (
  room_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  PRIMARY KEY(room_id, user_id),
  FOREIGN KEY(room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS room_invites (
  invite_id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL,
  creator_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL,
  FOREIGN KEY(room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS room_transfers (
  room_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY(room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS guest_sessions (
  room_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL,
  kicked INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(room_id,user_id),
  FOREIGN KEY(room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS websocket_tickets (
  ticket_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS room_member_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  action TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_room_member_audit_room ON room_member_audit(room_id, id);

CREATE TABLE IF NOT EXISTS room_role_capabilities (
  room_id TEXT NOT NULL,
  role TEXT NOT NULL,
  capability TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(room_id, role, capability),
  FOREIGN KEY(room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS commands (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT NOT NULL,
  cmd_id TEXT NOT NULL,
  page_id INTEGER,
  type TEXT,
  payload TEXT NOT NULL,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1,
  room_seq INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(room_id, cmd_id),
  FOREIGN KEY(room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS apg_room_state (
  room_id TEXT NOT NULL,
  plugin_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 0,
  value TEXT NOT NULL,
  PRIMARY KEY(room_id,plugin_id),
  FOREIGN KEY(room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS server_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS scene_batches (
  room_id TEXT NOT NULL REFERENCES rooms(room_id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  digest TEXT NOT NULL,
  room_seq INTEGER NOT NULL,
  PRIMARY KEY(room_id,batch_id)
);
CREATE TABLE IF NOT EXISTS room_capabilities (
  room_id TEXT NOT NULL REFERENCES rooms(room_id) ON DELETE CASCADE,
  capability TEXT NOT NULL,
  PRIMARY KEY(room_id,capability)
);

CREATE INDEX IF NOT EXISTS idx_commands_room_id_id ON commands(room_id, id);
CREATE INDEX IF NOT EXISTS idx_commands_room_id_cmd_id ON commands(room_id, cmd_id);
CREATE INDEX IF NOT EXISTS idx_commands_room_page ON commands(room_id, page_id);
`)
	if err != nil {
		return err
	}
	// Existing deployments predate shared-state schema versioning; add the column in place.
	var hasColumn int
	if err := s.db.QueryRowContext(ctx, "SELECT COUNT(*) FROM pragma_table_info('apg_room_state') WHERE name='schema_version'").Scan(&hasColumn); err != nil {
		return err
	}
	if hasColumn == 0 {
		if _, err := s.db.ExecContext(ctx, "ALTER TABLE apg_room_state ADD COLUMN schema_version INTEGER NOT NULL DEFAULT 0"); err != nil {
			return err
		}
	}
	return nil
}
