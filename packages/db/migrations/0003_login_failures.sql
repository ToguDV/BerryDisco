-- Failed-login accounting lives in Postgres rather than process memory so the
-- documented `cli unblock` command can actually clear a lockout from another
-- process. Rows are pruned by the library.gc job.
CREATE TABLE login_failures (
  id           uuid PRIMARY KEY,
  ip           text NOT NULL,
  email_hash   text NOT NULL,
  email        text NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_failures_ip_time_idx ON login_failures(ip, attempted_at);
CREATE INDEX login_failures_email_time_idx ON login_failures(email_hash, attempted_at);
