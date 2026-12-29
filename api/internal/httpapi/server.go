// Package httpapi là lớp HTTP: đọc dữ liệu vào, kiểm tra quyền, gọi store và trả JSON.
package httpapi

import (
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"

	"taskboard/api/internal/config"
	"taskboard/api/internal/realtime"
	"taskboard/api/internal/store"
)

type Server struct {
	cfg     config.Config
	store   *store.Store
	hub     *realtime.Hub
	google  *google
	invites *limiter
}

func New(cfg config.Config, st *store.Store, hub *realtime.Hub) *Server {
	return &Server{
		cfg:     cfg,
		store:   st,
		hub:     hub,
		google:  &google{cfg: cfg},
		invites: newLimiter(30, time.Hour),
	}
}

func (s *Server) Handler() (http.Handler, error) {
	// Chặn CSRF bằng Sec-Fetch-Site / Origin; bổ sung cho cookie SameSite=Lax.
	csrf := http.NewCrossOriginProtection()
	if err := csrf.AddTrustedOrigin(s.cfg.AppURL); err != nil {
		return nil, err
	}
	csrf.SetDenyHandler(handle(func(http.ResponseWriter, *http.Request) error {
		return apiError{status: http.StatusForbidden, Code: "cross_origin", Message: "Yêu cầu bị từ chối vì đến từ trang khác."}
	}))

	r := chi.NewRouter()
	r.Use(middleware.Logger, middleware.Recoverer, csrf.Handler)
	r.NotFound(handle(func(http.ResponseWriter, *http.Request) error { return store.ErrNotFound }))

	r.Route("/api", func(r chi.Router) {
		r.Get("/health", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
		r.Get("/auth/google", s.googleLogin)
		r.Get("/auth/google/callback", s.googleCallback)
		r.Post("/auth/refresh", handle(s.refresh))
		r.Post("/auth/logout", handle(s.logout))

		r.Post("/invites/lookup", handle(s.lookupInvite))

		r.Group(func(r chi.Router) {
			r.Use(s.requireUser)
			r.Get("/me", handle(s.me))
			r.Patch("/me", handle(s.updateMe))
			r.Put("/me/avatar", handle(s.uploadAvatar))
			r.Delete("/me/avatar", handle(s.deleteAvatar))
			r.Get("/avatars/{file}", handle(s.avatar))

			r.Get("/workspaces", handle(s.listWorkspaces))
			r.Post("/workspaces", handle(s.createWorkspace))
			r.Get("/workspaces/{id}", handle(s.getWorkspace))
			r.Delete("/workspaces/{id}", handle(s.deleteWorkspace))
			r.Post("/workspaces/{id}/boards", handle(s.createBoard))
			r.Get("/workspaces/{id}/invites", handle(s.listInvites))
			r.Post("/workspaces/{id}/invites", handle(s.createInvite))
			r.Delete("/workspaces/{id}/invites/{inviteId}", handle(s.deleteInvite))
			r.Patch("/workspaces/{id}/members/{userId}", handle(s.updateMember))
			r.Delete("/workspaces/{id}/members/{userId}", handle(s.removeMember))
			r.Post("/invites/accept", handle(s.acceptInvite))

			r.Get("/boards/{id}", handle(s.getBoard))
			r.Patch("/boards/{id}", handle(s.updateBoard))
			r.Get("/boards/{id}/live", handle(s.live))
			r.Get("/boards/{id}/archived", handle(s.getArchived))
			r.Post("/boards/{id}/columns", handle(s.createColumn))
			r.Post("/boards/{id}/labels", handle(s.createLabel))

			r.Patch("/columns/{id}", handle(s.updateColumn))
			r.Post("/columns/{id}/move", handle(s.moveColumn))
			r.Post("/columns/{id}/cards", handle(s.createCard))

			r.Patch("/labels/{id}", handle(s.updateLabel))
			r.Delete("/labels/{id}", handle(s.deleteLabel))

			r.Patch("/cards/{id}", handle(s.updateCard))
			r.Post("/cards/{id}/move", handle(s.moveCard))
			r.Post("/cards/{id}/archive", handle(s.archiveCard(true)))
			r.Post("/cards/{id}/restore", handle(s.archiveCard(false)))
		})
	})
	return r, nil
}
