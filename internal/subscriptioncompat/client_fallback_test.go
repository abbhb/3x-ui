package subscriptioncompat

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
)

const (
	fallbackDoc = `{"proxy-groups":[{"name":"Primary","type":"select","proxies":["__MGMA_LOCAL_NODES__"]}],"rules":["MATCH,Primary"],"x-client-fallbacks":%s}`
	preference  = `{"client-id":12,"name":"Failover","hosts":[21,22],"chain":{"host-id":23,"source-id":4,"entry":"Entry","name":"Chain"}}`
)

func TestRejectInvalidClientFallback(t *testing.T) {
	for _, invalid := range []string{
		"null", "{}", "[" + preference + "," + preference + "]",
		`[{"client-id":1,"name":"Primary","hosts":[1]}]`,
		`[{"client-id":1,"name":"DIRECT","hosts":[1]}]`,
		`[{"client-id":1,"name":"F","hosts":[1,1]}]`,
		`[{"client-id":0,"name":"F","hosts":[1]}]`,
		`[{"client-id":1,"name":"F","hosts":[0]}]`,
		`[{"client-id":1,"name":"F","hosts":[1],"chain":{"host-id":23}}]`,
		`[{"client-id":1,"name":"F","hosts":[1],"proxies":["DIRECT"]}]`,
	} {
		if err := ValidatePolicy(model.SubscriptionPolicy{PrimaryGroup: "Primary", Document: fmt.Sprintf(fallbackDoc, invalid)}); err == nil {
			t.Errorf("accepted %s", invalid)
		}
	}
}

func TestClientFallbackScope(t *testing.T) {
	s := compatDB(t)
	if _, err := s.SavePolicy(model.SubscriptionPolicy{Enabled: true, PrimaryGroup: "Primary", Document: fmt.Sprintf(fallbackDoc, "["+preference+"]")}); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name           string
		client, source int
		legacy         bool
		entries        int
		want           []string
	}{
		{"matched", 12, 4, false, 1, []string{"First", "Chain"}},
		{"unrelated client", 11, 4, false, 1, nil},
		{"legacy", 12, 4, true, 1, nil},
		{"wrong source", 12, 5, false, 1, []string{"First"}},
		{"missing entry", 12, 4, false, 0, []string{"First"}},
		{"ambiguous entry", 12, 4, false, 2, []string{"First"}},
		{"no visible hosts", 12, 4, false, 1, []string{"REJECT"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			config := map[string]any{"proxies": []map[string]any{
				{"name": "Untrusted", "_mgma-host-id": 22},
				{"name": "Landing", "_mgma-host-id": NativeHostID(23)},
				{"name": "First", "_mgma-host-id": NativeHostID(21)},
			}}
			source := Overlay{ID: tc.source, GroupName: "Provider"}
			for range tc.entries {
				source.Nodes = append(source.Nodes, ProjectedNode{Proxy: map[string]any{"name": "Entry", "type": "socks5", "server": "entry.test", "port": 1080}})
			}
			client := &model.ClientRecord{Id: tc.client}
			p := Projection{Client: client, Sources: []Overlay{source}}
			if tc.name == "no visible hosts" {
				p.GroupMembers = map[string][]string{"Primary": {"external"}}
			}
			if err := s.Render(config, p, tc.legacy); err != nil {
				t.Fatal(err)
			}
			if _, exists := config[clientFallbackKey]; exists || strings.Contains(string(mustJSON(config)), "_mgma-") {
				t.Fatal("server metadata leaked")
			}
			var got []string
			for _, g := range mapList(config["proxy-groups"]) {
				if g["type"] == "fallback" {
					got = stringList(g["proxies"])
				}
			}
			if !slices.Equal(got, tc.want) || strings.Contains(string(mustJSON(config)), `"dialer-proxy"`) != slices.Contains(tc.want, "Chain") {
				t.Fatalf("got %v, want %v", got, tc.want)
			}
		})
	}
}
