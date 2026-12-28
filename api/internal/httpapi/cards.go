package httpapi

import (
	"net/http"
	"slices"
	"strings"
	"time"

	"taskboard/api/internal/authz"
	"taskboard/api/internal/store"
)

const titleMessage = "Nhập tiêu đề, tối đa 200 ký tự."

var priorities = []string{"none", "low", "medium", "high", "urgent"}

func (s *Server) createCard(w http.ResponseWriter, r *http.Request) error {
	id, access, err := s.authorize(r, store.Column, authz.EditCards)
	if err != nil {
		return err
	}
	in, err := readJSON[struct{ Title string }](w, r)
	if err != nil {
		return err
	}
	in.Title = strings.TrimSpace(in.Title)
	c := checks{}
	c.length("title", in.Title, 1, 200, titleMessage)
	if err := c.err(); err != nil {
		return err
	}
	card, err := s.store.CreateCard(r.Context(), access.BoardID, id, currentUser(r).ID, in.Title)
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusCreated, card)
}

func (s *Server) updateCard(w http.ResponseWriter, r *http.Request) error {
	id, access, err := s.authorize(r, store.CardRes, authz.EditCards)
	if err != nil {
		return err
	}
	in, err := readJSON[struct {
		Version     int
		Title       *string
		Description *string
		AssigneeID  nullable
		DueDate     nullable
		Priority    *string
		LabelIDs    *[]string
	}](w, r)
	if err != nil {
		return err
	}

	c := checks{}
	if in.Title != nil {
		*in.Title = strings.TrimSpace(*in.Title)
		c.length("title", *in.Title, 1, 200, titleMessage)
	}
	if in.Description != nil {
		c.length("description", *in.Description, 0, 20_000, "Mô tả quá dài, tối đa 20.000 ký tự.")
	}
	if in.Priority != nil && !slices.Contains(priorities, *in.Priority) {
		c["priority"] = "Mức ưu tiên không hợp lệ."
	}
	if in.DueDate.Value != nil {
		if _, err := time.Parse(time.DateOnly, *in.DueDate.Value); err != nil {
			c["dueDate"] = "Hạn chót không hợp lệ."
		}
	}
	if err := c.err(); err != nil {
		return err
	}
	if err := optionalID(in.AssigneeID.Value); err != nil {
		return err
	}
	if in.LabelIDs != nil {
		for _, labelID := range *in.LabelIDs {
			if err := optionalID(&labelID); err != nil {
				return err
			}
		}
	}

	card, err := s.store.UpdateCard(r.Context(), access.WorkspaceID, id, currentUser(r).ID, store.CardPatch{
		Version: in.Version, Title: in.Title, Description: in.Description, Priority: in.Priority,
		AssigneeID: in.AssigneeID.patch(), DueDate: in.DueDate.patch(), LabelIDs: in.LabelIDs,
	})
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, card)
}

func (s *Server) moveCard(w http.ResponseWriter, r *http.Request) error {
	id, access, err := s.authorize(r, store.CardRes, authz.EditCards)
	if err != nil {
		return err
	}
	in, err := readJSON[struct {
		ColumnID string
		AfterID  *string
	}](w, r)
	if err != nil {
		return err
	}
	if err := optionalID(&in.ColumnID); err != nil {
		return err
	}
	if err := optionalID(in.AfterID); err != nil {
		return err
	}
	card, err := s.store.MoveCard(r.Context(), access.BoardID, id, currentUser(r).ID, in.ColumnID, in.AfterID)
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, card)
}

func (s *Server) archiveCard(archived bool) func(http.ResponseWriter, *http.Request) error {
	return func(w http.ResponseWriter, r *http.Request) error {
		id, access, err := s.authorize(r, store.CardRes, authz.EditCards)
		if err != nil {
			return err
		}
		if err := s.store.SetCardArchived(r.Context(), access.BoardID, id, currentUser(r).ID, archived); err != nil {
			return err
		}
		return noContent(w)
	}
}
