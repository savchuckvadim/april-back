// Общее для сценариев нагрузки на узел: что запрашиваем и защита от «не того сервера».
//   настройки, бейджики, анкеты — с них начинается фрейм «Звонки»; ответ собран в Redis на 5 минут,
//                                 поэтому каждый запрос идёт в главный Redis (с других узлов — по WireGuard);
//   готовность                  — ответ помнится 2 с, до базы доходит малая часть запросов;
//   страница kpi-sales          — nginx и фронт на Next.js.
// База этой нагрузкой почти не проверяется: для неё нужна тестовая база и приложение из lab/app
// (TESTING.md, этап 3).
//
// Имена сайтов в DNS могут указывать на действующий прод. Поэтому адрес узла (NODE_IP) подставляется здесь
// (hosts), а каждый ответ сверяется с NODE_IP: ответил другой сервер — прогон обрывается.
import http from 'k6/http';
import exec from 'k6/execution';

const NODE_IP = __ENV.NODE_IP;
if (!NODE_IP) throw new Error('не задан NODE_IP — запускай через bin/load-test.sh');

// Наш тестовый портал: запросы только читают его настройки
const API = 'https://api.event-sales.april-app.ru/api';
const PORTAL = 'domain=april-dev.bitrix24.ru';

const PAGES = [
    { name: 'настройки', url: `${API}/app-settings/event-sales?${PORTAL}` },
    { name: 'бейджики', url: `${API}/badges?${PORTAL}` },
    { name: 'анкеты', url: `${API}/questionnaires?${PORTAL}` },
    { name: 'готовность', url: `${API}/health/ready` },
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
