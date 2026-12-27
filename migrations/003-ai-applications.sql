CREATE TABLE IF NOT EXISTS ai_requests (
  key uuid PRIMARY KEY,
  digest text NOT NULL,
  job_id uuid NOT NULL REFERENCES ai_jobs
);
-- 在写正式图片之前独立登记，草稿保存和读图都拒绝未提交的文件。
CREATE TABLE IF NOT EXISTS ai_files (
  id uuid PRIMARY KEY,
  result_id uuid NOT NULL REFERENCES ai_results,
  committed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ai_applications (
  key uuid PRIMARY KEY,
  result_id uuid NOT NULL REFERENCES ai_results,
  digest text NOT NULL,
  restore boolean NOT NULL DEFAULT false,
  previous_image text,
  next_image text,
  revision integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(result_id,restore)
);
CREATE TABLE IF NOT EXISTS ai_schema (version integer PRIMARY KEY);
INSERT INTO ai_schema VALUES (1) ON CONFLICT DO NOTHING;
