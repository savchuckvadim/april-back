// Нагрузка на один узел: одна ступень или несколько подряд. Только чтение;
// что запрашиваем и защита от «не того сервера» — common.js. Запускать через bin/load-test.sh.
//
//   NODE_IP       адрес узла — обязателен
//   UNIT          rps — запросов в секунду, users — посетителей одновременно
//   STEPS         ступени через запятую: «50» или «10,25,50,100»
//   HOLD, GAP     секунд на ступень и пауза между ступенями
//   PAUSE         users: сколько секунд посетитель ждёт между запросами; 0 — шлёт следующий сразу после ответа
//   PAGES         что запрашивать — имена из common.js через запятую; пусто — всё
//   STOP_P95      остановиться, если 95 % ответов медленнее стольких мс; off — не останавливаться
//   STOP_REFUSED  остановиться, если отказов больше стольких процентов; off — не останавливаться
//
// Каждая ступень — отдельный сценарий: у неё свои цифры, а не среднее за весь прогон.
// Отказы считаем долей, а не числом: единичный зависший запрос бывает и из-за сети самого сервера
// мониторинга (README, «Сервер мониторинга»).
// rps: соединений столько же, сколько запросов в секунду, — у настоящих клиентов у каждого своё.
import { sleep } from 'k6';
import exec from 'k6/execution';
import { Gauge, Rate, Trend } from 'k6/metrics';
import { get, hosts, pageFor, warmUp } from './common.js';

const UNIT = __ENV.UNIT || 'rps';
const STEPS = String(__ENV.STEPS || '5').split(',').map(Number);
const HOLD = Number(__ENV.HOLD || 30);
const GAP = Number(__ENV.GAP || 5);
const PAUSE = Number(__ENV.PAUSE || 0);
const STOP_P95 = __ENV.STOP_P95 || '2000';
const STOP_REFUSED = __ENV.STOP_REFUSED || '2';
// Больше посетителей памяти сервера мониторинга не хватает
const MAX_VUS = 2500;

// users: посетители заходят не разом, а в течение нескольких секунд — иначе сервер мониторинга занят
// одними соединениями и сам задерживает ответы
const ENTER_SEC = Math.min(10, HOLD / 3);

const nameOf = (level) => `${UNIT}_${String(level).padStart(4, '0')}`;

const ownOf = (level) => `own_${nameOf(level)}`;

const refused = new Rate('refused');
/** Время запросов ступени: первый и последний. По нему — сколько запросов в секунду вышло на деле. */
const clock = new Gauge('clock');
/**
 * Собственная задержка нагрузки: на сколько мс опаздывает её же будильник. Выросла — серверу мониторинга
 * не хватает процессора, и время ответа на этой ступени завышено не по вине узла.
 */
const ownDelay = new Trend('own_delay');
const OWN_SLEEP_MS = 100;

function executorOf(level) {
    if (UNIT === 'users') return { executor: 'constant-vus', vus: level };
    return {
        executor: 'constant-arrival-rate',
        rate: level,
        timeUnit: '1s',
        preAllocatedVUs: Math.max(20, level),
        maxVUs: Math.min(MAX_VUS, Math.max(100, level * 4)),
    };
}

/** Порог, который обрывает прогон; off — порог-пустышка: без порога k6 не считает число по ступеням. */
const stopAt = (limit, threshold, always) =>
    limit === 'off' ? [always] : [{ threshold, abortOnFail: true, delayAbortEval: '10s' }];

