//go:build linux || darwin

package controller

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/database/dbtest"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
	"github.com/mhsanaei/3x-ui/v3/internal/trafficdiag"
	"github.com/mhsanaei/3x-ui/v3/internal/xray"
)

func TestTrafficDiagnosticsUsesTheSelectedServicesNativeClient(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("XUI_DB_FOLDER", dir)
	dbtest.InitDB(t, filepath.Join(dir, "panel.db"))
	db := database.GetDB()
	local, other := model.ClientRecord{Email: "fixture@example.test", Enable: true}, model.ClientRecord{Email: "remote@example.test", Enable: true}
	remoteID := 7
	first := model.Inbound{Tag: "local-hy2", Protocol: model.Hysteria, Enable: true}
	second := model.Inbound{Tag: "remote-vless", Protocol: model.VLESS, Enable: true, NodeID: &remoteID}
	for _, model := range []any{&local, &other, &first, &second} {
		if err := db.Create(model).Error; err != nil {
			t.Fatal(err)
		}
	}
	for _, link := range []model.ClientInbound{
		{ClientId: local.Id, InboundId: first.Id}, {ClientId: other.Id, InboundId: second.Id},
	} {
		if err := db.Create(&link).Error; err != nil {
			t.Fatal(err)
		}
	}
	root := xray.GetTrafficDiagnosticsPath()
	lock, err := trafficdiag.ClaimRecorder(root)
	if err != nil {
		t.Fatal(err)
	}
	defer lock.Close()
	engine := gin.New()
	NewXraySettingController(engine.Group("/panel/api"))
	request := func(method, path, payload string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, "/panel/api/xray/trafficDiagnostics"+path, strings.NewReader(payload))
		req.Header.Set("Content-Type", "application/json")
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, req)
		if response.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatalf("sensitive response can be cached: %v", response.Header())
		}
		return response
	}
	list := request(http.MethodGet, "/clients", "")
	if !strings.Contains(list.Body.String(), local.Email) || strings.Contains(list.Body.String(), other.Email) {
		t.Fatalf("client list escaped local service scope: %s", list.Body)
	}
	search := request(http.MethodGet, "/clients?search=%23"+strconv.Itoa(local.Id), "")
	if !strings.Contains(search.Body.String(), local.Email) {
		t.Fatalf("search did not find the client by native ID: %s", search.Body)
	}
	search = request(http.MethodGet, "/clients?search="+strconv.Itoa(other.Id), "")
	if strings.Contains(search.Body.String(), other.Email) {
		t.Fatalf("ID search escaped local service scope: %s", search.Body)
	}
	enabled := request(http.MethodPost, "/sampling/", `{"rate":100}`)
	if !strings.Contains(enabled.Body.String(), `"success":true`) {
		t.Fatalf("enable sampling: %s", enabled.Body)
	}
	policy, err := trafficdiag.ReadSamplingPolicy(root)
	if err != nil || policy.Rate != 100 || len(policy.Clients) != 1 || policy.Clients[local.Email] != local.Id {
		t.Fatalf("sampling policy escaped the local service: %+v, %v", policy, err)
	}
	state := request(http.MethodGet, "/sampling/", "")
	if !strings.Contains(state.Body.String(), `"runtime":null`) {
		t.Fatalf("manual recorder was mistaken for a sampling-capable core: %s", state.Body)
	}
	paused := request(http.MethodPost, "/sampling/", `{"rate":0}`)
	if !strings.Contains(paused.Body.String(), `"success":true`) {
		t.Fatalf("pause sampling: %s", paused.Body)
	}
	if pausedPolicy, err := trafficdiag.ReadSamplingPolicy(root); err != nil || pausedPolicy.Rate != 0 {
		t.Fatalf("pause was not persisted: %+v, %v", pausedPolicy, err)
	}
	start := func(clientID int) *httptest.ResponseRecorder {
		return request(http.MethodPost, "/captures/start", `{"clientId":`+strconv.Itoa(clientID)+`,"minutes":30}`)
	}
	if refused := start(other.Id); !strings.Contains(refused.Body.String(), `"success":false`) {
		t.Fatalf("remote-only client captured on the panel core: %s", refused.Body)
	}
	response := start(local.Id)
	var result struct {
		Success bool
		Obj     string
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil || !result.Success || result.Obj == "" {
		t.Fatalf("start capture: %s, %v", response.Body, err)
	}
	spec, err := trafficdiag.ReadControl(root, local.Id)
	if err != nil || spec.Identity != local.Email || spec.ID != result.Obj {
		t.Fatalf("control did not use the native Client identity: %+v, %v", spec, err)
	}
	stop := request(http.MethodPost, "/captures/"+strconv.Itoa(local.Id)+"/"+spec.ID+"/stop", "")
	if !strings.Contains(stop.Body.String(), `"success":true`) {
		t.Fatalf("stop capture: %s", stop.Body)
	}
	if stopped, err := trafficdiag.ReadControl(root, local.Id); err != nil || stopped.StoppedAt.IsZero() {
		t.Fatalf("stop was not persisted: %+v, %v", stopped, err)
	}
}
