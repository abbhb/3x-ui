package service

import (
	"bytes"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/microcosm-cc/bluemonday"
	_ "golang.org/x/image/webp"
	"gorm.io/gorm"

	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
)

const (
	PortalCoverMaxBytes        = 4 << 20
	portalAnnouncementMaxHTML  = 512 << 10
	portalAnnouncementPageSize = 20
)

func (s *CommerceService) PortalCoverVersion() (int64, error) {
	var cover model.PortalCover
	err := database.GetDB().Select("updated_at").Find(&cover, 1).Error
	return cover.UpdatedAt, err
}

func (s *CommerceService) PortalCover() (model.PortalCover, error) {
	var cover model.PortalCover
	err := database.GetDB().First(&cover, 1).Error
	return cover, err
}

func (s *CommerceService) SavePortalCover(data []byte) error {
	if len(data) > PortalCoverMaxBytes {
		return ErrPortalInvalid
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > 24_000_000/cfg.Height {
		return ErrPortalInvalid
	}

	switch format {
	case "jpeg", "png", "webp":
	default:
		return ErrPortalInvalid
	}

	if _, _, err := image.Decode(bytes.NewReader(data)); err != nil {
		return ErrPortalInvalid
	}

	return database.GetDB().Save(&model.PortalCover{
		ID: 1, ContentType: "image/" + format, Image: data, UpdatedAt: s.now(),
	}).Error
}

func (s *CommerceService) ResetPortalCover() error {
	return database.GetDB().Delete(&model.PortalCover{}, 1).Error
}

type PortalAnnouncementInput struct {
	Title    string `json:"title"`
	BodyHTML string `json:"body_html"`
}

type PortalAnnouncementSummary struct {
	ID          int    `json:"id"`
	Title       string `json:"title"`
	PublishedAt int64  `json:"published_at"`
	UpdatedAt   int64  `json:"updated_at"`
}

type PortalAnnouncementPage struct {
	Items   []PortalAnnouncementSummary `json:"items"`
	HasMore bool                        `json:"has_more"`
}

var announcementHTML = newAnnouncementPolicy()

func newAnnouncementPolicy() *bluemonday.Policy {
	policy := bluemonday.NewPolicy()
	policy.AllowElements(
		"div", "p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "b", "em", "i", "u", "s", "del",
		"blockquote", "ul", "ol", "li", "pre", "code",
		"table", "caption", "thead", "tbody", "tfoot", "tr", "th", "td",
	)
	policy.AllowAttrs("href", "title").OnElements("a")
	policy.AllowAttrs("alt").OnElements("img")
	policy.AllowAttrs("src").
		Matching(regexp.MustCompile(`^(?:/[^/\\][^\\]*$|data:image/(?:png|gif|jpeg|webp);base64,)`)).
		OnElements("img")
	policy.RequireParseableURLs(true)
	policy.AllowRelativeURLs(true)
	policy.AllowURLSchemes("http", "https", "mailto")
	policy.AllowDataURIImages()
	policy.RequireNoFollowOnLinks(true)
	policy.RequireNoReferrerOnLinks(true)
	return policy
}

func (s *CommerceService) PortalAnnouncements(page int, publishedOnly bool) (PortalAnnouncementPage, error) {
	result := PortalAnnouncementPage{Items: []PortalAnnouncementSummary{}}
	if page < 1 || page > 100_000 {
		return result, ErrPortalInvalid
	}
	query := database.GetDB().Model(&model.PortalAnnouncement{}).
		Select("id", "title", "published_at", "updated_at")
	if publishedOnly {
		query = query.Where("published_at > 0").Order("published_at DESC")
	}
	err := query.Order("id DESC").Offset((page - 1) * portalAnnouncementPageSize).
		Limit(portalAnnouncementPageSize + 1).Find(&result.Items).Error
	if len(result.Items) > portalAnnouncementPageSize {
		result.Items = result.Items[:portalAnnouncementPageSize]
		result.HasMore = true
	}
	return result, err
}

func (s *CommerceService) PortalAnnouncement(id int, publishedOnly bool) (model.PortalAnnouncement, error) {
	var row model.PortalAnnouncement
	if id <= 0 {
		return row, ErrPortalInvalid
	}
	query := database.GetDB()
	if publishedOnly {
		query = query.Where("published_at > 0")
	}
	err := query.First(&row, id).Error
	return row, err
}

func (s *CommerceService) SavePortalAnnouncement(id int, input PortalAnnouncementInput) (model.PortalAnnouncement, error) {
	title := strings.TrimSpace(input.Title)
	row := model.PortalAnnouncement{Title: title}
	if !utf8.ValidString(title) || title == "" || utf8.RuneCountInString(title) > 120 ||
		len(input.BodyHTML) > portalAnnouncementMaxHTML || !utf8.ValidString(input.BodyHTML) {
		return row, ErrPortalInvalid
	}
	row.BodyHTML = strings.TrimSpace(announcementHTML.Sanitize(input.BodyHTML))
	if row.BodyHTML == "" {
		return row, ErrPortalInvalid
	}

	db := database.GetDB()
	if id == 0 {
		err := db.Create(&row).Error
		return row, err
	}

	// Editing text leaves the publication time, including a concurrent withdrawal, intact.
	result := db.Model(&model.PortalAnnouncement{}).Where("id = ?", id).
		Updates(map[string]any{"title": row.Title, "body_html": row.BodyHTML})
	if result.Error != nil {
		return row, result.Error
	}
	if result.RowsAffected == 0 {
		return row, gorm.ErrRecordNotFound
	}
	return s.PortalAnnouncement(id, false)
}

func (s *CommerceService) SetPortalAnnouncementPublished(id int, published bool) error {
	if id <= 0 {
		return ErrPortalInvalid
	}
	var value any = 0
	if published {
		value = gorm.Expr("CASE WHEN published_at = 0 THEN ? ELSE published_at END", s.now())
	}
	result := database.GetDB().Model(&model.PortalAnnouncement{}).Where("id = ?", id).
		Update("published_at", value)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}
