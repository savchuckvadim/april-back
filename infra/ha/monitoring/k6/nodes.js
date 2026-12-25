// Постоянный поток на один узел: только чтение, без входа и без записи в базу (что запрашиваем — common.js).
// Запускать через bin/load-test.sh: он задаёт адрес узла и пишет метрики в Prometheus.
//
//   NODE_IP   публичный адрес узла — обязателен
//   RATE      запросов в секунду, DURATION — длительность
import { check } from 'k6';
import { get, hosts, pageFor, warmUp } from './common.js';

export const options = {
    hosts,
    scenarios: {
        read: {
            executor: 'constant-arrival-rate',
            rate: Number(__ENV.RATE || 5),
            timeUnit: '1s',
            duration: __ENV.DURATION || '30s',
            preAllocatedVUs: 20,
            maxVUs: 300,
        },
    },
    // Узлу плохо — прогон останавливается сам, не дожидаясь конца
    thresholds: {
        http_req_failed: [{ threshold: 'rate<0.05', abortOnFail: true, delayAbortEval: '10s' }],
        http_req_duration: ['p(95)<1000'],
    },
    summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
    warmUp();
}

export default function () {
    check(get(pageFor()), { 'ответ 200': (r) => r.status === 200 });
}
