import * as fs from 'fs';
import * as path from 'path';
import { KPI_WORK } from '../constants/kpi-work.const';

/**
 * Страж подписи работы kpi-report-sales (план 22.12.2026, шаг 8; задача 9,
 * пункт 3): в журнале «Медленный вызов» и в журнале сбоев не должно
 * остаться «unmarked» от приложения. Каждый крон и обработчик очереди
 * (`@Cron`, `@Process`, `@Interval`, `@Timeout`) подписан `@KpiCallSource`
 * или подписывает работу сам — тогда он перечислен ниже с причиной.
 *
 * Проверка по исходникам, без импорта модулей: новый крон без подписи
 * роняет тест сразу, в каком бы модуле он ни появился.
 */

const SRC = path.resolve(__dirname, '../..');

/** Точки входа, которые подписывают работу сами (их ждёт человек). */
const SIGNED_INSIDE: Readonly<Record<string, string>> = {
    'report/queue/kpi-report.processor.ts:handleReport':
        'runAsAwaitedCallSource(queue:kpi-report)',
    'report/queue/kpi-report.processor.ts:handleCallingStatistic':
        'runAsAwaitedCallSource(queue:kpi-calling-statistic)',
    'airtime/queue/airtime-queue.processor.ts:handleMonthPartition':
        'runAsAwaitedCallSource(queue:kpi-airtime-month)',
    'airtime/queue/airtime-queue.processor.ts:handleDaySpan':
        'runAsAwaitedCallSource(queue:kpi-airtime-day-span)',
    'digest/queue/digest.processor.ts:handleDigest':
        'runAsAwaitedCallSource / runAsCallSource (queue:kpi-digest*)',
};

const ENTRY_DECORATOR = /^\s*@(Cron|Process|Interval|Timeout)\(/;
const METHOD_SIGNATURE =
    /^\s*(?:public\s+|protected\s+)?(?:async\s+)?(\w+)\s*\(/;

const sourceFiles = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            return entry.name === '__tests__' ? [] : sourceFiles(full);
        }
        return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts')
            ? [full]
            : [];
    });

interface EntryPoint {
    /** `путь/от/src.ts:метод`. */
    id: string;
    signed: boolean;
}

/** Методы под @Cron/@Process/…: подписан ли каждый @KpiCallSource. */
const entryPointsOf = (file: string): EntryPoint[] => {
    const rel = path.relative(SRC, file).split(path.sep).join('/');
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    const found = new Map<string, boolean>();
    lines.forEach((line, index) => {
        if (!ENTRY_DECORATOR.test(line)) return;
        let signed = false;
        for (let i = index + 1; i < lines.length; i += 1) {
            const next = lines[i];
            if (/^\s*@KpiCallSource\(/.test(next)) signed = true;
            const method = METHOD_SIGNATURE.exec(next);
            if (method && !next.trim().startsWith('@')) {
                const id = `${rel}:${method[1]}`;
                found.set(id, (found.get(id) ?? false) || signed);
                return;
            }
        }
    });
    return [...found.entries()].map(([id, signed]) => ({ id, signed }));
};

describe('Подпись фоновой работы kpi-report-sales', () => {
    const entries = sourceFiles(SRC).flatMap(entryPointsOf);

    it('нашлись кроны и обработчики очередей (страж не пустой)', () => {
        expect(entries.length).toBeGreaterThan(30);
    });

    it('каждый крон и обработчик очереди подписан', () => {
        const unsigned = entries
            .filter(entry => !entry.signed && !(entry.id in SIGNED_INSIDE))
            .map(entry => entry.id);

        expect(unsigned).toEqual([]);
    });

    it('исключения «подписан сам» существуют и не подписаны второй раз', () => {
        const byId = new Map(entries.map(entry => [entry.id, entry.signed]));

        for (const id of Object.keys(SIGNED_INSIDE)) {
            expect(byId.get(id)).toBe(false);
        }
    });
});

describe('KPI_WORK — источники и описания', () => {
    const works = Object.values(KPI_WORK);

    it('источники не повторяются', () => {
        const sources = works.map(work => work.source);
        expect(new Set(sources).size).toBe(sources.length);
    });

    it('крон — «cron:…» и «Крон: …», очередь — «queue:…» и «Очередь: …»', () => {
        for (const { source, operation } of works) {
            const cron = source.startsWith('cron:');
            expect(cron || source.startsWith('queue:')).toBe(true);
            expect(operation.startsWith(cron ? 'Крон: ' : 'Очередь: ')).toBe(
                true,
            );
        }
    });
});
