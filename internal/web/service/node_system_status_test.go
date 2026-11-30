package service

import (
	"slices"
	"testing"

	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/web/runtime"
)

func TestNodeSystemStatusReadsRegisteredNode(t *testing.T) {
	svc, node, respond := availabilityNodeFixture(t,
		`{"success":true,"obj":{"tcpCount":47,"udpCount":0,"disk":{"current":25,"total":100},"uptime":60}}`)
	if err := database.GetDB().Model(node).Update("api_token", "test-token").Error; err != nil {
		t.Fatal(err)
	}
	previous := runtime.GetManager()
	runtime.SetManager(runtime.NewManager(runtime.LocalDeps{}))
	t.Cleanup(func() { runtime.SetManager(previous) })

	got, err := svc.SystemStatus(t.Context(), node.Id)
	if err != nil {
		t.Fatal(err)
	}
	if got.TcpCount != 47 || got.UdpCount != 0 || got.Disk.Current != 25 || got.Uptime != 60 {
		t.Fatalf("unexpected node status: %+v", got)
	}
	if slices.Contains(got.UnavailableMetrics, "udpCount") {
		t.Fatal("reported zero UDP sockets should be available")
	}

	respond(`{"success":true,"obj":{"tcpCount":11,"unavailableMetrics":["cpu"]}}`)
	got, err = svc.SystemStatus(t.Context(), node.Id)
	if err != nil {
		t.Fatal(err)
	}
	if got.TcpCount != 11 || !slices.Contains(got.UnavailableMetrics, "udpCount") ||
		!slices.Contains(got.UnavailableMetrics, "cpu") {
		t.Fatalf("unexpected legacy node status: %+v", got)
	}

	respond(`{"success":true,"obj":null}`)
	if _, err := svc.SystemStatus(t.Context(), node.Id); err == nil {
		t.Fatal("expected a missing sample to be unavailable")
	}
}
