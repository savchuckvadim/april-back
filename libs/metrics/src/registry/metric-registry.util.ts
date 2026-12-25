import {
    Counter,
    type CounterConfiguration,
    Gauge,
    type GaugeConfiguration,
    Histogram,
    type HistogramConfiguration,
    register,
} from 'prom-client';

/**
 * Метрики вне DI: общий реестр prom-client, тот же, что отдаёт
 * `/api/metrics`. Реестр один на процесс, а модуль (тесты, повторная
 * загрузка) может создаваться снова — берём уже объявленную метрику, иначе
 * второй `new Counter` с тем же именем бросил бы исключение.
 *
 * Файл зависит только от prom-client: библиотеки подключают его по подпути
 * `@lib/metrics/registry/…`, не затягивая контроллер метрик и авторизацию.
 */
const getOrCreate = <T>(name: string, create: () => T): T =>
    (register.getSingleMetric(name) as T | undefined) ?? create();

export const getOrCreateCounter = <L extends string>(
    config: CounterConfiguration<L>,
): Counter<L> => getOrCreate(config.name, () => new Counter(config));

export const getOrCreateGauge = <L extends string>(
    config: GaugeConfiguration<L>,
): Gauge<L> => getOrCreate(config.name, () => new Gauge(config));

export const getOrCreateHistogram = <L extends string>(
    config: HistogramConfiguration<L>,
): Histogram<L> => getOrCreate(config.name, () => new Histogram(config));

/**
 * Запись метрики — подсобная работа: её сбой не должен ронять отчёт, задачу
 * очереди или запрос, поэтому исключение наружу не выходит.
 */
export const quietly = (work: () => void): void => {
    try {
        work();
    } catch {
        // Метрики — подсобное: молчим.
    }
};
