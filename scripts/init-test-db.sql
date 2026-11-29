-- 本地测试专用：集成测试指向 clubflowtest，避免写开发库。
-- Postgres 容器首次初始化时执行一次（已有数据卷不会重跑）。
CREATE DATABASE clubflowtest OWNER clubflow;
