package service

import (
	"context"
	"errors"
	"os"
	"reflect"
	"strconv"
	"strings"
	"sync"

	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/trafficdiag"
	"github.com/mhsanaei/3x-ui/v3/internal/xray"
)

type TrafficDiagnosticClient struct {
	ID    int    `json:"id"`
	Email string `json:"email"`
}

// Both diagnostic modes use the canonical enabled clients attached to this
// service's enabled inbounds. The master delegates that lookup to each node.
func TrafficDiagnosticClients(ctx context.Context, id int, search string, limit int) ([]TrafficDiagnosticClient, error) {
	rows := []TrafficDiagnosticClient{}
	query := database.GetDB().WithContext(ctx).Table("clients").
		Select("DISTINCT clients.id, clients.email").
		Joins("JOIN client_inbounds ON clients.id = client_inbounds.client_id").
		Joins("JOIN inbounds ON inbounds.id = client_inbounds.inbound_id").
		Where("(inbounds.node_id IS NULL OR inbounds.node_id = 0) AND inbounds.enable = ? AND clients.enable = ?", true, true).
		Where("inbounds.protocol IN ?", []string{"vless", "vmess", "trojan", "shadowsocks", "hysteria", "http", "mixed"})
	if id > 0 {
		query = query.Where("clients.id = ?", id)
	}
	if search != "" {
		pattern := "%" + strings.ToLower(search) + "%"
		if id, err := strconv.Atoi(strings.TrimPrefix(search, "#")); err == nil && id > 0 {
			query = query.Where("(clients.id = ? OR LOWER(clients.email) LIKE ?)", id, pattern)
		} else {
			query = query.Where("LOWER(clients.email) LIKE ?", pattern)
		}
	}
	err := query.Order("clients.email, clients.id").Limit(limit).Scan(&rows).Error
	return rows, err
}

var samplingPolicyMu sync.Mutex

// SyncTrafficSampling updates the core's snapshot. Without a new rate, a
// periodic refresh follows changes to native client and inbound grants.
func SyncTrafficSampling(ctx context.Context, rate *int) error {
	samplingPolicyMu.Lock()
	defer samplingPolicyMu.Unlock()
	root := xray.GetTrafficDiagnosticsPath()
	current, err := trafficdiag.ReadSamplingPolicy(root)
	if err != nil {
		return err
	}
	next := current
	if rate != nil {
		next.Rate = *rate
	}
	if next.Rate < 0 || next.Rate > 100 {
		return errors.New("sampling rate must be between 0 and 100")
	}
	if next.Rate > 0 {
		clients, err := TrafficDiagnosticClients(ctx, 0, "", 10001)
		if err != nil {
			return err
		}
		next.Clients = make(map[string]int, len(clients))
		for _, client := range clients {
			next.Clients[client.Email] = client.ID
		}
		node, _ := os.Hostname()
		if node == "" || len(node) > 100 {
			node = "3x-ui"
		}
		next.Node = node
	} else {
		next.Clients = nil
	}
	if reflect.DeepEqual(current, next) {
		return nil
	}
	return trafficdiag.SaveSamplingPolicy(root, next)
}
