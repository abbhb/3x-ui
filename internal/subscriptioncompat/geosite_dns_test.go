package subscriptioncompat

import (
	"errors"
	"fmt"
	"reflect"
	"testing"

	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
)

func TestSecureDNSDomesticGeoSiteOptIn(t *testing.T) {
	for _, tc := range []struct {
		name  string
		rules any
		want  bool
	}{
		{name: "no rules"},
		{name: "GeoIP only", rules: []string{"GEOIP,CN,DIRECT", "MATCH,PROXY"}},
		{name: "advertisements only", rules: []string{"GEOSITE,category-ads-all,REJECT", "MATCH,PROXY"}},
		{name: "different category", rules: []string{"GEOSITE,cn-extra,DIRECT", "MATCH,PROXY"}},
		{name: "attribute category", rules: []string{"GEOSITE,cn@ads,DIRECT", "MATCH,PROXY"}},
		{name: "domestic domains", rules: []string{"GEOSITE,cn,DIRECT", "MATCH,PROXY"}, want: true},
		{name: "case and whitespace", rules: []any{" geosite , CN , DIRECT ", "MATCH,PROXY"}, want: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			config := map[string]any{
				"proxies":      []map[string]any{{"name": "node", "type": "socks5", "server": "synthetic.test"}},
				"proxy-groups": []map[string]any{{"name": "PROXY", "proxies": []string{"node"}}},
				"rules":        tc.rules,
				"dns":          map[string]any{"nameserver-policy": map[string]any{"geosite:cn": "system", "unrelated.test": "system"}},
			}
			SecureDNS(config, "PROXY", "https://panel.example.test/sub/")
			dns := config["dns"].(map[string]any)
			policy := dns["nameserver-policy"].(map[string]any)
			value, exists := policy["geosite:cn"]
			if exists != tc.want {
				t.Fatalf("domestic DNS exception present = %v, want %v", exists, tc.want)
			}
			bootstrap := []string{"https://223.5.5.5/dns-query#DIRECT", "https://223.6.6.6/dns-query#DIRECT"}
			if tc.want && !reflect.DeepEqual(stringList(value), bootstrap) {
				t.Fatalf("domestic DNS = %v, want encrypted bootstrap %v", value, bootstrap)
			}
			if !reflect.DeepEqual(stringList(policy["panel.example.test"]), bootstrap) {
				t.Fatal("subscription host lost bootstrap DNS")
			}
			if _, exists := policy["unrelated.test"]; exists {
				t.Fatal("untrusted DNS exception survived")
			}
			if got := stringList(dns["nameserver"]); !reflect.DeepEqual(got, []string{"https://1.1.1.1/dns-query#PROXY", "https://8.8.8.8/dns-query#PROXY"}) {
				t.Fatalf("ordinary DNS left the selected proxy: %v", got)
			}
		})
	}
}

func TestPolicyGeodataModeSaveAndRender(t *testing.T) {
	s := compatDB(t)
	policy := model.SubscriptionPolicy{Enabled: true, SecureDNS: true, PrimaryGroup: "PROXY"}
	for _, value := range []bool{true, false} {
		policy.Document = fmt.Sprintf(`{"geodata-mode":%t,"proxy-groups":[{"name":"PROXY","type":"select","proxies":["__MGMA_LOCAL_NODES__"]}],"rules":["GEOSITE,cn,DIRECT","MATCH,PROXY"]}`, value)
		saved, err := s.SavePolicy(policy)
		if err != nil {
			t.Fatalf("save geodata-mode=%t: %v", value, err)
		}
		policy = saved
		for _, legacy := range []bool{false, true} {
			config := map[string]any{
				"proxies":      []map[string]any{{"name": "node", "type": "socks5", "server": "synthetic.test", "port": 1080}},
				"proxy-groups": []map[string]any{{"name": "PROXY", "type": "select", "proxies": []string{"node"}}},
				"rules":        []string{"MATCH,PROXY"},
			}
			if err := s.Render(config, Projection{}, legacy); err != nil {
				t.Fatal(err)
			}
			if legacy {
				if _, exists := config["geodata-mode"]; exists || config["dns"] != nil {
					t.Fatal("Mihomo policy changed legacy output")
				}
				continue
			}
			if got := config["geodata-mode"]; got != value {
				t.Fatalf("exported geodata-mode = %v, want %t", got, value)
			}
			dns := config["dns"].(map[string]any)
			if dns["nameserver-policy"].(map[string]any)["geosite:cn"] == nil {
				t.Fatal("saved domestic rule did not select domestic DNS")
			}
		}
	}
	for _, invalid := range []string{`"true"`, `1`, `null`, `[]`, `{}`} {
		policy.Document = fmt.Sprintf(`{"geodata-mode":%s,"proxy-groups":[{"name":"PROXY","type":"select","proxies":["__MGMA_LOCAL_NODES__"]}],"rules":["MATCH,PROXY"]}`, invalid)
		if _, err := s.SavePolicy(policy); !errors.Is(err, ErrInvalid) {
			t.Fatalf("saved nonboolean geodata-mode %s: %v", invalid, err)
		}
	}
	current, err := s.Policy()
	if err != nil {
		t.Fatal(err)
	}
	if current.Revision != policy.Revision {
		t.Fatal("invalid GeoIP mode changed the saved policy")
	}
}
