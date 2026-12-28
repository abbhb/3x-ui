package sub

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/goccy/go-yaml"

	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
	"github.com/mhsanaei/3x-ui/v3/internal/subscriptioncompat"
)

func TestClientFallbackSubscription(t *testing.T) {
	initSubDB(t)
	setHostSortMode(t, "hosts-first")
	t.Setenv("XUI_EXTERNAL_SUBSCRIPTION_ENCRYPTION_KEY", strings.Repeat("f", 32))
	db := database.GetDB()
	ib := seedSubInbound(t, "fb-test", "landing", 44301, 1, wsTLSStream)
	landing := seedHost(t, &model.Host{InboundId: ib.Id, Remark: "Landing", Address: "landing.test", SortOrder: 1})
	first := seedHost(t, &model.Host{InboundId: ib.Id, Remark: "First", Address: "first.test", SortOrder: 2})
	other := seedHost(t, &model.Host{InboundId: ib.Id, Remark: "Manual", Address: "manual.test", SortOrder: 3})
	var client model.ClientRecord
	if err := db.Where("sub_id = ?", "fb-test").First(&client).Error; err != nil {
		t.Fatal(err)
	}
	account := model.PortalAccount{ClientID: &client.Id, IsActive: true, Username: "fallback"}
	if err := db.Create(&account).Error; err != nil {
		t.Fatal(err)
	}
	s := &subscriptioncompat.Service{DB: db}
	d, err := s.InboundDialer(ib.UserId, ib.Id, false)
	if err != nil {
		t.Fatal(err)
	}
	hop := "name: original\ntype: socks5\nserver: original.test\nport: 1080"
	if _, err = s.SetInboundDialer(ib.UserId, ib.Id, d.Revision, &hop, false); err != nil {
		t.Fatal(err)
	}
	source, err := s.CreateSource(nil, subscriptioncompat.SourceInput{Name: "Source", Enabled: false, RefreshMinutes: 15})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.ImportSnapshot(source.ID, nil, []byte("proxies: [{name: Entry, type: socks5, server: entry.test, port: 1080}]")); err != nil {
		t.Fatal(err)
	}
	plan := model.PortalPlan{Name: "Test", HostIDs: []int{landing.Id, first.Id, other.Id}, ExternalSelections: []model.ExternalSelection{{SourceID: source.ID, Mode: "all"}}}
	if err = db.Create(&plan).Error; err != nil {
		t.Fatal(err)
	}
	sub := model.PortalSubscription{AccountID: account.ID, PortalPlanSnapshot: model.PortalPlanSnapshot{PlanID: plan.ID}}
	if err = db.Create(&sub).Error; err != nil {
		t.Fatal(err)
	}
	doc := fmt.Sprintf(`{"proxy-groups":[{"name":"Primary","type":"select","proxies":["__MGMA_LOCAL_NODES__"]},{"name":"Next","type":"select","proxies":["Primary"]}],"rules":["MATCH,Primary"],"x-client-fallbacks":[{"client-id":%d,"name":"Fallback","hosts":[%d,%d],"chain":{"name":"[Relay] Entry → Landing","host-id":%d,"source-id":%d,"entry":"Entry"}}]}`, client.Id, first.Id, landing.Id, landing.Id, source.ID)
	if _, err = s.SavePolicy(model.SubscriptionPolicy{Enabled: true, SecureDNS: true, PrimaryGroup: "Primary", GroupOrder: []string{"Primary", "Next"}, Document: doc}); err != nil {
		t.Fatal(err)
	}
	svc := NewSubClashService(false, "", false, NewSubService(""))
	out, _, err := svc.GetClash(client.SubID, "panel.test")
	if err != nil {
		t.Fatal(err)
	}
	for _, marker := range []string{"x-client-fallbacks", "_mgma-", "_3xui-", "source-id", "client-id"} {
		if strings.Contains(out, marker) {
			t.Fatalf("exposed %s", marker)
		}
	}
	var cfg struct {
		Groups []struct {
			Name    string
			Type    string
			Proxies []string
		} `yaml:"proxy-groups"`
		Proxies []map[string]any `yaml:"proxies"`
	}
	if err = yaml.Unmarshal([]byte(out), &cfg); err != nil {
		t.Fatal(err)
	}
	g := cfg.Groups
	const chain = "[Relay] Entry → Landing"
	label := func(h *model.Host) string { return fallbackRemark(ib.Remark, h.Remark, client.Email) }
	if len(g) < 3 || g[0].Name != "Primary" || g[1].Name != "Fallback" || g[1].Type != "fallback" || g[2].Name != "Next" || !slices.Equal(g[1].Proxies, []string{label(first), label(landing), chain}) || !slices.Equal(g[0].Proxies, []string{"Fallback", chain, label(landing), label(first), label(other), subscriptioncompat.ExternalGroup}) {
		t.Fatalf("wrong order: %+v", g)
	}
	nodes := map[string]map[string]any{}
	for _, p := range cfg.Proxies {
		nodes[p["name"].(string)] = p
	}
	if nodes[chain]["dialer-proxy"] != "外部 · Source / Entry" || nodes[label(landing)]["dialer-proxy"] != "MGMA-HOP · landing" || nodes[chain]["server"] != "landing.test" || nodes[chain]["uuid"] != client.UUID || !strings.Contains(out, "dns-query#Primary") {
		t.Fatalf("invalid chain or DNS: %s", out)
	}
	svc.shadowrocket = true
	shadow, _, err := svc.GetClash(client.SubID, "panel.test")
	if err != nil || strings.Contains(shadow, "Fallback") || strings.Contains(shadow, "x-client-fallbacks") {
		t.Fatalf("unexpected Shadowrocket output: %v", err)
	}
}
