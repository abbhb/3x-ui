package subscriptioncompat

import (
	"bytes"
	"cmp"
	"encoding/json"
	"maps"
	"slices"

	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
)

const (
	prioritiesKey = "x-node-priorities"
	fallbackName  = "🔄 故障转移"
)

// A host alone ranks a native proxy. A source/node pair ranks a public
// external proxy. A row containing both ranks only the composed relay.
type nodePriority struct {
	Priority    int    `json:"priority"`
	HostID      int    `json:"host-id,omitempty"`
	SourceID    int    `json:"source-id,omitempty"`
	NodeID      int    `json:"node-id,omitempty"`
	Name        string `json:"name,omitempty"`
	legacyEntry string
}

type fallbackPolicy struct {
	name string
	rows []nodePriority
}

func nodePriorities(doc map[string]any) ([]nodePriority, error) {
	raw, ok := doc[prioritiesKey]
	if !ok {
		return nil, nil
	}
	if _, legacy := doc[clientFallbackKey]; legacy {
		return nil, ErrInvalid
	}
	data, err := json.Marshal(raw)
	if err != nil {
		return nil, ErrInvalid
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	var rows []nodePriority
	if decoder.Decode(&rows) != nil || rows == nil || len(rows) > 2048 {
		return nil, ErrInvalid
	}
	names := map[string]bool{fallbackName: true, ExternalGroup: true, LocalPlaceholder: true}
	for _, group := range mapList(doc["proxy-groups"]) {
		name, _ := group["name"].(string)
		if name == fallbackName && len(rows) > 0 {
			return nil, ErrInvalid
		}
		names[name] = true
	}
	ranks := map[int]bool{}
	nodes := map[[3]int]bool{}
	for _, row := range rows {
		key := [3]int{row.HostID, row.SourceID, row.NodeID}
		if row.Priority < 1 || row.Priority > 99999 || ranks[row.Priority] || nodes[key] || row.HostID < 0 || row.SourceID < 0 || row.NodeID < 0 || (row.SourceID == 0) != (row.NodeID == 0) || (row.HostID == 0 && row.SourceID == 0) {
			return nil, ErrInvalid
		}
		if row.HostID > 0 && row.SourceID > 0 {
			if !cleanText(row.Name, 256) || names[row.Name] || reserved[row.Name] {
				return nil, ErrInvalid
			}
			names[row.Name] = true
		} else if row.Name != "" {
			return nil, ErrInvalid
		}
		ranks[row.Priority], nodes[key] = true, true
	}
	slices.SortFunc(rows, func(a, b nodePriority) int { return cmp.Compare(a.Priority, b.Priority) })
	return rows, nil
}

// An existing per-client policy remains scoped until explicitly migrated.
// Never make the first client's preferences global implicitly.
func resolveFallback(doc map[string]any, client *model.ClientRecord) (fallbackPolicy, error) {
	rows, err := nodePriorities(doc)
	if err != nil || rows != nil || client == nil {
		return fallbackPolicy{fallbackName, rows}, err
	}
	old, err := clientFallbacks(doc)
	if err != nil {
		return fallbackPolicy{}, err
	}
	f := old[client.Id]
	if f == nil {
		return fallbackPolicy{}, nil
	}
	for _, id := range f.Hosts {
		rows = append(rows, nodePriority{HostID: id})
	}
	if c := f.Chain; c != nil {
		rows = append(rows, nodePriority{HostID: c.HostID, SourceID: c.SourceID, legacyEntry: c.Entry, Name: c.Name})
	}
	return fallbackPolicy{f.Name, rows}, nil
}

type externalRef struct {
	source, node int
	legacyEntry  string
}

// Resolve references only after plan grants, source selection, protocol
// filtering and the plan's primary-group override have been applied.
func (f fallbackPolicy) apply(config map[string]any, primary string, hosts map[int][]map[string]any, entries map[externalRef][]string, used map[string]bool) {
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
	for _, row := range f.rows {
		if row.SourceID == 0 {
			for _, p := range hosts[row.HostID] {
				if n, _ := p["name"].(string); visible[n] {
					members = append(members, n)
				}
			}
			continue
		}
		hops := entries[externalRef{row.SourceID, row.NodeID, row.legacyEntry}]
		if len(hops) != 1 || (!visible[ExternalGroup] && row.legacyEntry == "") {
			continue
		}
		if row.HostID == 0 {
			members = append(members, hops[0])
			continue
		}
		if len(hosts[row.HostID]) != 1 {
			continue
		}
		landing := hosts[row.HostID][0]
		if at := slices.Index(manual, landing["name"].(string)); at >= 0 {
			chain := maps.Clone(landing)
			delete(chain, InboundDialerMarker)
			label := allocateName(row.Name, "fallback-chain", used)
			chain["name"], chain["dialer-proxy"] = label, hops[0]
			config["proxies"] = append(mapList(config["proxies"]), chain)
			manual = slices.Insert(manual, at, label)
			members = append(members, label)
		}
	}
	if len(members) == 0 {
		return
	}
	name := allocateName(f.name, "fallback", used)
	groups[idx]["proxies"] = slices.Insert(manual, 0, name)
	group := map[string]any{
		"name": name, "type": "fallback", "proxies": uniqueNames(members),
		"url": "https://cp.cloudflare.com/generate_204", "expected-status": 204,
		"interval": 60, "timeout": 5000, "lazy": false, "max-failed-times": 2,
	}
	config["proxy-groups"] = slices.Insert(groups, idx+1, group)
}
