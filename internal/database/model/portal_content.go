package model

// PortalCover stores the uploaded home image apart from the frequently read portal settings.
type PortalCover struct {
	ID          int    `json:"-" gorm:"primaryKey;autoIncrement:false"`
	ContentType string `json:"-" gorm:"not null"`
	Image       []byte `json:"-" gorm:"not null"`
	UpdatedAt   int64  `json:"updated_at" gorm:"autoUpdateTime:milli"`
}

type PortalAnnouncement struct {
	ID          int    `json:"id" gorm:"primaryKey"`
	Title       string `json:"title" gorm:"not null"`
	BodyHTML    string `json:"body_html" gorm:"not null"`
	PublishedAt int64  `json:"published_at" gorm:"not null;default:0;index"`
	UpdatedAt   int64  `json:"updated_at" gorm:"autoUpdateTime:milli"`
}
