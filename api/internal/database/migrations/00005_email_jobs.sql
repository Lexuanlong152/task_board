-- +goose Up
-- Hàng đợi gửi email. Dòng được tạo cùng giao dịch với dữ liệu sinh ra nó, rồi worker trong API gửi sau.
-- body chứa link còn hiệu lực nên bị xóa ngay khi thư gửi xong hoặc bị bỏ.
CREATE TABLE email_jobs (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    invite_id  uuid UNIQUE REFERENCES invites ON DELETE CASCADE, -- thu hồi lời mời là hủy luôn thư chưa gửi
    recipient  text NOT NULL,
    subject    text NOT NULL,
    body       text,
    status     text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
    attempts   int NOT NULL DEFAULT 0,
    run_at     timestamptz NOT NULL DEFAULT now(),
    last_error text,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((status = 'pending') = (body IS NOT NULL))
);
CREATE INDEX email_jobs_due_idx ON email_jobs (run_at) WHERE status = 'pending';

-- +goose Down
DROP TABLE email_jobs;
