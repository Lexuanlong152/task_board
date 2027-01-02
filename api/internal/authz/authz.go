// Package authz là nguồn duy nhất cho bảng phân quyền của nhóm.
package authz

type Role string

const (
	Owner  Role = "owner"
	Admin  Role = "admin"
	Member Role = "member"
	Viewer Role = "viewer"
)

type Action int

const (
	ViewBoard        Action = iota // xem bảng
	EditCards                      // tạo, sửa, kéo thẻ; gắn nhãn có sẵn; quản lý cột
	Comment                        // bình luận
	ModerateComments               // xóa bình luận của người khác
	DeleteForever                  // xóa vĩnh viễn cột và thẻ đã lưu trữ
	ManageBoards                   // tạo, đổi tên, lưu trữ bảng
	ManageMembers                  // mời, xóa thành viên
	ManageLabels                   // tạo, sửa, xóa nhãn của bảng
	ManageWorkspace                // đổi vai trò, xóa nhóm
)

// minimum là vai trò thấp nhất được phép làm từng hành động.
var minimum = map[Action]Role{
	ViewBoard:        Viewer,
	EditCards:        Member,
	Comment:          Member,
	ModerateComments: Admin,
	DeleteForever:    Admin,
	ManageBoards:     Admin,
	ManageMembers:    Admin,
	ManageLabels:     Admin,
	ManageWorkspace:  Owner,
}

var rank = map[Role]int{Viewer: 1, Member: 2, Admin: 3, Owner: 4}

// Can trả về false cho vai trò hoặc hành động không xác định.
func (r Role) Can(a Action) bool {
	min, ok := minimum[a]
	return ok && rank[r] >= rank[min]
}

// CanInvite: mời quản trị viên cũng là trao quyền, nên chỉ chủ nhóm làm được. Không ai được
// mời thẳng làm chủ nhóm.
func (r Role) CanInvite(as Role) bool {
	switch as {
	case Member, Viewer:
		return r.Can(ManageMembers)
	case Admin:
		return r.Can(ManageWorkspace)
	}
	return false
}

// CanRemove: quản trị viên chỉ xóa được người có vai trò thấp hơn, chủ nhóm xóa được mọi người.
func (r Role) CanRemove(target Role) bool {
	return r.Can(ManageMembers) && (r == Owner || rank[r] > rank[target])
}
