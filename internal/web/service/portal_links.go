package service

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/url"
	"os"
	"strings"
	"unicode/utf8"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
)

const (
	portalLinkLimit       = 50
	portalLinkClientLimit = 20
)

type PortalLinkView struct {
	model.PortalSubscriptionLink
	Status string `json:"status"`
	Legacy bool   `json:"legacy"`
}

type PortalLinkIssued struct {
	PortalLinkView
	URL string `json:"url"`
}

// Domain-separated encryption permits owner-only URL recovery; authorization
// still uses the digest, and metadata lists never contain either secret.
func portalLinkCipher() (cipher.AEAD, error) {
	pepper := os.Getenv("XUI_MGMA_TOKEN_PEPPER")
	if len(pepper) < 32 {
		return nil, ErrMGMARejected
	}
	mac := hmac.New(sha256.New, []byte(pepper))
	_, _ = mac.Write([]byte("3x-ui:portal-subscription-links:v1"))
	block, err := aes.NewCipher(mac.Sum(nil))
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

func encryptPortalLink(token, digest string) (string, error) {
	aead, err := portalLinkCipher()
	if err != nil {
		return "", err
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(aead.Seal(nonce, nonce, []byte(token), []byte(digest))), nil
}

func (s *CommerceService) portalLinkView(link model.PortalSubscriptionLink) PortalLinkView {
	status := "active"
	if link.ConsumedAt != 0 {
		status = "used"
	} else if link.ExpiresAt > 0 && link.ExpiresAt <= s.now() {
		status = "expired"
	}
	if link.Clients == nil {
		link.Clients = []model.PortalSubscriptionClient{}
	}
	return PortalLinkView{PortalSubscriptionLink: link, Status: status}
}

func (s *CommerceService) PortalSubscriptionLinks(clientID int) ([]PortalLinkView, error) {
	var links []model.PortalSubscriptionLink
	err := database.GetDB().Where("client_id = ?", clientID).
		Preload("Clients", func(tx *gorm.DB) *gorm.DB { return tx.Order("last_seen_at DESC, id DESC") }).
		Order("id DESC").Find(&links).Error
	if err != nil {
		return nil, err
	}
	views := make([]PortalLinkView, 0, len(links)+1)
	for _, link := range links {
		views = append(views, s.portalLinkView(link))
	}
	var access model.PortalAccess
	if err := database.GetDB().First(&access, "client_id = ?", clientID).Error; err == nil && access.Digest != "" {
		view := s.portalLinkView(model.PortalSubscriptionLink{IssuedAt: access.IssuedAt, ExpiresAt: access.ExpiresAt, ConsumedAt: access.ConsumedAt})
		view.Legacy = true
		views = append(views, view)
	} else if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	return views, nil
}

// Both issuance paths lock the native identity without rotating its UUID.
func (s *CommerceService) lockMGMAClient(tx *gorm.DB, clientID int) (model.ClientRecord, error) {
	var client model.ClientRecord
	lock := tx.Model(&model.ClientRecord{}).Where("id = ?", clientID).UpdateColumn("updated_at", gorm.Expr("updated_at"))
	if lock.Error != nil {
		return client, lock.Error
	}
	if lock.RowsAffected != 1 {
		return client, ErrMGMARejected
	}
	client, err := s.mgmaClientEligible(tx, clientID)
	if err != nil {
		return client, err
	}
	if !client.RequireMGMA {
		if err := tx.Model(&client).Update("require_mgma", true).Error; err != nil {
			return client, err
		}
		var nodes []int
		if err := tx.Table("inbounds i").Select("DISTINCT i.node_id").Joins("JOIN client_inbounds l ON l.inbound_id = i.id").Where("l.client_id = ? AND i.node_id IS NOT NULL", clientID).Pluck("i.node_id", &nodes).Error; err != nil {
			return client, err
		}
		for _, node := range nodes {
			if err := (&NodeService{}).MarkNodeDirtyTx(tx, node); err != nil {
				return client, err
			}
		}
	}
	err = tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&model.PortalAccess{ClientID: clientID}).Error
	return client, err
}

func (s *CommerceService) portalLinkURL(subID, token string) (string, error) {
	settings, err := s.Settings()
	if err != nil || settings.PublicURL == "" {
		return "", ErrPortalUnavailable
	}
	path, err := (&SettingService{}).GetSubPath()
	if err != nil {
		return "", err
	}
	return portalSubscriptionURL(settings.PublicURL, path, subID, token), nil
}

func portalSubscriptionURL(publicURL, path, subID, token string) string {
	return strings.TrimRight(publicURL, "/") + "/" + strings.Trim(path, "/") + "/" + url.PathEscape(subID) + "/?token=" + token
}

func (s *CommerceService) CreatePortalSubscriptionLink(clientID int, name string) (PortalLinkIssued, error) {
	var result PortalLinkIssued
	name = strings.TrimSpace(name)
	if !utf8.ValidString(name) || utf8.RuneCountInString(name) > 80 || strings.ContainsAny(name, "\r\n\x00") {
		return result, ErrPortalInvalid
	}
	settings, err := s.Settings()
	if err != nil || settings.PublicURL == "" {
		return result, ErrPortalUnavailable
	}
	plain, err := portalRandom()
	if err != nil {
		return result, err
	}
	digest, err := portalMGMADigest(plain)
	if err != nil {
		return result, err
	}
	encrypted, err := encryptPortalLink(plain, digest)
	if err != nil {
		return result, err
	}
	// Read outside the transaction to support single-connection deployments.
	path, err := (&SettingService{}).GetSubPath()
	if err != nil {
		return result, err
	}
	err = database.GetDB().Transaction(func(tx *gorm.DB) error {
		client, err := s.lockMGMAClient(tx, clientID)
		if err != nil {
			return err
		}
		var count int64
		if err := tx.Model(&model.PortalSubscriptionLink{}).Where("client_id = ?", clientID).Count(&count).Error; err != nil {
			return err
		}
		if count >= portalLinkLimit {
			return ErrPortalInvalid
		}
		link := model.PortalSubscriptionLink{ClientID: clientID, Name: name, SubID: client.SubID, Digest: digest, TokenCipher: encrypted, IssuedAt: s.now(), TTLSeconds: settings.TTLSeconds}
		if settings.TTLSeconds > 0 {
			link.ExpiresAt = link.IssuedAt + settings.TTLSeconds*1000
		}
		if err := tx.Create(&link).Error; err != nil {
			return err
		}
		result.PortalLinkView = s.portalLinkView(link)
		result.URL = portalSubscriptionURL(settings.PublicURL, path, client.SubID, plain)
		return nil
	})
	return result, err
}

func (s *CommerceService) RevealPortalSubscriptionLink(clientID, id int) (PortalLinkIssued, error) {
	var result PortalLinkIssued
	var link model.PortalSubscriptionLink
	if id <= 0 || database.GetDB().Where("id = ? AND client_id = ?", id, clientID).First(&link).Error != nil {
		return result, ErrMGMARejected
	}
	view := s.portalLinkView(link)
	if view.Status != "active" {
		return result, ErrMGMARejected
	}
	aead, err := portalLinkCipher()
	if err != nil {
		return result, err
	}
	sealed, err := base64.RawURLEncoding.DecodeString(link.TokenCipher)
	if err != nil || len(sealed) < aead.NonceSize() {
		return result, ErrMGMARejected
	}
	plain, err := aead.Open(nil, sealed[:aead.NonceSize()], sealed[aead.NonceSize():], []byte(link.Digest))
	if err != nil {
		return result, ErrMGMARejected
	}
	result.PortalLinkView = view
	result.URL, err = s.portalLinkURL(link.SubID, string(plain))
	return result, err
}

func (s *CommerceService) DeletePortalSubscriptionLink(clientID, id int) error {
	if id == 0 { // The pre-existing single grant has no recoverable ciphertext.
		return s.RevokeMGMA(clientID)
	}
	if id < 0 {
		return ErrMGMARejected
	}
	return database.GetDB().Transaction(func(tx *gorm.DB) error {
		result := tx.Where("id = ? AND client_id = ?", id, clientID).Delete(&model.PortalSubscriptionLink{})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrMGMARejected
		}
		return tx.Where("link_id = ?", id).Delete(&model.PortalSubscriptionClient{}).Error
	})
}

