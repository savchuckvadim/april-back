// Нагрузка на один узел: только чтение, без входа и без записи в базу.
//   готовность двух бэков — каждый запрос доходит до MySQL и Redis;
//   страница kpi-sales    — nginx и фронт на Next.js.
// Запускать через bin/load-test.sh: он задаёт адрес узла и пишет метрики в Prometheus.
//
//   NODE_IP   публичный адрес узла — обязателен
//   RATE      запросов в секунду, DURATION — длительность
//
// Имена сайтов в DNS могут указывать на действующий прод. Поэтому адрес подставляется здесь
// (hosts), а каждый ответ сверяется с NODE_IP: ответил другой сервер — прогон обрывается.
import http from 'k6/http';
import exec from 'k6/execution';
import { check } from 'k6';

const NODE_IP = __ENV.NODE_IP;
if (!NODE_IP) throw new Error('не задан NODE_IP — запускай через bin/load-test.sh');

const PAGES = [
    { name: 'готовность event-sales', url: 'https://api.event-sales.april-app.ru/api/health/ready' },
    { name: 'готовность admin', url: 'https://api.admin.april-app.ru/api/health/ready' },
    { name: 'страница kpi-sales', url: 'https://next.april-app.ru/kpi-sales/report' },
];

export const options = {
    hosts: { '*.april-app.ru': NODE_IP },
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

function get(page) {
    const res = http.get(page.url, { timeout: '10s', tags: { name: page.name } });
    if (res.remote_ip && res.remote_ip !== NODE_IP) {
        exec.test.abort(`ответил ${res.remote_ip}, а не узел ${NODE_IP}: прогон остановлен`);
    }
    return res;
}

// Первый запрос — до нагрузки: не тот сервер или узел лежит — поток не начнётся
export function setup() {
    const res = get(PAGES[0]);
    if (res.status !== 200) exec.test.abort(`узел не готов: ответ ${res.status}`);
}

export default function () {
    const page = PAGES[exec.scenario.iterationInTest % PAGES.length];
    check(get(page), { 'ответ 200': (r) => r.status === 200 });
}
