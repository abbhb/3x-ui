package controller

import (
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/mhsanaei/3x-ui/v3/internal/trafficdiag"
	"github.com/mhsanaei/3x-ui/v3/internal/web/service"
	"github.com/mhsanaei/3x-ui/v3/internal/xray"
)

func registerTrafficSampling(group *gin.RouterGroup) {
	group.GET("/", func(c *gin.Context) {
		root := xray.GetTrafficDiagnosticsPath()
		policy, err := trafficdiag.ReadSamplingPolicy(root)
		jsonObj(c, gin.H{
			"rate":          policy.Rate,
			"clients":       len(policy.Clients),
			"retentionDays": int(trafficdiag.SampleRetention / (24 * time.Hour)),
			"diskBytes":     trafficdiag.SampleDiskBytes,
			"archiveLimit":  trafficdiag.SampleArchiveLimit,
			"runtime":       trafficdiag.ReadSamplingStatus(root, time.Now()),
		}, err)
	})
	group.POST("/", func(c *gin.Context) {
		var input struct {
			Rate *int `json:"rate"`
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
		if err := c.ShouldBindJSON(&input); err != nil || input.Rate == nil {
			jsonObj(c, nil, errors.New("provide a sampling rate between 0 and 100"))
			return
		}
		jsonObj(c, nil, service.SyncTrafficSampling(c.Request.Context(), input.Rate))
	})
	group.GET("/archives", func(c *gin.Context) {
		root := xray.GetTrafficDiagnosticsPath()
		clientID, err := strconv.Atoi(c.DefaultQuery("clientId", "0"))
		if err != nil || clientID < 0 {
			jsonObj(c, nil, errors.New("invalid archive client ID"))
			return
		}
		rows, err := trafficdiag.ListSampleArchives(root, clientID)
		jsonObj(c, rows, err)
	})
	group.GET("/archives/:id", func(c *gin.Context) {
		gzip, err := trafficdiag.ReadSampleArchive(xray.GetTrafficDiagnosticsPath(), c.Param("id"))
		if err != nil {
			jsonObj(c, nil, err)
			return
		}
		// Native remote management forwards JSON and caps response bodies.
		// One bounded gzip segment can be sent unchanged in that envelope.
		jsonObj(c, gin.H{"gzip": gzip}, nil)
	})
}
