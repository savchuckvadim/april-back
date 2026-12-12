// Нагрузка до предела: поток растёт ступенями по 30 с, пока время ответа или отказы не выйдут
// за порог (тогда k6 останавливается сам). Предел — последняя ступень, которую система держит.
// Смесь та же, что в load.js: 30 % записей, 70 % чтений.
//
//   MAX_RATE  верхняя ступень, запросов/с (по умолчанию 1600)
//
// Важно: на одном компьютере предел показывает прежде всего этот компьютер и тестовое
// приложение (один процесс Node), а не будущие серверы. Методика и дашборд те же.
import http from 'k6/http';
import { check } from 'k6';

const BASE = __ENV.BASE || 'http://app:3000';
const MAX = Number(__ENV.MAX_RATE || 1600);
const steps = [50, 100, 200, 400, 600, 800, 1200, 1600, 2400, 3200].filter((r) => r <= MAX);

export const options = {
    scenarios: {
        stress: {
            executor: 'ramping-arrival-rate',
            startRate: steps[0],
            timeUnit: '1s',
            preAllocatedVUs: 100,
            maxVUs: 1500,
            // На каждой ступени: 5 с разгон, 25 с удержание
            stages: steps.flatMap((rate) => [
                { target: rate, duration: '5s' },
                { target: rate, duration: '25s' },
            ]),
        },
    },
    thresholds: {
        // Остановиться, как только отказов больше 2 % или p95 записи больше 500 мс
        http_req_failed: [{ threshold: 'rate<0.02', abortOnFail: true, delayAbortEval: '10s' }],
        'http_req_duration{kind:write}': [{ threshold: 'p(95)<500', abortOnFail: true, delayAbortEval: '10s' }],
    },
};

export default function () {
    if (Math.random() < 0.3) {
        const res = http.post(`${BASE}/orders`, null, { timeout: '5s', tags: { kind: 'write' } });
        check(res, { 'запись принята': (r) => r.status === 201 });
    } else {
        const res = http.get(`${BASE}/orders/latest`, { timeout: '5s', tags: { kind: 'read' } });
        check(res, { 'чтение ок': (r) => r.status === 200 });
    }
}
