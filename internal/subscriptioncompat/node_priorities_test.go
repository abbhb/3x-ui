package subscriptioncompat

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
)

func rankedPolicy(rows string) model.SubscriptionPolicy {
	return model.SubscriptionPolicy{Enabled: true, PrimaryGroup: "Primary", Document: fmt.Sprintf(strings.Replace(fallbackDoc, clientFallbackKey, prioritiesKey, 1), rows)}
}

func TestRankValidation(t *testing.T) {
	for _, s := range []string{
		`null`, `{}`, `[{"host-id":1}]`, `[{"priority":1}]`, `[{"priority":1,"client-id":1,"host-id":1}]`,
		`[{"priority":0,"host-id":1}]`, `[{"priority":-1,"host-id":1}]`, `[{"priority":1.5,"host-id":1}]`,
		`[{"priority":1,"host-id":1},{"priority":1,"host-id":2}]`,
		`[{"priority":1,"host-id":1},{"priority":2,"host-id":1}]`,
		`[{"priority":1,"source-id":3}]`, `[{"priority":1,"source-id":3,"node-id":2,"host-id":1}]`,
		`[{"priority":1,"source-id":3,"node-id":2,"host-id":1,"name":"Primary"}]`,
		`[],"x-client-fallbacks":[]`,
	} {
		if err := ValidatePolicy(rankedPolicy(s)); err == nil {
			t.Errorf("invalid priority accepted: %s", s)
		}
	}
}

func TestGlobalPrioritiesFollowActualSelector(t *testing.T) {
	s := compatDB(t)
	_, err := s.SavePolicy(rankedPolicy(`[
 {"priority":40,"host-id":1},
 {"priority":30,"source-id":4,"node-id":5},
 {"priority":10,"host-id":2},
 {"priority":20,"host-id":3,"source-id":4,"node-id":5,"name":"Relay"}]`))
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name                    string
		client                  int
		ids                     []int
		source, node            int
		private, legacy, shadow bool
		want                    []string
	}{
		{"all", 1, []int{1, 2, 3, 4}, 4, 5, false, false, false, []string{"B", "Relay", "外部 · Source / Hop", "A"}},
		{"different plan", 2, []int{1, 2, 4}, 0, 0, false, false, false, []string{"B", "A"}},
		{"native without portal", 0, []int{2}, 0, 0, false, false, false, []string{"B"}},
		{"none", 3, []int{4}, 0, 0, false, false, false, nil},
		{"missing landing", 4, []int{1}, 4, 5, false, false, false, []string{"外部 · Source / Hop", "A"}},
		{"missing entry", 4, []int{3}, 4, 6, false, false, false, nil},
		{"wrong source", 4, []int{3}, 6, 5, false, false, false, nil},
		{"private", 5, []int{3}, 4, 5, true, false, false, nil},
		{"plan hides priority nodes", 6, []int{1, 2, 3, 4}, 4, 5, false, false, false, nil},
		{"legacy", 2, []int{1, 2}, 0, 0, false, true, false, nil},
		{"shadowrocket", 2, []int{1, 2}, 0, 0, false, false, true, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p := Projection{}
			if tc.client > 0 {
				p.Client = &model.ClientRecord{Id: tc.client}
			}
			if tc.source != 0 {
				p.Sources = []Overlay{{ID: tc.source, Private: tc.private, GroupName: "Source", Nodes: []ProjectedNode{{ID: tc.node, Proxy: map[string]any{"name": "Hop", "type": "socks5"}}}}}
			}
			if tc.client == 6 {
				p.GroupMembers = map[string][]string{"Primary": {"inbound:4"}}
			}
			var proxies []map[string]any
			for _, id := range tc.ids {
				proxies = append(proxies, map[string]any{"name": string(rune('A' + id - 1)), "_mgma-host-id": NativeHostID(id), "_mgma-inbound-id": id})
			}
			config := map[string]any{"proxies": proxies}
			s.Shadowrocket = tc.shadow
			if err := s.Render(config, p, tc.legacy); err != nil {
				t.Fatal(err)
			}
			b := string(mustJSON(config))
			if strings.Contains(b, prioritiesKey) || strings.Contains(b, "_mgma-") || strings.Contains(b, "node-id") || strings.Contains(b, "dialer-proxy") != slices.Contains(tc.want, "Relay") {
				t.Fatalf("unexpected metadata or relay %s", b)
			}
			g := mapList(config["proxy-groups"])
			if tc.want == nil {
				if strings.Contains(b, fallbackName) {
					t.Fatalf("unexpected fallback %s", b)
				}
				if tc.name == "none" && !slices.Equal(stringList(g[0]["proxies"]), []string{"D"}) {
					t.Fatalf("manual selector lost %s", b)
				}
				return
			}
			if len(g) < 2 || g[1]["name"] != fallbackName || stringList(g[0]["proxies"])[0] != fallbackName || !slices.Equal(stringList(g[1]["proxies"]), tc.want) {
				t.Fatalf("bad groups %+v", g)
			}
		})
	}
}

func TestRankedExternalNodeReturnsWithSameID(t *testing.T) {
	s := compatDB(t)
	src, err := s.CreateSource(nil, SourceInput{Name: "Provider", RefreshMinutes: 15})
	if err != nil {
		t.Fatal(err)
	}
	refresh := func(name string) []model.SubscriptionNode {
		t.Helper()
		_, err := s.ImportSnapshot(src.ID, nil, []byte(fmt.Sprintf("proxies: [{name: %s, type: socks5, server: %s.test, port: 1080}]", name, name)))
		if err != nil {
			t.Fatal(err)
		}
		rows, err := s.Nodes(src.ID, nil, 1)
		if err != nil {
			t.Fatal(err)
		}
		return rows
	}
	original := refresh("hk")[0]
	if _, err = s.SavePolicy(rankedPolicy(fmt.Sprintf(`[{"priority":1,"source-id":%d,"node-id":%d}]`, src.ID, original.ID))); err != nil {
		t.Fatal(err)
	}
	if !slices.ContainsFunc(refresh("other"), func(n model.SubscriptionNode) bool { return n.ID == original.ID && !n.IsActive }) {
		t.Fatal("did not retain inactive identity")
	}
	if !slices.ContainsFunc(refresh("hk"), func(n model.SubscriptionNode) bool { return n.ID == original.ID && n.IsActive }) {
		t.Fatal("identity did not return")
	}
}
