-- 一个批次只绑定当前正在处理的一项任务。已完成的旧任务仍可在原任务记录查看。
CREATE TABLE IF NOT EXISTS ai_comic_runs (
  id uuid PRIMARY KEY,
  chapter_id uuid NOT NULL REFERENCES comic_chapters(id),
  digest text NOT NULL,
  revision integer NOT NULL,
  status text NOT NULL CHECK (status IN ('running', 'ready', 'canceled', 'failed')),
  phase text NOT NULL CHECK (phase IN ('storyboard', 'character', 'panel')),
  job_id uuid REFERENCES ai_jobs(id),
  total integer NOT NULL CHECK (total BETWEEN 1 AND 48),
  done integer NOT NULL DEFAULT 0 CHECK (done BETWEEN 0 AND total),
  position integer NOT NULL DEFAULT 0,
  error text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_comic_runs_active ON ai_comic_runs(chapter_id) WHERE status='running';
CREATE INDEX IF NOT EXISTS ai_comic_runs_history ON ai_comic_runs(chapter_id, created_at DESC);
-- 升级期间旧进程仍可维护原心跳，新批次需确认新版调度器正在运行。
ALTER TABLE ai_worker ADD COLUMN IF NOT EXISTS auto_heartbeat_at timestamptz;
