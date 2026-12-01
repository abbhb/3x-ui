package sub

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
	"github.com/mhsanaei/3x-ui/v3/internal/web/service"
)

func TestPortalLinksIndependentNativeDownloadsAndClientAttribution(t *testing.T) {
	svc, client, router := mgmaFixture(t)
	old, err := svc.IssueMGMA(client.Id)
	if err != nil {
		t.Fatal(err)
	}
	first, err := svc.CreatePortalSubscriptionLink(client.Id, "Phone")
	if err != nil {
		t.Fatal(err)
	}
	second, err := svc.CreatePortalSubscriptionLink(client.Id, "Laptop")
	if err != nil {
		t.Fatal(err)
	}
	u, _ := url.Parse(first.URL)
	v, _ := url.Parse(second.URL)
	if first.ID == second.ID || u.Query().Get("token") == v.Query().Get("token") {
		t.Fatal("links are not independent")
	}
	var persisted model.PortalSubscriptionLink
	if err := database.GetDB().First(&persisted, first.ID).Error; err != nil {
		t.Fatal(err)
	}
	if strings.Contains(persisted.TokenCipher, u.Query().Get("token")) {
		t.Fatal("bearer stored in plaintext")
	}
	revealed, err := svc.RevealPortalSubscriptionLink(client.Id, first.ID)
	if err != nil || revealed.URL != first.URL {
		t.Fatalf("owner reveal failed: %v", err)
	}
	for range 2 {
		req := httptest.NewRequest(http.MethodGet, u.RequestURI(), nil)
		req.RemoteAddr = "192.0.2.8:3456"
		req.Header.Set("User-Agent", "Shadowrocket/2.2.65")
		req.Header.Set("X-Device-OS", "iOS")
		req.Header.Set("X-Ver-OS", "18.5")
		req.Header.Set("X-Device-Model", "iPhone")
		req.Header.Set("X-HWID", "synthetic-hardware-id-never-store")
		response := httptest.NewRecorder()
		router.ServeHTTP(response, req)
		if response.Code != http.StatusOK {
			t.Fatalf("first download=%d", response.Code)
		}
	}
	if w := mgmaGet(router, v.RequestURI(), "192.0.2.9:1234", ""); w.Code != 200 {
		t.Fatalf("second download=%d", w.Code)
	}
	if w := mgmaGet(router, u.RequestURI(), "192.0.2.8:1234", "text/html"); w.Code != 404 {
		t.Fatal("HTML should not count as a download")
	}
	views, err := svc.PortalSubscriptionLinks(client.Id)
	if err != nil || len(views) != 3 {
		t.Fatalf("list=%d err=%v", len(views), err)
	}
	for _, view := range views {
		if view.ID == first.ID {
			if len(view.Clients) != 1 {
				t.Fatalf("clients=%d", len(view.Clients))
			}
			c := view.Clients[0]
			if c.ClientName != "Shadowrocket" || c.DeviceOS != "iOS" || c.LastIP != "192.0.2.8" || c.RequestCount != 2 || c.FirstSeenAt > c.LastSeenAt {
				t.Fatalf("wrong attribution: %+v", c)
			}
		}
	}
	body, _ := json.Marshal(views)
	for _, secret := range []string{u.Query().Get("token"), persisted.Digest, persisted.TokenCipher, "synthetic-hardware-id-never-store"} {
		if strings.Contains(string(body), secret) {
			t.Fatal("list leaked bearer or hardware identity")
		}
	}
	if err := svc.DeletePortalSubscriptionLink(client.Id, first.ID); err != nil {
		t.Fatal(err)
	}
	guard, err := svc.AuthorizeSubscription(client.SubID, u.Query().Get("token"), "192.0.2.8", true, false)
	if err == nil || guard != nil {
		t.Fatal("deleted link authorized")
	}
	for _, prefix := range []string{"/sub/", "/json/", "/clash/", subMihomoPath} {
		if w := mgmaGet(router, prefix+client.SubID+"?token="+u.Query().Get("token"), "192.0.2.8:1234", ""); w.Code != 404 {
			t.Fatalf("deleted link survived %s: %d", prefix, w.Code)
		}
		if w := mgmaGet(router, prefix+client.SubID+"?token="+v.Query().Get("token"), "192.0.2.8:1234", ""); w.Code != 200 {
			t.Fatalf("unrelated link revoked %s: %d", prefix, w.Code)
		}
	}
	if w := mgmaGet(router, mgmaIssuedPath(t, old), "192.0.2.8:1234", ""); w.Code != 200 {
		t.Fatal("legacy grant changed")
	}
	var count int64
	database.GetDB().Model(&model.PortalSubscriptionClient{}).Where("link_id = ?", first.ID).Count(&count)
	if count != 0 {
		t.Fatal("deleted link kept request metadata")
	}
	var after model.ClientRecord
	database.GetDB().First(&after, client.Id)
	if after.UUID != client.UUID || after.SubID != client.SubID {
		t.Fatal("link management rotated native credentials")
	}
}

