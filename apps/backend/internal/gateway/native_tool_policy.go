package gateway

import (
	"sync"
	"time"

	"collaborative-whiteboard/apps/backend/internal/apg"
)

// One deployment snapshot is shared by every socket. Never scan/signature-verify
// packages on every stroke append. Revocation is observed within 250 ms.
type nativeToolPolicy struct {
	mu      sync.Mutex
	at      time.Time
	enabled map[string]bool
}

func (s *Server) nativePluginEnabled(id string) bool {
	s.nativePolicy.mu.Lock()
	defer s.nativePolicy.mu.Unlock()
	if time.Since(s.nativePolicy.at) >= 250*time.Millisecond {
		enabled := make(map[string]bool)
		trust, err := apg.LoadTrustStore(s.cfg.APGTrustStore)
		if err == nil {
			catalog, loadErr := apg.LoadCatalogWithTrust(s.cfg.APGDir, trust, apg.TrustPolicy(s.cfg.APGTrustPolicy))
			if loadErr == nil {
				for _, plugin := range catalog.Plugins {
					if plugin.Manifest.Scope == "system" {
						enabled[plugin.Manifest.ID] = true
					}
				}
			}
		}
		s.nativePolicy.enabled = enabled
		s.nativePolicy.at = time.Now()
	}
	return s.nativePolicy.enabled[id]
}