func portalClientText(value string, limit int) string {
	value = strings.TrimSpace(strings.ToValidUTF8(value, ""))
	runes := []rune(value)
	if len(runes) > limit {
		return string(runes[:limit])
	}
	return value
}

func portalClientName(ua string) string {
	lower := strings.ToLower(ua)
	for _, pair := range [][2]string{{"clash-verge", "Clash Verge"}, {"clash.meta", "Mihomo"}, {"mihomo", "Mihomo"}, {"shadowrocket", "Shadowrocket"}, {"v2rayng", "v2rayNG"}, {"v2rayn", "v2rayN"}, {"hiddify", "Hiddify"}, {"stash", "Stash"}, {"surge", "Surge"}, {"sing-box", "sing-box"}, {"clash", "Clash"}, {"mozilla/", "Browser"}} {
		if strings.Contains(lower, pair[0]) {
			return pair[1]
		}
	}
	return ""
}

// Headers describe successful downloads, not verified device identities.
// Raw HWIDs never enter this table.
func (s *CommerceService) RecordPortalSubscriptionClient(g *MGMAAuthorization, request HwidRequest, format string) error {
	if g.LinkID <= 0 {
		return nil
	}
	ua := portalClientText(request.UserAgent, 512)
	osName := portalClientText(request.DeviceOS, 80)
	osVersion := portalClientText(request.OsVersion, 80)
	device := portalClientText(request.DeviceModel, 120)
	identity, _ := json.Marshal([]string{ua, portalClientText(request.Hwid, 512), osName, osVersion, device})
	hash := sha256.Sum256(identity)
	fingerprint := hex.EncodeToString(hash[:])
	return database.GetDB().Transaction(func(tx *gorm.DB) error {
		lock := tx.Model(&model.PortalSubscriptionLink{}).Where("id = ? AND client_id = ? AND sub_id = ? AND digest = ? AND (expires_at = 0 OR expires_at > ?)", g.LinkID, g.ClientID, g.SubID, g.Digest, s.now()).UpdateColumn("issued_at", gorm.Expr("issued_at"))
		if lock.Error != nil {
			return lock.Error
		}
		if lock.RowsAffected != 1 {
			return ErrMGMARejected
		}
		var existing int64
		if err := tx.Model(&model.PortalSubscriptionClient{}).Where("link_id = ? AND fingerprint = ?", g.LinkID, fingerprint).Count(&existing).Error; err != nil {
			return err
		}
		if existing == 0 {
			var clients []model.PortalSubscriptionClient
			if err := tx.Where("link_id = ?", g.LinkID).Order("last_seen_at DESC, id DESC").Find(&clients).Error; err != nil {
				return err
			}
			for _, old := range clients[min(len(clients), portalLinkClientLimit-1):] {
				if err := tx.Delete(&old).Error; err != nil {
					return err
				}
			}
		}
		row := model.PortalSubscriptionClient{LinkID: g.LinkID, Fingerprint: fingerprint, ClientName: portalClientName(ua), UserAgent: ua, DeviceOS: osName, OSVersion: osVersion, DeviceModel: device, Format: format, LastIP: g.SourceIP, FirstSeenAt: s.now(), LastSeenAt: s.now(), RequestCount: 1}
		return tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "link_id"}, {Name: "fingerprint"}}, DoUpdates: clause.Assignments(map[string]any{"last_seen_at": row.LastSeenAt, "request_count": gorm.Expr("portal_subscription_clients.request_count + 1"), "last_ip": row.LastIP, "format": format})}).Create(&row).Error
	})
}
