package controller

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/database/dbtest"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
	"github.com/mhsanaei/3x-ui/v3/internal/web/service"
)

func TestPortalSubscriptionLinkOwnershipAndMetadataOnlyList(t *testing.T) {
	dbtest.InitDB(t, filepath.Join(t.TempDir(), "portal-links.sqlite"))
	t.Setenv("XUI_MGMA_TOKEN_PEPPER", "synthetic-portal-links-test-pepper-over-32-bytes")
	svc := &service.CommerceService{}
	settings, err := svc.Settings()
	if err != nil {
		t.Fatal(err)
	}
	settings.Enabled, settings.PublicURL = true, "https://portal.example.test"
	if err := svc.SaveSettings(settings); err != nil {
		t.Fatal(err)
	}
	makeOwner := func(name string) string {
		t.Helper()
		client := model.ClientRecord{Email: name, SubID: "sub-" + name, Enable: true}
		if err := database.GetDB().Create(&client).Error; err != nil {
			t.Fatal(err)
		}
		account := model.PortalAccount{Username: name, IsActive: true, ClientID: &client.Id}
		if err := database.GetDB().Create(&account).Error; err != nil {
			t.Fatal(err)
		}
		token, err := svc.LoginToken(account)
		if err != nil {
			t.Fatal(err)
		}
		return token
	}
	owner, other := makeOwner("owner"), makeOwner("other")
	// Small deployments must support link management with one DB connection.
	pool, err := database.GetDB().DB()
	if err != nil {
		t.Fatal(err)
	}
	pool.SetMaxOpenConns(1)
	router := gin.New()
	NewPortalController(router.Group("/prefix"))
	request := func(method, path, token, body string, status int) string {
		t.Helper()
		req := httptest.NewRequest(method, "/prefix/api/portal/subscription-links"+path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		out := httptest.NewRecorder()
		router.ServeHTTP(out, req)
		if out.Code != status {
			t.Fatalf("%s %s: got %d want %d", method, path, out.Code, status)
		}
		if !strings.Contains(out.Header().Get("Cache-Control"), "no-store") {
			t.Fatal("missing no-store")
		}
		return out.Body.String()
	}
	created := request("POST", "", owner, `{"name":"Phone","client_id":999}`, 200)
	var link service.PortalLinkIssued
	if err := json.Unmarshal([]byte(created), &link); err != nil || link.ID <= 0 {
		t.Fatalf("create=%v", err)
	}
	path := fmt.Sprintf("/%d", link.ID)
	request("GET", path, "", "", 401)
	request("GET", path, other, "", 404)
	request("DELETE", path, other, "", 404)
	listed := request("GET", "", owner, "", 200)
	if !strings.Contains(listed, "Phone") || strings.Contains(listed, "token=") || strings.Contains(listed, "token_cipher") || strings.Contains(listed, "digest") {
		t.Fatal("metadata response invalid")
	}
	if request("GET", "", other, "", 200) != "[]" {
		t.Fatal("cross-account list leaked")
	}
	revealed := request("GET", path, owner, "", 200)
	if !strings.Contains(revealed, "token=") {
		t.Fatal("owner cannot retrieve URL")
	}
	request("DELETE", "/invalid", owner, "", 400)
	request("DELETE", path, owner, "", 200)
	request("GET", path, owner, "", 404)
	request("DELETE", path, owner, "", 404)
}
