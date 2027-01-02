package httpapi

import (
	"net/http"
	"regexp"
	"strings"

	"taskboard/api/internal/authz"
	"taskboard/api/internal/store"
)

const (
	checklistMessage = "Nhập việc cần làm, tối đa 500 ký tự."
	commentMessage   = "Nhập bình luận, tối đa 5.000 ký tự."
)

type personDTO struct {
	ID        string  `json:"id"`
	Name      string  `json:"name"`
	AvatarURL *string `json:"avatarUrl"`
}

func newPeople(rows []store.Person) []personDTO {
	people := make([]personDTO, len(rows))
	for i, p := range rows {
		people[i] = personDTO{p.ID, p.Name, avatarURL(p.AvatarFile)}
	}
	return people
}

// getCardDetails trả về phần chỉ cần khi mở thẻ; GET /boards/{id} chỉ có số lượng.
func (s *Server) getCardDetails(w http.ResponseWriter, r *http.Request) error {
	id, _, err := s.authorize(r, store.CardRes, authz.ViewBoard)
	if err != nil {
		return err
	}
	d, err := s.store.CardDetails(r.Context(), id)
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, map[string]any{
		"checklist": d.Checklist, "comments": d.Comments, "attachments": d.Attachments, "people": newPeople(d.People),
	})
}

func (s *Server) createChecklistItem(w http.ResponseWriter, r *http.Request) error {
	id, access, err := s.authorize(r, store.CardRes, authz.EditCards)
	if err != nil {
		return err
	}
	in, err := readJSON[struct{ Text string }](w, r)
	if err != nil {
		return err
	}
	in.Text = strings.TrimSpace(in.Text)
	c := checks{}
	c.length("text", in.Text, 1, 500, checklistMessage)
	if err := c.err(); err != nil {
		return err
	}
	item, err := s.store.AddChecklistItem(r.Context(), access.BoardID, id, currentUser(r).ID, in.Text)
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusCreated, item)
}

func (s *Server) updateChecklistItem(w http.ResponseWriter, r *http.Request) error {
	id, access, err := s.authorize(r, store.ChecklistRes, authz.EditCards)
	if err != nil {
		return err
	}
	in, err := readJSON[struct {
		Text *string
		Done *bool
	}](w, r)
	if err != nil {
		return err
	}
	c := checks{}
	if in.Text != nil {
		*in.Text = strings.TrimSpace(*in.Text)
		c.length("text", *in.Text, 1, 500, checklistMessage)
	}
	if err := c.err(); err != nil {
		return err
	}
	if err := s.store.UpdateChecklistItem(r.Context(), access.BoardID, id, currentUser(r).ID, in.Text, in.Done); err != nil {
		return err
	}
	return noContent(w)
}

func (s *Server) deleteChecklistItem(w http.ResponseWriter, r *http.Request) error {
	id, access, err := s.authorize(r, store.ChecklistRes, authz.EditCards)
	if err != nil {
		return err
	}
	if err := s.store.DeleteChecklistItem(r.Context(), access.BoardID, id, currentUser(r).ID); err != nil {
		return err
	}
	return noContent(w)
}

var mentionToken = regexp.MustCompile(`<@([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})>`)

// readComment trả về nội dung và mã những người được nhắc trong đó.
func readComment(w http.ResponseWriter, r *http.Request) (text string, mentioned []string, err error) {
	in, err := readJSON[struct{ Body string }](w, r)
	if err != nil {
		return "", nil, err
	}
	text = strings.TrimSpace(in.Body)
	c := checks{}
	c.length("body", text, 1, 5_000, commentMessage)
	mentioned = []string{}
	for _, m := range mentionToken.FindAllStringSubmatch(text, -1) {
		mentioned = append(mentioned, m[1])
	}
	return text, mentioned, c.err()
}

func (s *Server) createComment(w http.ResponseWriter, r *http.Request) error {
	id, access, err := s.authorize(r, store.CardRes, authz.Comment)
	if err != nil {
		return err
	}
	text, mentioned, err := readComment(w, r)
	if err != nil {
		return err
	}
	comment, err := s.store.AddComment(r.Context(), access.BoardID, id, currentUser(r).ID, text, mentioned)
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusCreated, comment)
}

func (s *Server) updateComment(w http.ResponseWriter, r *http.Request) error {
	id, _, err := s.authorize(r, store.CommentRes, authz.Comment)
	if err != nil {
		return err
	}
	text, mentioned, err := readComment(w, r)
	if err != nil {
		return err
	}
	if err := s.store.EditComment(r.Context(), id, currentUser(r).ID, text, mentioned); err != nil {
		return err
	}
	return noContent(w)
}

func (s *Server) deleteComment(w http.ResponseWriter, r *http.Request) error {
	id, access, err := s.authorize(r, store.CommentRes, authz.Comment)
	if err != nil {
		return err
	}
	if err := s.store.DeleteComment(r.Context(), access.BoardID, id, currentUser(r).ID, access.Role.Can(authz.ModerateComments)); err != nil {
		return err
	}
	return noContent(w)
}
