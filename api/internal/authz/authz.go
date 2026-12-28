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
	ViewBoard       Action = iota // xem bảng
	EditCards                     // tạo, sửa, kéo thẻ; quản lý cột và nhãn trong bảng
	Comment                       // bình luận (giai đoạn 2)
	ManageBoards                  // tạo, đổi tên, lưu trữ bảng
	ManageMembers                 // mời, xóa thành viên (giai đoạn 2)
	ManageWorkspace               // đổi vai trò, xóa nhóm (giai đoạn 2)
)

// minimum là vai trò thấp nhất được phép làm từng hành động.
var minimum = map[Action]Role{
	ViewBoard:       Viewer,
	EditCards:       Member,
	Comment:         Member,
	ManageBoards:    Admin,
	ManageMembers:   Admin,
	ManageWorkspace: Owner,
}

var rank = map[Role]int{Viewer: 1, Member: 2, Admin: 3, Owner: 4}

// Can trả về false cho vai trò hoặc hành động không xác định.
func (r Role) Can(a Action) bool {
	min, ok := minimum[a]
	return ok && rank[r] >= rank[min]
}
