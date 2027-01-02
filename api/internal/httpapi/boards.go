package httpapi

import (
	"context"
	"net/http"
	"slices"
	"strings"

	"taskboard/api/internal/authz"
	"taskboard/api/internal/store"
)

type memberDTO struct {
	userDTO
	Role authz.Role `json:"role"`
}

func (s *Server) members(r *http.Request, workspaceID string) ([]memberDTO, error) {
	rows, err := s.store.Members(r.Context(), workspaceID)
	if err != nil {
		return nil, err
	}
	out := make([]memberDTO, len(rows))
	for i, m := range rows {
		out[i] = memberDTO{newUserDTO(m.User), m.Role}
	}
	return out, nil
}

type nameInput struct{ Name string }

func readName(w http.ResponseWriter, r *http.Request, max int, message string) (string, error) {
	in, err := readJSON[nameInput](w, r)
	if err != nil {
		return "", err
	}
	name := strings.TrimSpace(in.Name)
	c := checks{}
	c.length("name", name, 1, max, message)
	return name, c.err()
}

const (
	workspaceNameMessage = "Nhập tên nhóm, tối đa 80 ký tự."
	boardNameMessage     = "Nhập tên dự án, tối đa 80 ký tự."
	columnNameMessage    = "Nhập tên cột, tối đa 50 ký tự."
)

func (s *Server) listWorkspaces(w http.ResponseWriter, r *http.Request) error {
	list, err := s.store.Workspaces(r.Context(), currentUser(r).ID)
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, list)
}

func (s *Server) createWorkspace(w http.ResponseWriter, r *http.Request) error {
	name, err := readName(w, r, 80, workspaceNameMessage)
	if err != nil {
		return err
	}
	ws, err := s.store.CreateWorkspace(r.Context(), currentUser(r).ID, name)
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusCreated, ws)
}

func (s *Server) getWorkspace(w http.ResponseWriter, r *http.Request) error {
	id, _, err := s.authorize(r, store.Workspace, authz.ViewBoard)
	if err != nil {
		return err
	}
	ws, err := s.store.WorkspaceFor(r.Context(), currentUser(r).ID, id)
	if err != nil {
		return err
	}
	members, err := s.members(r, id)
	if err != nil {
		return err
	}
	boards, err := s.store.Boards(r.Context(), id)
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, map[string]any{"workspace": ws, "members": members, "boards": boards})
}

func (s *Server) createBoard(w http.ResponseWriter, r *http.Request) error {
	id, _, err := s.authorize(r, store.Workspace, authz.ManageBoards)
	if err != nil {
		return err
	}
	name, err := readName(w, r, 80, boardNameMessage)
	if err != nil {
		return err
	}
	boardID, err := s.store.CreateBoard(r.Context(), id, currentUser(r).ID, name)
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusCreated, map[string]string{"id": boardID})
}

func (s *Server) getBoard(w http.ResponseWriter, r *http.Request) error {
	id, access, err := s.authorize(r, store.Board, authz.ViewBoard)
	if err != nil {
		return err
	}
	ctx := r.Context()
	board, err := s.store.Board(ctx, id)
	if err != nil {
		return err
	}
	members, err := s.members(r, access.WorkspaceID)
	if err != nil {
		return err
	}
	columns, err := s.store.Columns(ctx, id)
	if err != nil {
		return err
	}
	cards, err := s.store.Cards(ctx, id)
	if err != nil {
		return err
	}
	labels, err := s.store.Labels(ctx, id)
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, map[string]any{
		"board": board, "role": access.Role, "members": members,
		"columns": columns, "cards": cards, "labels": labels,
	})
}

// itemPatch dùng chung cho đổi tên và lưu trữ / khôi phục bảng, cột. Done chỉ dành cho cột.
type itemPatch struct {
	Name     *string
	Archived *bool
	Done     *bool
}

func readItemPatch(w http.ResponseWriter, r *http.Request, max int, message string) (itemPatch, error) {
	in, err := readJSON[itemPatch](w, r)
	if err != nil {
		return in, err
	}
	c := checks{}
	if in.Name != nil {
		*in.Name = strings.TrimSpace(*in.Name)
		c.length("name", *in.Name, 1, max, message)
	}
	return in, c.err()
}

