// Общее для сценариев нагрузки на узел: что запрашиваем и защита от «не того сервера».
//   готовность двух бэков — каждый запрос доходит до MySQL и Redis;
//   страница kpi-sales    — nginx и фронт на Next.js.
//
// Имена сайтов в DNS могут указывать на действующий прод. Поэтому адрес узла подставляется здесь
// (hosts), а каждый ответ сверяется с NODE_IP: ответил другой сервер — прогон обрывается.
import http from 'k6/http';
import exec from 'k6/execution';

const NODE_IP = __ENV.NODE_IP;
if (!NODE_IP) throw new Error('не задан NODE_IP — запускай через bin/load-test.sh');

const PAGES = [
    { name: 'готовность event-sales', url: 'https://api.event-sales.april-app.ru/api/health/ready' },
    { name: 'готовность admin', url: 'https://api.admin.april-app.ru/api/health/ready' },
    { name: 'страница kpi-sales', url: 'https://next.april-app.ru/kpi-sales/report' },
];

export const hosts = { '*.april-app.ru': NODE_IP };

export const pageFor = () => PAGES[exec.scenario.iterationInTest % PAGES.length];

export function get(page) {
    const res = http.get(page.url, { timeout: '10s', tags: { name: page.name } });
    if (res.remote_ip && res.remote_ip !== NODE_IP) {
        exec.test.abort(`ответил ${res.remote_ip}, а не узел ${NODE_IP}: прогон остановлен`);
    }
    return res;
}

// Первый запрос — до нагрузки: не тот сервер или узел лежит — поток не начнётся
export function warmUp() {
    for (const page of PAGES) {
        const res = get(page);
        if (res.status !== 200) exec.test.abort(`узел не готов: ${page.name}, ответ ${res.status}`);
    }
}
