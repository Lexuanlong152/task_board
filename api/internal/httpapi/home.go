package httpapi

import (
	"context"
	"net/http"

	"taskboard/api/internal/authz"
	"taskboard/api/internal/store"
)

func (s *Server) listBoards(w http.ResponseWriter, r *http.Request) error {
	list, err := s.store.BoardLinks(r.Context(), currentUser(r).ID)
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, list)
}

// starBoard và openedBoard chỉ đổi lối tắt của chính người gọi, nên ai xem được bảng cũng làm được.
func (s *Server) starBoard(starred bool) func(http.ResponseWriter, *http.Request) error {
	return func(w http.ResponseWriter, r *http.Request) error {
		id, _, err := s.authorize(r, store.Board, authz.ViewBoard)
		if err != nil {
			return err
		}
		if err := s.store.StarBoard(r.Context(), currentUser(r).ID, id, starred); err != nil {
			return err
		}
		return noContent(w)
	}
}

func (s *Server) openedBoard(w http.ResponseWriter, r *http.Request) error {
	id, _, err := s.authorize(r, store.Board, authz.ViewBoard)
	if err != nil {
		return err
	}
	if err := s.store.OpenedBoard(r.Context(), currentUser(r).ID, id); err != nil {
		return err
	}
	return noContent(w)
}

func (s *Server) myCards(load func(context.Context, string) ([]store.MyCard, error)) func(http.ResponseWriter, *http.Request) error {
	return func(w http.ResponseWriter, r *http.Request) error {
		cards, err := load(r.Context(), currentUser(r).ID)
		if err != nil {
			return err
		}
		return writeJSON(w, http.StatusOK, cards)
	}
}
