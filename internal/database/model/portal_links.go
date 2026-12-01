package model

// PortalSubscriptionLink is an independent bearer for one native ClientRecord.
// Owners explicitly recover URLs from encrypted tokens; plaintext is never stored.
type PortalSubscriptionLink struct {
	ID          int                        `json:"id" gorm:"primaryKey;autoIncrement"`
	ClientID    int                        `json:"-" gorm:"not null;index"`
	ProxyClient *ClientRecord              `json:"-" gorm:"foreignKey:ClientID;constraint:OnDelete:CASCADE"`
	Name        string                     `json:"name"`
	SubID       string                     `json:"-"`
	Digest      string                     `json:"-" gorm:"uniqueIndex"`
	TokenCipher string                     `json:"-"`
	IssuedAt    int64                      `json:"issued_at"`
	ExpiresAt   int64                      `json:"expires_at"`
	TTLSeconds  int64                      `json:"ttl_seconds"`
	ConsumedAt  int64                      `json:"-"`
	Clients     []PortalSubscriptionClient `json:"clients" gorm:"foreignKey:LinkID;constraint:OnDelete:CASCADE"`
}

// Metadata describes successful subscription requests, not authenticated devices
// or live proxy connections. Raw HWIDs are not persisted.
type PortalSubscriptionClient struct {
	ID           int    `json:"id" gorm:"primaryKey;autoIncrement"`
	LinkID       int    `json:"-" gorm:"index;uniqueIndex:portal_link_client,priority:1"`
	Fingerprint  string `json:"-" gorm:"uniqueIndex:portal_link_client,priority:2"`
	ClientName   string `json:"client_name"`
	UserAgent    string `json:"user_agent"`
	DeviceOS     string `json:"device_os"`
	OSVersion    string `json:"os_version"`
	DeviceModel  string `json:"device_model"`
	Format       string `json:"format"`
	LastIP       string `json:"last_ip"`
	FirstSeenAt  int64  `json:"first_seen_at"`
	LastSeenAt   int64  `json:"last_seen_at"`
	RequestCount int64  `json:"request_count"`
}
