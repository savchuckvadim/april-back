import { register } from 'prom-client';
import {
    getOrCreateCounter,
    getOrCreateGauge,
    getOrCreateHistogram,
    quietly,
} from '../registry/metric-registry.util';

const NAMES = {
    counter: 'registry_spec_total',
    gauge: 'registry_spec_gauge',
    histogram: 'registry_spec_seconds',
};

describe('метрики вне DI', () => {
    afterAll(() => {
        Object.values(NAMES).forEach(name => register.removeSingleMetric(name));
    });

    it('повторное объявление отдаёт ту же метрику, а не исключение', () => {
        const counter = { name: NAMES.counter, help: 'x' };
        const gauge = { name: NAMES.gauge, help: 'x' };
        const histogram = { name: NAMES.histogram, help: 'x', buckets: [1] };
        expect(getOrCreateCounter(counter)).toBe(getOrCreateCounter(counter));
        expect(getOrCreateGauge(gauge)).toBe(getOrCreateGauge(gauge));
        expect(getOrCreateHistogram(histogram)).toBe(
            getOrCreateHistogram(histogram),
        );
    });

    it('quietly гасит сбой записи метрики', () => {
        expect(() =>
            quietly(() => {
                throw new Error('нет такой метки');
            }),
        ).not.toThrow();
    });
});
