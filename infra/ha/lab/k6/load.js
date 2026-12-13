// Нагрузка на тестовое приложение лаборатории: постоянный поток запросов, 30 % записей, 70 % чтений.
// Метрики k6 уходят в Prometheus лаборатории (remote write) — на дашборде Grafana видно,
// как поток проходит через смену главного MySQL или Redis.
//
//   RATE      запросов в секунду (по умолчанию 50)
//   DURATION  длительность (по умолчанию 2m)
//   JOURNAL   1 — журнал запросов для итога lab.sh (--console-output): строка на запрос
//             «тип успех время_мс длительность_мс номер_записи»
import http from 'k6/http';
import { check } from 'k6';

const BASE = __ENV.BASE || 'http://app:3000';
const JOURNAL = __ENV.JOURNAL === '1';

function journal(kind, res, ok) {
    if (!JOURNAL) return;
    let id = '';
    if (kind === 'write' && ok) {
        try {
            id = res.json('id');
        } catch (e) {
            id = '';
        }
    }
    console.log(`${kind} ${ok ? 1 : 0} ${Date.now()} ${Math.round(res.timings.duration)} ${id}`);
}

export const options = {
    scenarios: {
        users: {
            executor: 'constant-arrival-rate',
            rate: Number(__ENV.RATE || 50),
            timeUnit: '1s',
            duration: __ENV.DURATION || '2m',
            preAllocatedVUs: 50,
            maxVUs: 300,
        },
    },
    // Пороги — для отчёта в конце прогона; при переключении кластера часть запросов падает,
    // поэтому порог по ошибкам — «не больше 5 % за весь прогон»
    thresholds: {
        http_req_failed: ['rate<0.05'],
        'http_req_duration{kind:read}': ['p(95)<500'],
    },
};

export default function () {
    if (Math.random() < 0.3) {
        const res = http.post(`${BASE}/orders`, null, { timeout: '5s', tags: { kind: 'write' } });
        journal('write', res, check(res, { 'запись принята': (r) => r.status === 201 }));
    } else {
        const res = http.get(`${BASE}/orders/latest`, { timeout: '5s', tags: { kind: 'read' } });
        journal('read', res, check(res, { 'чтение ок': (r) => r.status === 200 }));
    }
}
