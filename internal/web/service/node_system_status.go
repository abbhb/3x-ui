package service

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/mhsanaei/3x-ui/v3/internal/web/runtime"
)

func (s *NodeService) SystemStatus(ctx context.Context, id int) (*Status, error) {
	node, err := s.GetById(id)
	if err != nil {
		return nil, err
	}
	if !node.Enable {
		return nil, errors.New("node is disabled")
	}
	manager := runtime.GetManager()
	if manager == nil {
		return nil, errors.New("runtime manager unavailable")
	}
	remote, err := manager.RemoteFor(node)
	if err != nil {
		return nil, err
	}
	raw, err := remote.SystemStatus(ctx)
	if err != nil {
		return nil, err
	}
	return decodeNodeSystemStatus(raw)
}

func decodeNodeSystemStatus(raw json.RawMessage) (*Status, error) {
	var sample *struct {
		Status
		TCP *int `json:"tcpCount"`
		UDP *int `json:"udpCount"`
	}
	if err := json.Unmarshal(raw, &sample); err != nil {
		return nil, err
	}
	if sample == nil {
		return nil, errors.New("node status unavailable")
	}
	if sample.Loads == nil {
		sample.Loads = []float64{}
	}
	if sample.TCP != nil {
		sample.TcpCount = *sample.TCP
	} else {
		sample.UnavailableMetrics = append(sample.UnavailableMetrics, "tcpCount")
	}
	if sample.UDP != nil {
		sample.UdpCount = *sample.UDP
	} else {
		sample.UnavailableMetrics = append(sample.UnavailableMetrics, "udpCount")
	}
	return &sample.Status, nil
}
