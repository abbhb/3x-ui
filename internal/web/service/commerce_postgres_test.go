package service

import (
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"

	"gorm.io/gorm"

	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
	"github.com/mhsanaei/3x-ui/v3/internal/xray"
)

// Bypass the in-process traffic queue deliberately: separate SQL transactions
// must lock the same account before reading a balance or idempotency record.
func TestPortalPostgresTransactions(t *testing.T) {
	db := durablePostgresDB(t)
	suffix := time.Now().UnixNano()
	s := &CommerceService{}
	account := model.PortalAccount{Username: fmt.Sprintf("pg%d", suffix), IsActive: true, AuthVersion: 1}
	if err := db.Create(&account).Error; err != nil {
		t.Fatal(err)
	}
	ib := durableTestInbound(nil, fmt.Sprintf("pg-portal-%d", suffix), 20000+int(suffix%20000))
	if err := db.Create(ib).Error; err != nil {
		t.Fatal(err)
	}
	host := model.Host{InboundId: ib.Id, Address: "198.51.100.5"}
	if err := db.Create(&host).Error; err != nil {
		t.Fatal(err)
	}
	plan, err := s.SavePlan(0, model.PortalPlan{Name: fmt.Sprintf("PG portal %d", suffix), PriceMinor: 1299, Currency: "CNY", DurationDays: 30, InboundIDs: []int{ib.Id}, HostIDs: []int{host.Id}, IsVisible: true})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		clean := db.Session(&gorm.Session{SkipHooks: true})
		var current model.PortalAccount
		clean.First(&current, account.ID)
		for _, m := range []any{&model.PortalAction{}, &model.PortalWalletTransaction{}, &model.PortalPurchase{}, &model.PortalSubscription{}, &model.PortalRuntimeChange{}} {
			clean.Where("account_id = ?", account.ID).Delete(m)
		}
		clean.Delete(&account)
		if current.ClientID != nil {
			clean.Where("client_id = ?", *current.ClientID).Delete(&model.PortalIdentity{})
			clean.Where("client_id = ?", *current.ClientID).Delete(&model.PortalAccess{})
			clean.Where("email LIKE ?", "%."+account.Username).Delete(&xray.ClientTraffic{})
			clean.Delete(&model.ClientRecord{}, *current.ClientID)
		}
		clean.Delete(plan)
		clean.Delete(&host)
		clean.Delete(ib)
	})
	if _, err = s.RunMutation(account.ID, "credit", PortalMutation{Kind: "admin_credit", AmountMinor: 2000, Actor: "synthetic-admin"}); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	results := make(chan error, 12)
	for range 12 {
		wg.Go(func() {
			var value PortalMutationResult
			results <- db.Transaction(func(tx *gorm.DB) error {
				return s.runPortalMutationTx(tx, account.ID, "same-purchase", PortalMutation{Kind: "self_purchase", PlanID: plan.ID}, &value)
			})
		})
	}
	wg.Wait()
	close(results)
	for err := range results {
		if err != nil {
			t.Fatal(err)
		}
	}
	view, err := s.Account(account.ID)
	if err != nil || view.WalletBalanceMinor != 701 {
		t.Fatal("cross-session replay charged multiple times")
	}
	var count int64
	db.Model(&model.PortalPurchase{}).Where("account_id = ?", account.ID).Count(&count)
	if count != 1 {
		t.Fatal("purchase was not unique")
	}
	t.Run("independent subscription links and concurrent client counts", func(t *testing.T) {
		t.Setenv("XUI_MGMA_TOKEN_PEPPER", "synthetic-postgres-portal-link-pepper-over-32-bytes")
		settings, err := s.Settings()
		if err != nil {
			t.Fatal(err)
		}
		original := settings
		settings.PublicURL, settings.SourceMode, settings.SingleUse = "https://portal.example.test", "any", false
		if err := s.SaveSettings(settings); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if err := s.SaveSettings(original); err != nil {
				t.Error(err)
			}
		})
		first, err := s.CreatePortalSubscriptionLink(*view.ClientID, "PG phone")
		if err != nil {
			t.Fatal(err)
		}
		second, err := s.CreatePortalSubscriptionLink(*view.ClientID, "PG laptop")
		if err != nil {
			t.Fatal(err)
		}
		var client model.ClientRecord
		if err := db.First(&client, *view.ClientID).Error; err != nil {
			t.Fatal(err)
		}
		guard := &MGMAAuthorization{LinkID: first.ID, ClientID: client.Id, SubID: client.SubID, Digest: first.Digest, SourceIP: "192.0.2.8"}
		var requests sync.WaitGroup
		failures := make(chan error, 8)
		for range 8 {
			requests.Go(func() {
				failures <- s.RecordPortalSubscriptionClient(guard, HwidRequest{UserAgent: "Mihomo/1.19.34"}, "mihomo")
			})
		}
		requests.Wait()
		close(failures)
		for err := range failures {
			if err != nil {
				t.Fatal(err)
			}
		}
		links, err := s.PortalSubscriptionLinks(client.Id)
		if err != nil || len(links) != 2 || len(links[1].Clients) != 1 || links[1].Clients[0].RequestCount != 8 {
			t.Fatalf("PostgreSQL lost link attribution or concurrent increments: %v %+v", err, links)
		}
		shown, err := s.RevealPortalSubscriptionLink(client.Id, second.ID)
		if err != nil || shown.URL != second.URL {
			t.Fatalf("PostgreSQL URL recovery failed: %v", err)
		}
		if err := s.DeletePortalSubscriptionLink(client.Id, first.ID); err != nil {
			t.Fatal(err)
		}
		if s.CheckSubscriptionGeneration(guard) {
			t.Fatal("PostgreSQL accepted a deleted link")
		}
		links, err = s.PortalSubscriptionLinks(client.Id)
		if err != nil || len(links) != 1 || links[0].ID != second.ID {
			t.Fatalf("PostgreSQL revoked another link: %v", err)
		}
	})
	if _, err = s.RunMutation(account.ID, "overspend", PortalMutation{Kind: "self_purchase", PlanID: plan.ID}); !errors.Is(err, ErrPortalBalance) {
		t.Fatal("PostgreSQL wallet overdrawn")
	}
	// A true COMMIT failure (not a statement failure) must roll back every side.
	installDeferredCommitFailure(t, db, "create", "portal-pg-deferred", "portal_wallet_transactions", "portal_pg_parent", "portal_pg_child")
	if _, err = s.RunMutation(account.ID, "commit-fails", PortalMutation{Kind: "admin_credit", AmountMinor: 50, Actor: "synthetic-admin"}); err == nil {
		t.Fatal("deferred commit failure was reported as success")
	}
	after, err := s.Account(account.ID)
	if err != nil || after.WalletBalanceMinor != 701 {
		t.Fatal("deferred commit failure retained the credited balance")
	}
}
