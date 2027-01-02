// Package mail gửi email văn bản thuần qua SMTP.
package mail

import (
	"bytes"
	"crypto/tls"
	"encoding/base64"
	"fmt"
	"mime"
	"net"
	"net/smtp"
	"strings"
	"time"
)

const timeout = 10 * time.Second

type Message struct {
	ID                string // không đổi giữa các lần gửi lại cùng một thư
	To, Subject, Body string
}

type Sender interface {
	Send(Message) error
}

type SMTP struct {
	Addr, User, Password, From string
}

func (s SMTP) Send(m Message) error {
	host, _, err := net.SplitHostPort(s.Addr)
	if err != nil {
		return fmt.Errorf("smtp address: %w", err)
	}
	var auth smtp.Auth
	if s.User != "" {
		auth = smtp.PlainAuth("", s.User, s.Password, host)
	}

	var msg bytes.Buffer
	fmt.Fprintf(&msg, "From: Task Board <%s>\r\n", s.From)
	fmt.Fprintf(&msg, "To: %s\r\n", m.To)
	fmt.Fprintf(&msg, "Subject: %s\r\n", mime.QEncoding.Encode("utf-8", m.Subject))
	fmt.Fprintf(&msg, "Message-ID: <%s@%s>\r\n", m.ID, s.From[strings.LastIndex(s.From, "@")+1:])
	fmt.Fprintf(&msg, "Date: %s\r\n", time.Now().Format(time.RFC1123Z))
	msg.WriteString("MIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n")
	encoded := base64.StdEncoding.EncodeToString([]byte(m.Body))
	for len(encoded) > 76 {
		msg.WriteString(encoded[:76] + "\r\n")
		encoded = encoded[76:]
	}
	msg.WriteString(encoded + "\r\n")

	return s.deliver(host, auth, m.To, msg.Bytes())
}

// deliver giống smtp.SendMail nhưng có hạn chờ, để một máy chủ mail treo không chặn cả hàng đợi.
func (s SMTP) deliver(host string, auth smtp.Auth, to string, msg []byte) error {
	conn, err := net.DialTimeout("tcp", s.Addr, timeout)
	if err != nil {
		return err
	}
	if err := conn.SetDeadline(time.Now().Add(timeout)); err != nil {
		conn.Close()
		return err
	}
	c, err := smtp.NewClient(conn, host)
	if err != nil {
		conn.Close()
		return err
	}
	defer c.Close()
	if ok, _ := c.Extension("STARTTLS"); ok {
		if err := c.StartTLS(&tls.Config{ServerName: host}); err != nil {
			return err
		}
	}
	if auth != nil {
		if err := c.Auth(auth); err != nil {
			return err
		}
	}
	if err := c.Mail(s.From); err != nil {
		return err
	}
	if err := c.Rcpt(to); err != nil {
		return err
	}
	w, err := c.Data()
	if err != nil {
		return err
	}
	if _, err := w.Write(msg); err != nil {
		return err
	}
	if err := w.Close(); err != nil {
		return err
	}
	// Máy chủ đã nhận thư; lỗi khi chào tạm biệt mà tính là hỏng thì thư sẽ bị gửi lại.
	_ = c.Quit()
	return nil
}
