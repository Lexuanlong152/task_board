package mail

import (
	"bufio"
	"net"
	"strings"
	"testing"
)

// serve giả một máy chủ SMTP cho một kết nối; replies thay câu trả lời mặc định theo tên lệnh.
func serve(t *testing.T, replies map[string]string) (addr string, received <-chan string) {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	got := make(chan string, 1)
	go func() {
		conn, err := l.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		conn.Write([]byte("220 test\r\n"))
		var data strings.Builder
		inData := false
		for lines := bufio.NewScanner(conn); lines.Scan(); {
			line := lines.Text()
			if inData {
				if inData = line != "."; inData {
					data.WriteString(line + "\n")
					continue
				}
				got <- data.String()
				conn.Write([]byte("250 ok\r\n"))
				continue
			}
			verb, _, _ := strings.Cut(line, " ")
			reply := "250 ok"
			if verb == "DATA" {
				reply, inData = "354 go", true
			}
			if r, ok := replies[verb]; ok {
				reply = r
			}
			if reply == "" {
				return
			}
			conn.Write([]byte(reply + "\r\n"))
		}
	}()
	return l.Addr().String(), got
}

func TestSend(t *testing.T) {
	m := Message{ID: "abc", To: "a@t.vn", Subject: "Mời bạn", Body: "Chào"}

	addr, received := serve(t, map[string]string{"QUIT": ""}) // rớt mạng sau khi đã nhận thư
	if err := (SMTP{Addr: addr, From: "no-reply@t.vn"}).Send(m); err != nil {
		t.Fatalf("máy chủ đã nhận thư thì phải tính là gửi xong: %v", err)
	}
	if got := <-received; !strings.Contains(got, "Message-ID: <abc@t.vn>\n") || !strings.Contains(got, "To: a@t.vn\n") {
		t.Fatal(got)
	}

	for reply, want := range map[string]bool{"550 no such user": true, "451 try later": false, "": false} {
		addr, _ := serve(t, map[string]string{"RCPT": reply})
		err := SMTP{Addr: addr, From: "no-reply@t.vn"}.Send(m)
		if err == nil || permanent(err) != want {
			t.Errorf("%q: lỗi %v, vĩnh viễn = %v, cần %v", reply, err, permanent(err), want)
		}
	}
}