export const options = {
    hosts,
    // Тела ответов не нужны: на тысяче посетителей они заняли бы всю память
    discardResponseBodies: true,
    scenarios: Object.fromEntries(
        STEPS.flatMap((level, i) => {
            const time = { duration: `${HOLD}s`, startTime: `${i * (HOLD + GAP)}s` };
            return [
                [nameOf(level), { ...executorOf(level), ...time, gracefulStop: `${GAP}s` }],
                [ownOf(level), { executor: 'constant-vus', vus: 1, exec: 'watchOwnDelay', ...time, gracefulStop: '1s' }],
            ];
        }),
    ),
    thresholds: Object.fromEntries(
        STEPS.flatMap((level) => [
            [`refused{scenario:${nameOf(level)}}`, stopAt(STOP_REFUSED, `rate<${Number(STOP_REFUSED) / 100}`, 'rate>=0')],
            [`http_req_duration{scenario:${nameOf(level)}}`, stopAt(STOP_P95, `p(95)<${STOP_P95}`, 'max>=0')],
            [`http_reqs{scenario:${nameOf(level)}}`, ['count>=0']],
            [`dropped_iterations{scenario:${nameOf(level)}}`, ['count>=0']],
            [`clock{scenario:${nameOf(level)}}`, ['value>=0']],
            [`own_delay{scenario:${ownOf(level)}}`, ['max>=0']],
        ]),
    ),
    summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
    warmUp();
}

/** Причину отказа показывают первые двадцать посетителей, по разу: при перегрузке отказов десятки тысяч. */
let told = false;
function tellOnce(res) {
    if (told || exec.vu.idInTest > 20) return;
    told = true;
    console.log(`отказ: ${res.request.url} ответ ${res.status} ${res.error || ''}`);
}

export function watchOwnDelay() {
    const startedAt = Date.now();
    sleep(OWN_SLEEP_MS / 1000);
    ownDelay.add(Math.max(0, Date.now() - startedAt - OWN_SLEEP_MS));
}

export default function () {
    if (UNIT === 'users' && exec.vu.iterationInScenario === 0) sleep(Math.random() * ENTER_SEC);
    clock.add(Date.now());
    const res = get(pageFor());
    refused.add(res.status !== 200);
    if (res.status !== 200) tellOnce(res);
    // Пауза у каждого своя, иначе посетители ходят строем
    if (UNIT === 'users' && PAUSE > 0) sleep(PAUSE * (0.5 + Math.random()));
}

/** Итог ступени числами; null — до ступени не дошли. */
function stepResult(data, level) {
    const values = (name, scenario = nameOf(level)) => data.metrics[`${name}{scenario:${scenario}}`]?.values ?? {};
    const requests = values('http_reqs').count ?? 0;
    if (!requests) return null;
    const time = values('http_req_duration');
    const { min, max } = values('clock');
    const ms = (value) => (Number.isFinite(value) ? Math.round(value) : null);
    return {
        level,
        requests,
        perSecond: max > min ? Math.round((requests * 10_000) / (max - min)) / 10 : null,
        refusals: values('refused').passes ?? 0,
        notStarted: values('dropped_iterations').count ?? 0,
        medianMs: ms(time.med),
        p95Ms: ms(time['p(95)']),
        p99Ms: ms(time['p(99)']),
        maxMs: ms(time.max),
        ownDelayMs: ms(values('own_delay', ownOf(level))['p(95)']),
    };
}

const unitText = UNIT === 'users' ? 'посетителей' : 'запросов/с';
const line = (level, step) =>
    step
        ? [
              `${String(level).padStart(4)} ${unitText}`,
              `запросов ${step.requests}`,
              `в секунду ${step.perSecond ?? '—'}`,
              `отказов ${step.refusals}`,
              `не успели начать ${step.notStarted}`,
              `обычно ${step.medianMs} мс`,
              `95 % быстрее ${step.p95Ms} мс`,
              `99 % быстрее ${step.p99Ms} мс`,
              `хуже всего ${step.maxMs} мс`,
              `сама нагрузка опаздывала на ${step.ownDelayMs ?? '—'} мс`,
          ].join(' | ')
        : `${String(level).padStart(4)} ${unitText}   не дошли`;

export function handleSummary(data) {
    const results = STEPS.map((level) => stepResult(data, level));
    return {
        stdout: `\n${STEPS.map((level, i) => line(level, results[i])).join('\n')}\n`,
        // Для пульта: bin/load-test.sh кладёт эти числа в runs/<прогон>.json
        '/out/steps.json': JSON.stringify(results.filter(Boolean)),
    };
}
