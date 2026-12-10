package web

import (
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"io"
	"mime/multipart"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
	"github.com/mhsanaei/3x-ui/v3/internal/web/service"
	"github.com/mhsanaei/3x-ui/v3/internal/web/service/panel"
)

func TestPortalContentPublication(t *testing.T) {
	engine := newTestEngine(t)
	t.Setenv("XUI_MGMA_TOKEN_PEPPER", "portal-content-test-pepper-over-thirty-two-bytes")
	svc := &service.CommerceService{}
	settings, err := svc.Settings()
	if err != nil {
		t.Fatal(err)
	}
	settings.Enabled, settings.PublicURL = true, "https://portal.example.test"
	if err := svc.SaveSettings(settings); err != nil {
		t.Fatal(err)
	}

	account := model.PortalAccount{Username: "content-reader", IsActive: true}
	if err := database.GetDB().Create(&account).Error; err != nil {
		t.Fatal(err)
	}
	customer, err := svc.LoginToken(account)
	if err != nil {
		t.Fatal(err)
	}
	tokens := &panel.ApiTokenService{}
	admin, err := tokens.Create("content-admin", model.ApiScopeAdmin, 0)
	if err != nil {
		t.Fatal(err)
	}
	monitor, err := tokens.Create("content-monitor", model.ApiScopeMonitor, 0)
	if err != nil {
		t.Fatal(err)
	}

	request := func(method, path, token, mediaType string, body io.Reader, want int) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, path, body)
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		if mediaType != "" {
			r.Header.Set("Content-Type", mediaType)
		}
		out := httptest.NewRecorder()
		engine.ServeHTTP(out, r)
		if out.Code != want {
			t.Fatalf("%s %s: got %d want %d, body %s", method, path, out.Code, want, out.Body.String())
		}
		return out
	}

	const adminContent = "/panel/api/commerce"
	const portalContent = "/api/portal"
	const jsonType = "application/json"
	request("GET", portalContent+"/announcements", "", "", nil, 401)
	request("GET", adminContent+"/announcements", customer, "", nil, 401)
	request("PUT", adminContent+"/cover", monitor.Token, "", nil, 403)
	request("GET", portalContent+"/cover", "", "", nil, 404)

	upload := func(data []byte, want int) {
		t.Helper()
		var body bytes.Buffer
		form := multipart.NewWriter(&body)
		part, err := form.CreateFormFile("image", "cover.png")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := part.Write(data); err != nil {
			t.Fatal(err)
		}
		if err := form.Close(); err != nil {
			t.Fatal(err)
		}
		request("PUT", adminContent+"/cover", admin.Token, form.FormDataContentType(), &body, want)
	}
	var cover bytes.Buffer
	if err := png.Encode(&cover, image.NewRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	upload(cover.Bytes(), 200)
	upload([]byte("This file is not an image."), 400)
	gotCover := request("GET", portalContent+"/cover", "", "", nil, 200)
	if gotCover.Header().Get("Content-Type") != "image/png" ||
		gotCover.Header().Get("X-Content-Type-Options") != "nosniff" ||
		!bytes.Equal(gotCover.Body.Bytes(), cover.Bytes()) {
		t.Fatal("cover was not returned as the validated PNG")
	}
	var config struct {
		CoverUpdatedAt int64 `json:"cover_updated_at"`
	}
	out := request("GET", portalContent+"/config", "", "", nil, 200)
	if err := json.Unmarshal(out.Body.Bytes(), &config); err != nil || config.CoverUpdatedAt <= 0 {
		t.Fatalf("cover version was not advertised: %v %s", err, out.Body)
	}
	request("DELETE", adminContent+"/cover", admin.Token, "", nil, 200)
	request("GET", portalContent+"/cover", "", "", nil, 404)

	input := `{"title":"Maintenance notice","body_html":"<h2>Service window</h2><p><strong>09:00</strong> <a href=\"https://example.test/docs\">Details</a></p><script>omitted</script>"}`
	out = request("POST", adminContent+"/announcements", admin.Token, jsonType, strings.NewReader(input), 200)
	var saved struct {
		Obj model.PortalAnnouncement `json:"obj"`
	}
	if err := json.Unmarshal(out.Body.Bytes(), &saved); err != nil || saved.Obj.ID <= 0 || saved.Obj.PublishedAt != 0 {
		t.Fatalf("draft was not saved: %v %s", err, out.Body)
	}
	path := "/announcements/" + strconv.Itoa(saved.Obj.ID)
	request("GET", portalContent+path, customer, "", nil, 404)
	out = request("GET", portalContent+"/announcements", customer, "", nil, 200)
	if strings.Contains(out.Body.String(), "Maintenance notice") {
		t.Fatal("draft leaked into the customer list")
	}
	request("PUT", adminContent+path+"/publication", monitor.Token, jsonType, strings.NewReader(`{"published":true}`), 403)
	request("PUT", adminContent+path+"/publication", admin.Token, jsonType, strings.NewReader(`{"published":true}`), 200)
	request("PUT", adminContent+path+"/publication", admin.Token, jsonType, strings.NewReader(`{"published":true}`), 200)
	out = request("GET", portalContent+path, customer, "", nil, 200)
	var published model.PortalAnnouncement
	if err := json.Unmarshal(out.Body.Bytes(), &published); err != nil || published.PublishedAt <= 0 {
		t.Fatalf("publication did not reach the customer: %v %s", err, out.Body)
	}
	if !strings.Contains(published.BodyHTML, "<strong>09:00</strong>") ||
		!strings.Contains(published.BodyHTML, "https://example.test/docs") ||
		strings.Contains(published.BodyHTML, "script") || strings.Contains(published.BodyHTML, "omitted") {
		t.Fatalf("unexpected sanitized HTML: %s", published.BodyHTML)
	}
	out = request("GET", portalContent+"/announcements", customer, "", nil, 200)
	if !strings.Contains(out.Body.String(), "Maintenance notice") || strings.Contains(out.Body.String(), "body_html") {
		t.Fatal("the public list must contain the title without the body")
	}
	update := `{"title":"Updated notice","body_html":"<p>Service window moved.</p>"}`
	out = request("PUT", adminContent+path, admin.Token, jsonType, strings.NewReader(update), 200)
	if err := json.Unmarshal(out.Body.Bytes(), &saved); err != nil || saved.Obj.PublishedAt != published.PublishedAt {
		t.Fatalf("editing changed the publication time: %v %s", err, out.Body)
	}
	request("PUT", adminContent+path+"/publication", admin.Token, jsonType, strings.NewReader(`{"published":false}`), 200)
	request("GET", portalContent+path, customer, "", nil, 404)
	request("GET", adminContent+path, admin.Token, "", nil, 200)
}
