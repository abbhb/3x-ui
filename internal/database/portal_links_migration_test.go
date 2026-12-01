package database

import (
	"path/filepath"
	"testing"

	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
)

func TestPortalSubscriptionLinkMigrationPreservesLegacyGrantAndSurvivesRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "x-ui.db")
	if err := InitDB(path); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = CloseDB() })
	client := model.ClientRecord{Email: "migration-fixture", SubID: "old-native-sub-id", UUID: "unchanged-proxy-uuid", Enable: true, RequireMGMA: true}
	if err := db.Create(&client).Error; err != nil {
		t.Fatal(err)
	}
	old := model.PortalAccess{ClientID: client.Id, Digest: "old-digest", IssuedAt: 1796100000000, Generation: 7}
	if err := db.Create(&old).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Migrator().DropTable(&model.PortalSubscriptionClient{}, &model.PortalSubscriptionLink{}); err != nil {
		t.Fatal(err)
	}
	if err := migratePortalSubscriptionLinkTables(); err != nil {
		t.Fatal(err)
	}
	link := model.PortalSubscriptionLink{ClientID: client.Id, Name: "migration link", SubID: client.SubID, Digest: "new-digest", TokenCipher: "encrypted-fixture", IssuedAt: old.IssuedAt}
	if err := db.Create(&link).Error; err != nil {
		t.Fatal(err)
	}
	metadata := model.PortalSubscriptionClient{LinkID: link.ID, Fingerprint: "fingerprint", ClientName: "Mihomo", RequestCount: 2}
	if err := db.Create(&metadata).Error; err != nil {
		t.Fatal(err)
	}
	if err := CloseDB(); err != nil {
		t.Fatal(err)
	}
	if err := InitDB(path); err != nil {
		t.Fatal(err)
	}
	var legacy model.PortalAccess
	if err := db.First(&legacy, "client_id = ?", client.Id).Error; err != nil || legacy != old {
		t.Fatalf("legacy grant changed: %v %+v", err, legacy)
	}
	var after model.ClientRecord
	if err := db.First(&after, client.Id).Error; err != nil || after.SubID != client.SubID || after.UUID != client.UUID {
		t.Fatalf("native identity changed: %v", err)
	}
	var restored model.PortalSubscriptionLink
	if err := db.Preload("Clients").First(&restored, link.ID).Error; err != nil || restored.TokenCipher != link.TokenCipher || len(restored.Clients) != 1 || restored.Clients[0].RequestCount != 2 {
		t.Fatalf("managed grant did not survive repeated migration: %v", err)
	}
}
