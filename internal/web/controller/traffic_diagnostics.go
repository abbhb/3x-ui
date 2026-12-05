package controller

import (
	"errors"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/trafficdiag"
	"github.com/mhsanaei/3x-ui/v3/internal/xray"
)

type diagnosticClient struct {
	ID    int    `json:"id"`
	Email string `json:"email"`
}

func diagnosticClients(c *gin.Context, clientID int, search string) ([]diagnosticClient, error) {
	rows := []diagnosticClient{}
	query := database.GetDB().WithContext(c.Request.Context()).Table("clients").
		Select("DISTINCT clients.id, clients.email").
		Joins("JOIN client_inbounds ON clients.id = client_inbounds.client_id").
		Joins("JOIN inbounds ON inbounds.id = client_inbounds.inbound_id").
		Where("(inbounds.node_id IS NULL OR inbounds.node_id = 0) AND inbounds.enable = ? AND clients.enable = ?", true, true).
		Where("inbounds.protocol IN ?", []string{"vless", "vmess", "trojan", "shadowsocks", "hysteria", "http", "mixed"})
	if clientID > 0 {
		query = query.Where("clients.id = ?", clientID)
	}
	if search != "" {
		pattern := "%" + strings.ToLower(search) + "%"
		if id, err := strconv.Atoi(strings.TrimPrefix(search, "#")); err == nil && id > 0 {
			query = query.Where("(clients.id = ? OR LOWER(clients.email) LIKE ?)", id, pattern)
		} else {
			query = query.Where("LOWER(clients.email) LIKE ?", pattern)
		}
	}
	err := query.Order("clients.email, clients.id").Limit(50).Scan(&rows).Error
	return rows, err
}

func (a *XraySettingController) registerTrafficDiagnostics(g *gin.RouterGroup) {
	group := g.Group("/trafficDiagnostics")
	group.GET("/clients", func(c *gin.Context) {
		search := strings.TrimSpace(c.Query("search"))
		if len(search) > 256 {
			jsonObj(c, nil, errors.New("client search is too long"))
			return
		}
		rows, err := diagnosticClients(c, 0, search)
		jsonObj(c, rows, err)
	})
	group.GET("/captures", func(c *gin.Context) {
		root := xray.GetTrafficDiagnosticsPath()
		rows, err := trafficdiag.List(root, 0, time.Now())
		ready := trafficdiag.RecorderReady(root)
		if !ready {
			for i := range rows {
				if rows[i].State == "recording" || rows[i].State == "pending" {
					rows[i].State = "interrupted"
				}
			}
		}
		jsonObj(c, gin.H{"ready": ready, "archives": rows}, err)
	})
	group.POST("/captures/start", func(c *gin.Context) {
		var input struct {
			ClientID int `json:"clientId"`
			Minutes  int `json:"minutes"`
		}
		if err := c.ShouldBindJSON(&input); err != nil || input.ClientID <= 0 || input.Minutes < 1 || input.Minutes > 60 {
			jsonObj(c, nil, errors.New("select a client and a duration of 1 to 60 minutes"))
			return
		}
		clients, err := diagnosticClients(c, input.ClientID, "")
		if err != nil {
			jsonObj(c, nil, err)
			return
		}
		if len(clients) != 1 {
			jsonObj(c, nil, errors.New("client has no eligible enabled inbound on this service"))
			return
		}
		now := time.Now().UTC()
		node, _ := os.Hostname()
		if node == "" || len(node) > 100 {
			node = "3x-ui"
		}
		control := trafficdiag.Control{
			ID: strings.ReplaceAll(uuid.NewString(), "-", ""), ClientID: clients[0].ID, Identity: clients[0].Email,
			Node: node, Start: now, End: now.Add(time.Duration(input.Minutes) * time.Minute), MaxBytes: trafficdiag.MaxBytes,
		}
		err = trafficdiag.Start(xray.GetTrafficDiagnosticsPath(), control)
		jsonObj(c, control.ID, err)
	})
	group.POST("/captures/:clientId/:id/stop", func(c *gin.Context) {
		id := hostParam(c, "clientId")
		jsonObj(c, nil, trafficdiag.Stop(xray.GetTrafficDiagnosticsPath(), id, c.Param("id"), time.Now().UTC()))
	})
	group.GET("/captures/:clientId/:id", func(c *gin.Context) {
		offset, offsetErr := strconv.ParseInt(c.DefaultQuery("offset", "0"), 10, 64)
		end, endErr := strconv.ParseInt(c.DefaultQuery("end", "0"), 10, 64)
		if offsetErr != nil || endErr != nil || offset < 0 || end < 0 {
			jsonObj(c, nil, errors.New("invalid diagnostic archive range"))
			return
		}
		page, err := trafficdiag.ReadPage(xray.GetTrafficDiagnosticsPath(), hostParam(c, "clientId"), c.Param("id"), offset, end)
		jsonObj(c, page, err)
	})
}
