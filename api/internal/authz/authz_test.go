package authz

import "testing"

func TestPermissionTable(t *testing.T) {
	// Cột: chủ nhóm, quản trị, thành viên, người xem.
	table := map[string]struct {
		action Action
		want   [4]bool
	}{
		"xem bảng":              {ViewBoard, [4]bool{true, true, true, true}},
		"tạo, sửa, kéo thẻ":     {EditCards, [4]bool{true, true, true, false}},
		"bình luận":             {Comment, [4]bool{true, true, true, false}},
		"xóa vĩnh viễn":         {DeleteForever, [4]bool{true, true, false, false}},
		"tạo, xóa bảng":         {ManageBoards, [4]bool{true, true, false, false}},
		"mời, xóa thành viên":   {ManageMembers, [4]bool{true, true, false, false}},
		"tạo, sửa, xóa nhãn":    {ManageLabels, [4]bool{true, true, false, false}},
		"đổi vai trò, xóa nhóm": {ManageWorkspace, [4]bool{true, false, false, false}},
	}
	for name, row := range table {
		for i, role := range []Role{Owner, Admin, Member, Viewer} {
			if got := role.Can(row.action); got != row.want[i] {
				t.Errorf("%s / %s = %v, want %v", name, role, got, row.want[i])
			}
		}
	}
	if Role("hacker").Can(ViewBoard) || Role("").Can(ViewBoard) || Owner.Can(Action(99)) {
		t.Error("vai trò hoặc hành động lạ phải bị từ chối")
	}
}

func TestInviteAndRemove(t *testing.T) {
	roles := []Role{Owner, Admin, Member, Viewer}
	// Hàng là người thao tác, cột là vai trò được mời hoặc bị xóa.
	invite := map[Role][4]bool{Owner: {false, true, true, true}, Admin: {false, false, true, true}, Member: {}, Viewer: {}}
	remove := map[Role][4]bool{Owner: {true, true, true, true}, Admin: {false, false, true, true}, Member: {}, Viewer: {}}
	for _, actor := range roles {
		for i, target := range roles {
			if got := actor.CanInvite(target); got != invite[actor][i] {
				t.Errorf("%s mời %s = %v", actor, target, got)
			}
			if got := actor.CanRemove(target); got != remove[actor][i] {
				t.Errorf("%s xóa %s = %v", actor, target, got)
			}
		}
	}
	if Owner.CanInvite("hacker") {
		t.Error("vai trò lạ phải bị từ chối")
	}
}
