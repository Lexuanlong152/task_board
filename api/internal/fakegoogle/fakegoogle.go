// Package fakegoogle là máy chủ OpenID Connect giả, đóng vai Google khi chạy trên máy và khi
// test. Ai cũng đăng nhập được bằng email bất kỳ, nên KHÔNG bao giờ được dùng khi deploy.
package fakegoogle

import (
	"cmp"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"html/template"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/go-jose/go-jose/v4"
)

// SubjectPrefix đánh dấu mã tài khoản giả; mã thật của Google chỉ gồm chữ số.
const SubjectPrefix = "fake-"

type Account struct{ Email, Name string }

type grant struct {
	account                          Account
	clientID, redirectURI, challenge string
	nonce                            string
}

type Server struct {
	issuer   string
	accounts []Account
	key      *rsa.PrivateKey
	signer   jose.Signer
	mu       sync.Mutex
	grants   map[string]grant
}

// New tạo máy chủ giả; accounts là các tài khoản hiện sẵn để bấm chọn.
func New(issuer string, accounts ...Account) (*Server, error) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		return nil, err
	}
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.RS256, Key: jose.JSONWebKey{Key: key, KeyID: "fake"}}, nil)
	if err != nil {
		return nil, err
	}
	return &Server{issuer: issuer, accounts: accounts, key: key, signer: signer, grants: map[string]grant{}}, nil
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /.well-known/openid-configuration", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 200, map[string]any{
			"issuer": s.issuer, "authorization_endpoint": s.issuer + "/authorize", "token_endpoint": s.issuer + "/token",
			"jwks_uri": s.issuer + "/keys", "id_token_signing_alg_values_supported": []string{"RS256"},
		})
	})
	mux.HandleFunc("GET /keys", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 200, jose.JSONWebKeySet{Keys: []jose.JSONWebKey{{Key: s.key.Public(), KeyID: "fake", Algorithm: "RS256", Use: "sig"}}})
	})
	mux.HandleFunc("GET /authorize", s.authorize)
	mux.HandleFunc("POST /token", s.token)
	return mux
}

// authorize hiện trang chọn tài khoản; khi đã có tham số email thì cấp mã và quay về ứng dụng.
func (s *Server) authorize(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	back := url.Values{"state": {q.Get("state")}}
	email := strings.ToLower(strings.TrimSpace(q.Get("email")))
	switch {
	case q.Get("cancel") != "":
		back.Set("error", "access_denied")
	case email != "":
		account := Account{Email: email, Name: cmp.Or(strings.TrimSpace(q.Get("name")), strings.Split(email, "@")[0])}
		for _, a := range s.accounts {
			if a.Email == email {
				account = a
			}
		}
		code := rand.Text()
		s.mu.Lock()
		s.grants[code] = grant{account, q.Get("client_id"), q.Get("redirect_uri"), q.Get("code_challenge"), q.Get("nonce")}
		s.mu.Unlock()
		back.Set("code", code)
	default:
		q.Del("email")
		q.Del("name")
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_ = page.Execute(w, map[string]any{"Params": q, "Accounts": s.accounts, "Hint": q.Get("login_hint")})
		return
	}
	http.Redirect(w, r, q.Get("redirect_uri")+"?"+back.Encode(), http.StatusFound)
}

func (s *Server) token(w http.ResponseWriter, r *http.Request) {
	code := r.FormValue("code")
	s.mu.Lock()
	g, ok := s.grants[code]
	delete(s.grants, code)
	s.mu.Unlock()
	clientID, _, basic := r.BasicAuth()
	if !basic {
		clientID = r.FormValue("client_id")
	}
	challenge := sha256.Sum256([]byte(r.FormValue("code_verifier")))
	if !ok || g.clientID != clientID || g.redirectURI != r.FormValue("redirect_uri") || g.challenge != base64.RawURLEncoding.EncodeToString(challenge[:]) {
		writeJSON(w, 400, map[string]string{"error": "invalid_grant"})
		return
	}
	sub := sha256.Sum256([]byte(g.account.Email))
	claims, _ := json.Marshal(map[string]any{
		"iss": s.issuer, "aud": g.clientID, "sub": SubjectPrefix + hex.EncodeToString(sub[:10]), "nonce": g.nonce,
		"iat": time.Now().Unix(), "exp": time.Now().Add(time.Hour).Unix(),
		"email": g.account.Email, "email_verified": !strings.HasPrefix(g.account.Email, "chua-xac-minh"), "name": g.account.Name,
	})
	signed, err := s.signer.Sign(claims)
	if err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	idToken, err := signed.CompactSerialize()
	if err != nil {
		http.Error(w, err.Error(), 500)
		return
	}
	writeJSON(w, 200, map[string]any{"access_token": rand.Text(), "token_type": "Bearer", "expires_in": 3600, "id_token": idToken})
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

var page = template.Must(template.New("").Parse(`<!doctype html>
<html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Đăng nhập thử</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;background:#f3f4f6;color:#1f2937;display:grid;place-items:center;min-height:100dvh;margin:0}
main{background:#fff;border:1px solid #d1d5db;border-radius:8px;padding:24px;width:min(380px,calc(100vw - 32px));box-sizing:border-box}
h1{font-size:19px;margin:0 0 4px}p{margin:0 0 16px;color:#4b5563}form{margin:0}
.a{display:block;width:100%;text-align:left;margin:0 0 8px}.a span{display:block;color:#4b5563}
button{font:inherit;padding:9px 12px;border:1px solid #d1d5db;border-radius:6px;background:#fff;cursor:pointer}button:hover{background:#f3f4f6}
label{display:block;margin:12px 0 0}input{font:inherit;width:100%;box-sizing:border-box;padding:8px 10px;margin-top:4px;border:1px solid #9ca3af;border-radius:6px}
.row{display:flex;gap:8px;margin-top:16px}
</style>
<main>
<h1>Đăng nhập thử</h1>
<p>Đây không phải Google. Trang này chỉ có khi chạy trên máy và chưa cấu hình Google.</p>
{{define "hidden"}}{{range $k, $v := .Params}}{{range $v}}<input type="hidden" name="{{$k}}" value="{{.}}">{{end}}{{end}}{{end}}
<form>{{template "hidden" .}}{{range .Accounts}}<button class="a" name="email" value="{{.Email}}">{{.Name}}<span>{{.Email}}</span></button>{{end}}</form>
<form>{{template "hidden" .}}
<label>Email khác<input name="email" type="email" required value="{{.Hint}}"></label>
<label>Tên<input name="name"></label>
<div class="row"><button>Tiếp tục</button><button name="cancel" value="1" formnovalidate>Hủy</button></div>
</form>
</main></html>`))
