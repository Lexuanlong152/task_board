package httpapi

import "net/http"

func (s *Server) listNotifications(w http.ResponseWriter, r *http.Request) error {
	list, unread, err := s.store.Notifications(r.Context(), currentUser(r).ID)
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, map[string]any{"items": list, "unread": unread})
}

func (s *Server) readNotifications(w http.ResponseWriter, r *http.Request) error {
	in, err := readJSON[struct{ ID *string }](w, r) // không có id là đánh dấu tất cả
	if err != nil {
		return err
	}
	if err := optionalID(in.ID); err != nil {
		return err
	}
	if err := s.store.ReadNotifications(r.Context(), currentUser(r).ID, in.ID); err != nil {
		return err
	}
	return noContent(w)
}
