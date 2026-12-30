-- Системные журналы всех серверов: systemd, входы по SSH, nginx, база, Redis, контейнеры, баны.
-- Лежат в том же ClickHouse, что журнал приложений (logs.app_logs): одна база журналов, один поиск.
-- Выполняет infra/ha/logs/setup.sh на сервере мониторинга; повторный запуск безопасен.
--
-- event — разобранное событие, по нему считают тревоги и дашборд; пусто у обычной строки:
--   ssh_login, ssh_refused, ban, user_changed, oom, unit_failed, boot
-- meta — подробности строкой JSON (адрес, ключ, код ответа, время ответа).
-- Срок хранения 90 дней. Изменить: ALTER TABLE logs.system_logs MODIFY TTL toDateTime(timestamp) + INTERVAL 60 DAY DELETE;
CREATE DATABASE IF NOT EXISTS logs;

CREATE TABLE IF NOT EXISTS logs.system_logs (
    timestamp DateTime64(3),
    node LowCardinality(String),
    source LowCardinality(String),
    unit LowCardinality(String),
    level LowCardinality(String),
    event LowCardinality(String),
    message String,
    meta String
)
ENGINE = MergeTree
PARTITION BY toMonday(timestamp)
ORDER BY (source, node, timestamp)
TTL toDateTime(timestamp) + INTERVAL 90 DAY DELETE
SETTINGS index_granularity = 8192, ttl_only_drop_parts = 1;
