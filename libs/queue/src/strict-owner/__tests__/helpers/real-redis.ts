import { execFileSync } from 'node:child_process';

/** Redis для проверок вживую: `STRICT_QUEUE_TEST_REDIS=host:port`, иначе локальный. */
const [host, port] = (
    process.env.STRICT_QUEUE_TEST_REDIS || '127.0.0.1:6228'
).split(':');

/**
 * Своя база: рабочие ключи и очереди разработчика лежат в базе 0. Без
 * `disconnectTimeout` ioredis держал бы jest ещё две секунды после закрытия.
 */
export const TEST_REDIS = {
    host,
    port: Number(port),
    db: 15,
    disconnectTimeout: 10,
};

const PING = `
const socket = require('net').connect(${TEST_REDIS.port}, '${host}', () => socket.write('PING\\r\\n'));
socket.on('data', data => process.exit(String(data).startsWith('+PONG') ? 0 : 1));
socket.on('error', () => process.exit(1));
setTimeout(() => process.exit(1), 1000);
`;

/** Отвечает ли Redis. Синхронно: jest решает, пропускать ли набор, до запуска. */
export const isRedisReachable = (): boolean => {
    try {
        execFileSync(process.execPath, ['-e', PING], { stdio: 'ignore' });
        return true;
    } catch {
        return false;
    }
};
