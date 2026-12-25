// Тестовое приложение лаборатории: ведёт себя как наш бэк по отношению к кластеру.
// MySQL — через MySQL Router (порт записи 6446), Redis — через Sentinel (как ioredis в бэках).
// По нему бьёт k6: так видно, что почувствует пользователь, пока кластер переключается.
//
//   POST /orders           записать строку в MySQL + счётчик в Redis       → 201 {id, node}
//   GET  /orders/latest    прочитать последнюю строку                       → 200
//   GET  /health/ready     готовность по контракту ТЗ: состав группы + Redis → 200 / 503
//   GET  /healthz          процесс жив                                      → 200
import http from 'node:http';
import mysql from 'mysql2/promise';
import Redis from 'ioredis';

const env = process.env;
const pool = mysql.createPool({
    host: env.DB_HOST ?? 'router',
    port: Number(env.DB_PORT ?? 6446),
    user: env.DB_USER ?? 'app',
    password: env.DB_PASSWORD ?? 'labapp',
    database: 'lab',
    connectionLimit: 30,
    connectTimeout: 2000,
    queueLimit: 200,
    // TLS обязателен. Пароли в MySQL 8 проверяются caching_sha2_password: если пользователя нет
    // в кэше сервера (новый главный после переключения, перезапущенный узел), полная проверка
    // пароля без TLS невозможна — PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED. Без TLS после смены главного
    // приложение не подключилось ни разу (прогон 12.12: 68 % отказов). У Router свой самоподписанный
    // сертификат, поэтому в лаборатории проверку сертификата отключаем; на проде — свой CA.
    ssl: { rejectUnauthorized: false },
});

const redis = new Redis({
    sentinels: (env.SENTINELS ?? '172.30.0.41:26379,172.30.0.42:26379,172.30.0.43:26379')
        .split(',')
        .map((s) => ({ host: s.split(':')[0], port: Number(s.split(':')[1]) })),
    name: env.REDIS_MASTER_NAME ?? 'april',
    password: env.REDIS_PASSWORD ?? 'labredis',
    commandTimeout: 2000,
    maxRetriesPerRequest: 1,
});
redis.on('error', () => {}); // ошибки видны в ответах; без обработчика ioredis пишет их в stderr

const QUERY_TIMEOUT = 3000;

async function readiness() {
    // Не @@super_read_only: отрезанный главный отвечает 0. Смотрим состав группы глазами того,
    // к кому привёл Router: он должен быть PRIMARY и видеть ONLINE большинство группы — то же
    // правило, что в libs/core/src/health/readiness (один недоступный участник — не отказ).
    const [rows] = await pool.query({
        sql: `SELECT
                (SELECT MEMBER_ROLE FROM performance_schema.replication_group_members WHERE MEMBER_ID = @@server_uuid) AS role,
                (SELECT COUNT(*) FROM performance_schema.replication_group_members WHERE MEMBER_STATE = 'ONLINE') AS online,
                (SELECT COUNT(*) FROM performance_schema.replication_group_members) AS total`,
        timeout: QUERY_TIMEOUT,
    });
    const db = rows[0];
    const online = Number(db.online);
    const dbOk = db.role === 'PRIMARY' && online >= 2 && online * 2 > Number(db.total);
    let redisOk = false;
    try {
        redisOk = (await redis.ping()) === 'PONG';
    } catch {}
    return { ok: dbOk && redisOk, db, redis: redisOk };
}

function send(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
    try {
        if (req.method === 'POST' && req.url === '/orders') {
            const [result] = await pool.query({
                sql: 'INSERT INTO orders (payload, node) VALUES (?, @@report_host)',
                values: [`k6 ${Date.now()}`],
                timeout: QUERY_TIMEOUT,
            });
            await redis.incr('lab:orders');
            return send(res, 201, { id: result.insertId });
        }
        if (req.method === 'GET' && req.url === '/orders/latest') {
            const [rows] = await pool.query({
                sql: 'SELECT id, node, created_at FROM orders ORDER BY id DESC LIMIT 1',
                timeout: QUERY_TIMEOUT,
            });
            return send(res, 200, rows[0] ?? {});
        }
        if (req.url === '/health/ready') {
            const state = await readiness();
            return send(res, state.ok ? 200 : 503, state);
        }
        if (req.url === '/healthz') return send(res, 200, { status: 'ok' });
        return send(res, 404, { error: 'not found' });
    } catch (error) {
        // Ошибку базы или Redis отдаём как 503: k6 считает это отказом для пользователя
        return send(res, 503, { error: error.code ?? error.message });
    }
});

server.listen(3000, () => console.log('lab app: http://0.0.0.0:3000'));
