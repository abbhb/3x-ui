package subscriptioncompat

import (
	"bytes"
	"encoding/json"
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
