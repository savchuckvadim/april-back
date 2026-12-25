// Нагрузка на один узел: одна ступень (ровный поток) или несколько подряд (до предела). Только чтение;
// что запрашиваем и защита от «не того сервера» — common.js. Запускать через bin/load-test.sh.
//
//   NODE_IP  адрес узла — обязателен
//   STEPS    ступени через запятую, запросов/с: «50» или «10,25,50,100»
//   HOLD     секунд на ступень, GAP — пауза между ступенями
//
// Каждая ступень — отдельный сценарий: у неё свои цифры, а не среднее за весь прогон.
// Остановка — по самой ступени: отказов больше 2 % или 95 % ответов медленнее 2 с. Доля, а не число:
// единичный зависший запрос бывает и из-за сети самого сервера мониторинга (README, «Сервер мониторинга»).
// Соединений столько же, сколько запросов в секунду: у настоящих клиентов у каждого своё.
import { Rate } from 'k6/metrics';
import { get, hosts, pageFor, warmUp } from './common.js';

const STEPS = String(__ENV.STEPS || '5').split(',').map(Number);
const HOLD = Number(__ENV.HOLD || 30);
const GAP = Number(__ENV.GAP || 3);
const nameOf = (rate) => `rps_${String(rate).padStart(3, '0')}`;

const refused = new Rate('refused');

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
    thresholds: Object.fromEntries(
        STEPS.flatMap((rate) => [
            [`refused{scenario:${nameOf(rate)}}`, [{ threshold: 'rate<0.02', abortOnFail: true, delayAbortEval: '10s' }]],
            [`http_req_duration{scenario:${nameOf(rate)}}`, [{ threshold: 'p(95)<2000', abortOnFail: true, delayAbortEval: '10s' }]],
            // Пороги-пустышки: без них k6 не считает эти числа по ступеням
            [`http_reqs{scenario:${nameOf(rate)}}`, ['count>=0']],
            [`dropped_iterations{scenario:${nameOf(rate)}}`, ['count>=0']],
        ]),
    ),
    summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
    warmUp();
}

export default function () {
    const res = get(pageFor());
    refused.add(res.status !== 200);
    if (res.status !== 200) console.log(`отказ: ${res.request.url} ответ ${res.status} ${res.error || ''}`);
}

/** Итог ступени числами; null — до ступени не дошли. */
function stepResult(data, rate) {
    const values = (name) => data.metrics[`${name}{scenario:${nameOf(rate)}}`]?.values ?? {};
    const requests = values('http_reqs').count ?? 0;
    if (!requests) return null;
    const time = values('http_req_duration');
    const ms = (value) => (Number.isFinite(value) ? Math.round(value) : null);
    return {
        rps: rate,
        requests,
        refusals: values('refused').passes ?? 0,
        notStarted: values('dropped_iterations').count ?? 0,
        medianMs: ms(time.med),
        p95Ms: ms(time['p(95)']),
        p99Ms: ms(time['p(99)']),
        maxMs: ms(time.max),
    };
}

const line = (rate, step) =>
    step
        ? [
              `${String(rate).padStart(4)}/с`,
              `запросов ${step.requests}`,
              `отказов ${step.refusals}`,
              `не успели начать ${step.notStarted}`,
              `обычно ${step.medianMs} мс`,
              `95 % быстрее ${step.p95Ms} мс`,
              `99 % быстрее ${step.p99Ms} мс`,
              `хуже всего ${step.maxMs} мс`,
          ].join(' | ')
        : `${String(rate).padStart(4)}/с   не дошли`;

export function handleSummary(data) {
    const results = STEPS.map((rate) => stepResult(data, rate));
    return {
        stdout: `\n${STEPS.map((rate, i) => line(rate, results[i])).join('\n')}\n`,
        // Для пульта: bin/load-test.sh кладёт эти числа в runs/<прогон>.json
        '/out/steps.json': JSON.stringify(results.filter(Boolean)),
    };
}
