-- 上一版批次及未勾选的任务不允许向本机视觉模型传图。
ALTER TABLE ai_comic_runs ADD COLUMN IF NOT EXISTS check_cast boolean NOT NULL DEFAULT false;

-- 旧版工作进程只会更新 004 的心跳，不能凭它确认本次升级已经生效。
ALTER TABLE ai_worker ADD COLUMN IF NOT EXISTS cast_heartbeat_at timestamptz;