func (s *Server) updateBoard(w http.ResponseWriter, r *http.Request) error {
	id, _, err := s.authorize(r, store.Board, authz.ManageBoards)
	if err != nil {
		return err
	}
	in, err := readItemPatch(w, r, 80, boardNameMessage)
	if err != nil {
		return err
	}
	if in.Done != nil {
		return badRequest("Dự án không có trạng thái hoàn thành.")
	}
	if err := s.store.UpdateBoard(r.Context(), id, currentUser(r).ID, in.Name, in.Archived); err != nil {
		return err
	}
	return noContent(w)
}

func (s *Server) getArchived(w http.ResponseWriter, r *http.Request) error {
	id, _, err := s.authorize(r, store.Board, authz.ViewBoard)
	if err != nil {
		return err
	}
	columns, cards, err := s.store.Archived(r.Context(), id)
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, map[string]any{"columns": columns, "cards": cards})
}

// deleteForever xóa hẳn cột hoặc thẻ đã lưu trữ.
func (s *Server) deleteForever(kind store.Resource, remove func(ctx context.Context, boardID, id, actorID string) error) func(http.ResponseWriter, *http.Request) error {
	return func(w http.ResponseWriter, r *http.Request) error {
		id, access, err := s.authorize(r, kind, authz.DeleteForever)
		if err != nil {
			return err
		}
		if err := remove(r.Context(), access.BoardID, id, currentUser(r).ID); err != nil {
			return err
		}
		return noContent(w)
	}
}

func (s *Server) createColumn(w http.ResponseWriter, r *http.Request) error {
	id, _, err := s.authorize(r, store.Board, authz.EditCards)
	if err != nil {
		return err
	}
	name, err := readName(w, r, 50, columnNameMessage)
	if err != nil {
		return err
	}
	column, err := s.store.CreateColumn(r.Context(), id, currentUser(r).ID, name)
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusCreated, column)
}

func (s *Server) updateColumn(w http.ResponseWriter, r *http.Request) error {
	id, access, err := s.authorize(r, store.Column, authz.EditCards)
	if err != nil {
		return err
	}
	in, err := readItemPatch(w, r, 50, columnNameMessage)
	if err != nil {
		return err
	}
	if err := s.store.UpdateColumn(r.Context(), access.BoardID, id, currentUser(r).ID, store.ColumnPatch(in)); err != nil {
		return err
	}
	return noContent(w)
}

func (s *Server) moveColumn(w http.ResponseWriter, r *http.Request) error {
	id, access, err := s.authorize(r, store.Column, authz.EditCards)
	if err != nil {
		return err
	}
	in, err := readJSON[struct{ AfterID *string }](w, r)
	if err != nil {
		return err
	}
	if err := optionalID(in.AfterID); err != nil {
		return err
	}
	if err := s.store.MoveColumn(r.Context(), access.BoardID, id, in.AfterID); err != nil {
		return err
	}
	return noContent(w)
}

var labelColors = []string{"red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"}

type labelInput struct{ Name, Color string }

func readLabel(w http.ResponseWriter, r *http.Request) (labelInput, error) {
	in, err := readJSON[labelInput](w, r)
	if err != nil {
		return in, err
	}
	in.Name = strings.TrimSpace(in.Name)
	c := checks{}
	c.length("name", in.Name, 1, 30, "Nhập tên nhãn, tối đa 30 ký tự.")
	if !slices.Contains(labelColors, in.Color) {
		c["color"] = "Chọn một màu trong danh sách."
	}
	return in, c.err()
}

func (s *Server) createLabel(w http.ResponseWriter, r *http.Request) error {
	id, _, err := s.authorize(r, store.Board, authz.ManageLabels)
	if err != nil {
		return err
	}
	in, err := readLabel(w, r)
	if err != nil {
		return err
	}
	label, err := s.store.CreateLabel(r.Context(), id, in.Name, in.Color)
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusCreated, label)
}

func (s *Server) updateLabel(w http.ResponseWriter, r *http.Request) error {
	id, _, err := s.authorize(r, store.LabelRes, authz.ManageLabels)
	if err != nil {
		return err
	}
	in, err := readLabel(w, r)
	if err != nil {
		return err
	}
	label, err := s.store.UpdateLabel(r.Context(), id, in.Name, in.Color)
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, label)
}

func (s *Server) deleteLabel(w http.ResponseWriter, r *http.Request) error {
	id, _, err := s.authorize(r, store.LabelRes, authz.ManageLabels)
	if err != nil {
		return err
	}
	if err := s.store.DeleteLabel(r.Context(), id); err != nil {
		return err
	}
	return noContent(w)
}
