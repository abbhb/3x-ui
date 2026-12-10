package controller

import (
	"io"
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/mhsanaei/3x-ui/v3/internal/web/service"
)

func servePortalCover(c *gin.Context, svc *service.CommerceService, admin bool) {
	cover, err := svc.PortalCover()
	if err != nil {
		portalReply(c, nil, err, admin)
		return
	}
	c.Header("X-Content-Type-Options", "nosniff")
	c.Data(http.StatusOK, cover.ContentType, cover.Image)
}

func registerAdminPortalContent(group *gin.RouterGroup, svc *service.CommerceService) {
	group.GET("/cover", func(c *gin.Context) { servePortalCover(c, svc, true) })
	group.PUT("/cover", func(c *gin.Context) {
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, service.PortalCoverMaxBytes+(64<<10))
		header, err := c.FormFile("image")
		if err != nil || header.Size > service.PortalCoverMaxBytes {
			portalReply(c, nil, service.ErrPortalInvalid, true)
			return
		}
		file, err := header.Open()
		if err != nil {
			portalReply(c, nil, err, true)
			return
		}
		defer file.Close()
		data, err := io.ReadAll(file)
		if err == nil {
			err = svc.SavePortalCover(data)
		}
		portalReply(c, nil, err, true)
	})
	group.DELETE("/cover", func(c *gin.Context) {
		portalReply(c, nil, svc.ResetPortalCover(), true)
	})

	group.GET("/announcements", func(c *gin.Context) {
		page, err := svc.PortalAnnouncements(portalPage(c), false)
		portalReply(c, page, err, true)
	})
	group.GET("/announcements/:id", func(c *gin.Context) {
		row, err := svc.PortalAnnouncement(portalID(c), false)
		portalReply(c, row, err, true)
	})
	group.POST("/announcements", func(c *gin.Context) {
		var input service.PortalAnnouncementInput
		if c.ShouldBindJSON(&input) != nil {
			portalReply(c, nil, service.ErrPortalInvalid, true)
			return
		}
		row, err := svc.SavePortalAnnouncement(0, input)
		portalReply(c, row, err, true)
	})
	group.PUT("/announcements/:id", func(c *gin.Context) {
		id := portalID(c)
		var input service.PortalAnnouncementInput
		if id == 0 || c.ShouldBindJSON(&input) != nil {
			portalReply(c, nil, service.ErrPortalInvalid, true)
			return
		}
		row, err := svc.SavePortalAnnouncement(id, input)
		portalReply(c, row, err, true)
	})
	group.PUT("/announcements/:id/publication", func(c *gin.Context) {
		var input struct {
			Published *bool `json:"published"`
		}
		if c.ShouldBindJSON(&input) != nil || input.Published == nil {
			portalReply(c, nil, service.ErrPortalInvalid, true)
			return
		}
		portalReply(c, nil, svc.SetPortalAnnouncementPublished(portalID(c), *input.Published), true)
	})
}

func registerPortalAnnouncements(group *gin.RouterGroup, svc *service.CommerceService) {
	group.GET("/announcements", func(c *gin.Context) {
		page, err := svc.PortalAnnouncements(portalPage(c), true)
		portalReply(c, page, err, false)
	})
	group.GET("/announcements/:id", func(c *gin.Context) {
		row, err := svc.PortalAnnouncement(portalID(c), true)
		portalReply(c, row, err, false)
	})
}
