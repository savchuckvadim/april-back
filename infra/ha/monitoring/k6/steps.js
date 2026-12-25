// Нагрузка ступенями до первых отказов: сколько запросов в секунду держит узел. Только чтение,
// страницы и защита от «не того сервера» — те же, что в nodes.js (common.js).
// Запускать через bin/load-test.sh <узел> steps [верхняя ступень].
//
//   NODE_IP   публичный адрес узла — обязателен
//   MAX_RATE  верхняя ступень, запросов/с (по умолчанию 200)
//
// Каждая ступень — отдельный сценарий: у неё свои цифры, а не среднее за весь прогон.
// Остановка: 5 отказов за прогон или 95 % ответов ступени медленнее 2 с.
import { Counter } from 'k6/metrics';
import { get, hosts, pageFor, warmUp } from './common.js';

const MAX = Number(__ENV.MAX_RATE || 200);
const HOLD = 30;
const GAP = 3;
const STEPS = [10, 25, 50, 100, 150, 200, 300, 400].filter((rate) => rate <= MAX);
const nameOf = (rate) => `rps_${String(rate).padStart(3, '0')}`;

const refusals = new Counter('refusals');

export const options = {
    hosts,
    scenarios: Object.fromEntries(
        STEPS.map((rate, i) => [
            nameOf(rate),
            {
                executor: 'constant-arrival-rate',
                rate,
                timeUnit: '1s',
                duration: `${HOLD}s`,
                startTime: `${i * (HOLD + GAP)}s`,
                preAllocatedVUs: Math.max(20, rate),
                maxVUs: Math.max(100, rate * 4),
                gracefulStop: '5s',
            },
        ]),
    ),
    thresholds: Object.fromEntries([
        ['refusals', [{ threshold: 'count<5', abortOnFail: true }]],
        ...STEPS.flatMap((rate) => [
            [`http_req_duration{scenario:${nameOf(rate)}}`, [{ threshold: 'p(95)<2000', abortOnFail: true, delayAbortEval: '10s' }]],
            // Пороги-пустышки: без них k6 не считает эти числа по ступеням
            [`http_reqs{scenario:${nameOf(rate)}}`, ['count>=0']],
            [`refusals{scenario:${nameOf(rate)}}`, ['count>=0']],
            [`dropped_iterations{scenario:${nameOf(rate)}}`, ['count>=0']],
        ]),
    ]),
    summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
    warmUp();
}

export default function () {
    const res = get(pageFor());
    if (res.status !== 200) {
        refusals.add(1);
        console.log(`отказ: ${res.request.url} ответ ${res.status} ${res.error || ''}`);
    }
}

export function handleSummary(data) {
    const metric = (name, rate) => data.metrics[`${name}{scenario:${nameOf(rate)}}`]?.values ?? {};
    const ms = (value) => (value === undefined ? '—' : `${Math.round(value)} мс`);
    const rows = STEPS.map((rate) => {
        const count = metric('http_reqs', rate).count ?? 0;
        if (!count) return `${String(rate).padStart(4)}/с   не дошли`;
        const time = metric('http_req_duration', rate);
        return [
            `${String(rate).padStart(4)}/с`,
            `запросов ${count}`,
            `отказов ${metric('refusals', rate).count ?? 0}`,
            `не успели начать ${metric('dropped_iterations', rate).count ?? 0}`,
            `обычно ${ms(time.med)}`,
            `95 % быстрее ${ms(time['p(95)'])}`,
            `99 % быстрее ${ms(time['p(99)'])}`,
            `хуже всего ${ms(time.max)}`,
        ].join(' | ');
    });
    return { stdout: `\n${rows.join('\n')}\n` };
}
