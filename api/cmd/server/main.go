package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"sync"
	"syscall"
	"time"

	"taskboard/api/internal/config"
	"taskboard/api/internal/database"
	"taskboard/api/internal/fakegoogle"
	"taskboard/api/internal/files"
	"taskboard/api/internal/httpapi"
	"taskboard/api/internal/mail"
	"taskboard/api/internal/notify"
	"taskboard/api/internal/realtime"
	"taskboard/api/internal/store"
)

func main() {
	if err := run(); err != nil {
		slog.Error("server stopped", "error", err)
		os.Exit(1)
	}
}

func run() error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	cfg, err := config.Load()
	if err != nil {
		return err
	}
	pool, err := database.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()
	st := store.New(pool)
	if cfg.UsesFakeGoogle() {
		slog.Warn("chưa có GOOGLE_CLIENT_ID, đăng nhập qua Google giả (go run ./cmd/fakegoogle)")
	} else if err := st.UnlinkGoogle(ctx, fakegoogle.SubjectPrefix); err != nil {
		return err
	}

	hub := realtime.NewHub(st)
	attachments := files.Files{Dir: filepath.Join(cfg.UploadDir, "attachments"), Store: st}
	handler, err := httpapi.New(cfg, st, hub, attachments).Handler()
	if err != nil {
		return err
	}
	srv := &http.Server{Addr: cfg.Addr, Handler: handler, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 30 * time.Second, IdleTimeout: 2 * time.Minute}

	worker := mail.Worker{Store: st, Sender: mail.SMTP{Addr: cfg.SMTPAddr, User: cfg.SMTPUser, Password: cfg.SMTPPassword, From: cfg.MailFrom}}
	notifier := notify.Worker{Store: st, AppURL: cfg.AppURL, Location: cfg.Location}
	background, stopBackground := context.WithCancel(ctx)
	var running sync.WaitGroup
	running.Go(func() { worker.Run(background) })
	running.Go(func() { hub.Run(background) })
	running.Go(func() { notifier.Run(background) })
	running.Go(func() { attachments.Run(background) })
	defer func() { stopBackground(); running.Wait() }() // trước khi đóng kết nối database

	failed := make(chan error, 1)
	go func() { failed <- srv.ListenAndServe() }()
	slog.Info("API đang chạy", "addr", cfg.Addr)

	select {
	case err := <-failed:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		return srv.Shutdown(shutdown)
	}
}
