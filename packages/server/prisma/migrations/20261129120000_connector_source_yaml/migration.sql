-- 连接器模板 v0.2 决策 N3：保留注册时提交的 YAML 原文与注释。
-- manifest 仍是执行权威；source_yaml 只用于编辑/回显/导出。
--
-- 当前 connectors 表尚无业务数据。DEFAULT '' 只用于兼容可能存在的行；
-- 若已有历史行，应先由应用按 manifest 渲染回填（注释无法恢复），再 DROP DEFAULT。
ALTER TABLE "connectors" ADD COLUMN "source_yaml" TEXT NOT NULL DEFAULT '';
ALTER TABLE "connectors" ALTER COLUMN "source_yaml" DROP DEFAULT;