func TestPortalLinkGuardRejectsDeletionDuringRenderingAndRegeneration(t *testing.T) {
	svc, client, _ := mgmaFixture(t)
	link, err := svc.CreatePortalSubscriptionLink(client.Id, "temporary")
	if err != nil {
		t.Fatal(err)
	}
	u, _ := url.Parse(link.URL)
	guard, err := svc.AuthorizeSubscription(client.SubID, u.Query().Get("token"), "192.0.2.8", true, false)
	if err != nil || !svc.CheckSubscriptionGeneration(guard) {
		t.Fatalf("guard=%v", err)
	}
	if err := svc.DeletePortalSubscriptionLink(client.Id, link.ID); err != nil {
		t.Fatal(err)
	}
	if svc.CheckSubscriptionGeneration(guard) {
		t.Fatal("deleted grant passed final generation check")
	}
	if err := svc.RecordPortalSubscriptionClient(guard, service.HwidRequest{}, ""); err == nil {
		t.Fatal("deleted link resurrected telemetry")
	}
	second, err := svc.CreatePortalSubscriptionLink(client.Id, "reset")
	if err != nil {
		t.Fatal(err)
	}
	u, _ = url.Parse(second.URL)
	guard, err = svc.AuthorizeSubscription(client.SubID, u.Query().Get("token"), "192.0.2.8", true, false)
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.RegenerateSubscription(client.Id, 0); err != nil {
		t.Fatal(err)
	}
	if svc.CheckSubscriptionGeneration(guard) {
		t.Fatal("regenerated identity accepted old managed link")
	}
	views, err := svc.PortalSubscriptionLinks(client.Id)
	if err != nil || len(views) != 0 {
		t.Fatalf("reset left links: %d %v", len(views), err)
	}
}

func TestPortalLinksRespectSingleUseExpirySourceAndTelemetryBound(t *testing.T) {
	svc, client, router := mgmaFixture(t)
	p, _ := svc.Settings()
	p.SingleUse, p.TTLSeconds, p.SourceMode, p.CustomCIDRs = true, 60, "custom", []string{"192.0.2.0/24"}
	if err := svc.SaveSettings(p); err != nil {
		t.Fatal(err)
	}
	one, err := svc.CreatePortalSubscriptionLink(client.Id, "one")
	if err != nil {
		t.Fatal(err)
	}
	two, err := svc.CreatePortalSubscriptionLink(client.Id, "two")
	if err != nil {
		t.Fatal(err)
	}
	u, _ := url.Parse(one.URL)
	v, _ := url.Parse(two.URL)
	if w := mgmaGet(router, u.RequestURI(), "203.0.113.1:1234", ""); w.Code != 404 {
		t.Fatal("source restriction bypassed")
	}
	for _, want := range []int{200, 404} {
		if w := mgmaGet(router, u.RequestURI(), "192.0.2.8:1234", ""); w.Code != want {
			t.Fatalf("single use=%d want=%d", w.Code, want)
		}
	}
	if _, err := svc.RevealPortalSubscriptionLink(client.Id, one.ID); err == nil {
		t.Fatal("consumed link revealed")
	}
	database.GetDB().Model(&model.PortalSubscriptionLink{}).Where("id = ?", two.ID).Update("expires_at", 1)
	if w := mgmaGet(router, v.RequestURI(), "192.0.2.8:1234", ""); w.Code != 404 {
		t.Fatal("expired link accepted")
	}
	p.SingleUse = false
	if err := svc.SaveSettings(p); err != nil {
		t.Fatal(err)
	}
	three, err := svc.CreatePortalSubscriptionLink(client.Id, "bounded")
	if err != nil {
		t.Fatal(err)
	}
	u, _ = url.Parse(three.URL)
	guard, err := svc.AuthorizeSubscription(client.SubID, u.Query().Get("token"), "192.0.2.8", true, false)
	if err != nil {
		t.Fatal(err)
	}
	for i := range 25 {
		if err := svc.RecordPortalSubscriptionClient(guard, service.HwidRequest{UserAgent: strings.Repeat("x", i+1)}, "base64"); err != nil {
			t.Fatal(err)
		}
	}
	var count int64
	database.GetDB().Model(&model.PortalSubscriptionClient{}).Where("link_id = ?", three.ID).Count(&count)
	if count != 20 {
		t.Fatalf("unbounded client metadata: %d", count)
	}
}
