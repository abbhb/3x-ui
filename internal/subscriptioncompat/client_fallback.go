package subscriptioncompat

import (
	"bytes"
	"encoding/json"
	"maps"
	"slices"
)

// NativeHostID is stamped only by the local renderer. A numeric ID in imported
// YAML cannot turn a third-party proxy into a native landing.
type NativeHostID int

const clientFallbackKey = "x-client-fallbacks"

type clientFallback struct {
	ClientID int    `json:"client-id"`
	Name     string `json:"name"`
	Hosts    []int  `json:"hosts"`
	Chain    *struct {
		HostID   int    `json:"host-id"`
		SourceID int    `json:"source-id"`
		Entry    string `json:"entry"`
		Name     string `json:"name"`
	} `json:"chain"`
}

// This extension belongs to the policy editor. Never copy it to client YAML.
func clientFallbacks(doc map[string]any) (map[int]*clientFallback, error) {
	raw, exists := doc[clientFallbackKey]
	if !exists {
		return nil, nil
	}
	data, err := json.Marshal(raw)
	if err != nil {
		return nil, ErrInvalid
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	var entries []clientFallback
	if decoder.Decode(&entries) != nil || entries == nil {
		return nil, ErrInvalid
	}
	taken := map[string]bool{ExternalGroup: true, LocalPlaceholder: true}
	for _, group := range mapList(doc["proxy-groups"]) {
		name, _ := group["name"].(string)
		taken[name] = true
	}
	validName := func(name string) bool { return cleanText(name, 256) && !reserved[name] && !taken[name] }
	byClient := make(map[int]*clientFallback, len(entries))
	for i := range entries {
		f := &entries[i]
		if f.ClientID <= 0 || byClient[f.ClientID] != nil || !validName(f.Name) || len(f.Hosts) == 0 || len(f.Hosts) > 128 {
			return nil, ErrInvalid
		}
		seen := map[int]bool{}
		for _, id := range f.Hosts {
			if id <= 0 || seen[id] {
				return nil, ErrInvalid
			}
			seen[id] = true
		}
		if c := f.Chain; c != nil && (c.HostID <= 0 || c.SourceID <= 0 || !cleanText(c.Entry, 256) || !validName(c.Name) || c.Name == f.Name) {
			return nil, ErrInvalid
		}
		byClient[f.ClientID] = f
	}
	return byClient, nil
}

// Resolve only hosts already emitted into this client's primary selector.
// Missing or ambiguous entries must never substitute a source-wide selector.
func (f *clientFallback) apply(config map[string]any, primary string, hosts map[int][]map[string]any, entries []string, used map[string]bool) {
	groups := mapList(config["proxy-groups"])
	idx := slices.IndexFunc(groups, func(g map[string]any) bool { return g["name"] == primary && g["type"] == "select" })
	if idx < 0 {
		return
	}
	manual := stringList(groups[idx]["proxies"])
	visible := map[string]bool{}
	for _, n := range manual {
		visible[n] = true
	}
	var members []string
	for _, id := range f.Hosts {
		for _, p := range hosts[id] {
			if name, _ := p["name"].(string); visible[name] {
				members = append(members, name)
			}
		}
	}
	name := allocateName(f.Name, "fallback", used)
	if c := f.Chain; c != nil && len(entries) == 1 && len(hosts[c.HostID]) == 1 {
		landing := hosts[c.HostID][0]
		if at := slices.Index(manual, landing["name"].(string)); at >= 0 {
			chain := maps.Clone(landing)
			// Only the original landing gets the inbound's standalone hop.
			delete(chain, InboundDialerMarker)
			label := allocateName(c.Name, "fallback-chain", used)
			chain["name"], chain["dialer-proxy"] = label, entries[0]
			config["proxies"] = append(mapList(config["proxies"]), chain)
			manual = slices.Insert(manual, at, label)
			members = append(members, label)
		}
	}
	if len(members) == 0 {
		members = []string{"REJECT"}
	}
	groups[idx]["proxies"] = slices.Insert(manual, 0, name)
	group := map[string]any{
		"name": name, "type": "fallback", "proxies": members,
		"url": "https://cp.cloudflare.com/generate_204", "expected-status": 204,
		"interval": 60, "timeout": 5000, "lazy": false, "max-failed-times": 2,
	}
	config["proxy-groups"] = slices.Insert(groups, idx+1, group)
}
