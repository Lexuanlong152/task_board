package httpapi

import (
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"taskboard/api/internal/authz"
	"taskboard/api/internal/store"
)

func (s *Server) search(w http.ResponseWriter, r *http.Request) error {
	query := r.URL.Query().Get("q")
	if !utf8.ValidString(query) || strings.ContainsRune(query, 0) || utf8.RuneCountInString(query) > 200 {
		return badRequest("Từ khóa quá dài hoặc không hợp lệ.")
	}
	words := strings.Fields(query)
	hits, err := s.store.Search(r.Context(), currentUser(r).ID, words[:min(len(words), 10)])
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, hits)
}

// getActivity phục vụ cả lịch sử của bảng lẫn của một thẻ.
func (s *Server) getActivity(kind store.Resource) func(http.ResponseWriter, *http.Request) error {
	return func(w http.ResponseWriter, r *http.Request) error {
		id, access, err := s.authorize(r, kind, authz.ViewBoard)
		if err != nil {
			return err
		}
		var before int64
		if v := r.URL.Query().Get("before"); v != "" {
			if before, err = strconv.ParseInt(v, 10, 64); err != nil || before <= 0 {
				return badRequest("Trang lịch sử không hợp lệ.")
			}
		}
		var cardID *string
		if kind == store.CardRes {
			cardID = &id
		}
		page, err := s.store.Activity(r.Context(), access.BoardID, cardID, before)
		if err != nil {
			return err
		}
		columns, err := s.store.ColumnNames(r.Context(), access.BoardID)
		if err != nil {
			return err
		}
		return writeJSON(w, http.StatusOK, map[string]any{
			"items": page.Items, "more": page.More, "people": newPeople(page.People), "columns": columns,
		})
	}
}

func (s *Server) getStats(w http.ResponseWriter, r *http.Request) error {
	id, _, err := s.authorize(r, store.Board, authz.ViewBoard)
	if err != nil {
		return err
	}
	stats, err := s.store.Stats(r.Context(), id, s.cfg.Location.String())
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, stats)
}
