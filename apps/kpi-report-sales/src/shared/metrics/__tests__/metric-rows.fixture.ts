import { Counter, Histogram, register } from 'prom-client';

export type MetricRow = Record<string, string | number> & { value: number };

/**
 * Ряды метрики из общего реестра: у счётчика — значения, у гистограммы —
 * сколько наблюдений (`_count`) или их сумма (`_sum`).
 */
export async function metricRows(
    name: string,
    series: 'value' | 'count' | 'sum' = 'value',
): Promise<MetricRow[]> {
    const wanted = series === 'value' ? name : `${name}_${series}`;
    const metric = await register.getSingleMetric(name)!.get();
    return metric.values
        .filter(row => {
            const { metricName } = row as { metricName?: string };
            return metricName === undefined || metricName === wanted;
        })
        .map(({ labels, value }) => ({ ...labels, value }));
}

/** Метрики объявлены при загрузке модуля: чистим значения, не сами метрики. */
export const resetMetrics = (): void => register.resetMetrics();

/** Любая запись в метрику бросает — как при сломанном реестре. */
export function breakMetric(name: string): void {
    const fail = () => {
        throw new Error('реестр сломан');
    };
    const metric = register.getSingleMetric(name);
    if (metric instanceof Counter) {
        jest.spyOn(metric, 'inc').mockImplementation(fail);
    } else if (metric instanceof Histogram) {
        jest.spyOn(metric, 'observe').mockImplementation(fail);
    } else {
        throw new Error(`нет метрики ${name}`);
    }
}
