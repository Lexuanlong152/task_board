// Lệnh fakegoogle đóng vai Google trên máy lập trình viên, để đăng nhập thử mà chưa cần tạo
// Client ID. API tự dùng nó khi GOOGLE_CLIENT_ID còn trống.
package main

import (
	"log"
	"net/http"
	"strings"

	"taskboard/api/internal/config"
	"taskboard/api/internal/fakegoogle"
)

func main() {
	srv, err := fakegoogle.New(config.FakeGoogleIssuer,
		fakegoogle.Account{Email: "an@demo.local", Name: "Nguyễn Hoài An"},
		fakegoogle.Account{Email: "binh@demo.local", Name: "Trần Thanh Bình"},
		fakegoogle.Account{Email: "chi@demo.local", Name: "Lê Khánh Chi"},
		fakegoogle.Account{Email: "dung@demo.local", Name: "Phạm Tiến Dũng"},
	)
	if err != nil {
		log.Fatal(err)
	}
	log.Println("Google giả đang chạy ở", config.FakeGoogleIssuer)
	log.Fatal(http.ListenAndServe(strings.TrimPrefix(config.FakeGoogleIssuer, "http://"), srv.Handler()))
}
