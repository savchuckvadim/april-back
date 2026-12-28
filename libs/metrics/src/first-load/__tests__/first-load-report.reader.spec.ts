import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { FirstLoadReportDto } from '../dto/first-load-report.dto';
import { FIRST_LOAD_SECONDS_MAX } from '../first-load.const';
import { readFirstLoadReport } from '../lib/first-load-report.reader';

const HONEST = {
    front: 'kpi-sales',
    page: 'digest',
    result: 'shown',
    delivery: 'ws',
    source: 'server',
    tab: 'visible',
    seconds: 12.4,
    stages: [
        { stage: 'document', seconds: 0.4 },
        { stage: 'session-ready', seconds: 2.35 },
        { stage: 'digest-shown', seconds: 12.4 },
    ],
};

/** Прочитанный отчёт обязан соответствовать описанию ручки (DTO). */
const expectMatchesDto = (report: FirstLoadReportDto | null) => {
    expect(report).not.toBeNull();
    const errors = validateSync(plainToInstance(FirstLoadReportDto, report), {
        whitelist: true,
        forbidNonWhitelisted: true,
    });
    expect(errors).toEqual([]);
};

describe('readFirstLoadReport: тело замера', () => {
    it('честный замер — как есть, и объектом, и строкой JSON', () => {
        expect(readFirstLoadReport(HONEST)).toEqual(HONEST);
        expect(readFirstLoadReport(JSON.stringify(HONEST))).toEqual(HONEST);
        expectMatchesDto(readFirstLoadReport(HONEST));
    });

    it('лишние поля отбрасываются — и в замере, и в стадии', () => {
        const report = readFirstLoadReport({
            ...HONEST,
            userId: 447,
            domain: 'garant.bitrix24.ru',
            path: '/report?user=5',
            stages: [{ stage: 'document', seconds: 1, name: 'Иванов' }],
        });
        expect(Object.keys(report ?? {}).sort()).toEqual(
            Object.keys(HONEST).sort(),
        );
        expect(report?.stages).toEqual([{ stage: 'document', seconds: 1 }]);
    });

    it('незнакомые значения и не строки — other', () => {
        const report = readFirstLoadReport({
            front: 'Иванов Иван',
            page: 42,
            result: { toString: null },
            delivery: ['ws'],
            source: null,
            tab: 'иногда',
            seconds: 1,
            stages: [{ stage: '/deal/5', seconds: 1 }],
        });
        expect(report).toEqual({
            front: 'other',
            page: 'other',
            result: 'other',
            delivery: 'other',
            source: 'other',
            tab: 'other',
            seconds: 1,
            stages: [{ stage: 'other', seconds: 1 }],
        });
        expectMatchesDto(report);
    });

    it('старый фронт про вкладку не присылает — none', () => {
        const old: Partial<typeof HONEST> = { ...HONEST };
        delete old.tab;
        const report = readFirstLoadReport(old);
        expect(report?.tab).toBe('none');
        expectMatchesDto(report);
    });

    it('экран чужого приложения — other', () => {
        const page = (front: string, value: string) =>
            readFirstLoadReport({ ...HONEST, front, page: value })?.page;
        expect(page('konstructor', 'digest')).toBe('other');
        expect(page('kpi-sales', 'start')).toBe('other');
        expect(page('konstructor', 'catalog-failed')).toBe('catalog-failed');
        expect(page('constructor', 'digest')).toBe('other');
    });

    it.each([
        [100_000, FIRST_LOAD_SECONDS_MAX],
        [600, 600],
        [0, 0],
        [-1, undefined],
        [Number.NaN, undefined],
        [Number.POSITIVE_INFINITY, undefined],
        ['12', undefined],
        [null, undefined],
    ])('секунды %s -> %s', (seconds, expected) => {
        const report = readFirstLoadReport({
            ...HONEST,
            seconds,
            stages: [{ stage: 'document', seconds }],
        });
        expect(report?.seconds).toBe(expected);
        expect(report?.stages).toEqual(
            expected === undefined
                ? []
                : [{ stage: 'document', seconds: expected }],
        );
        expectMatchesDto(report);
    });

    it('стадий не больше 20, повтор — только первый, мусор пропущен', () => {
        const mark = { stage: 'document', seconds: 1 };
        const late = { stage: 'filter', seconds: 3 };
        expect(
            readFirstLoadReport({
                ...HONEST,
                stages: [null, 'x', [], mark, { ...mark, seconds: 9 }],
            })?.stages,
        ).toEqual([mark]);
        expect(
            readFirstLoadReport({
                ...HONEST,
                stages: [...Array<unknown>(20).fill(mark), late],
            })?.stages,
        ).toEqual([mark]);
        expect(
            readFirstLoadReport({ ...HONEST, stages: 'много' })?.stages,
        ).toEqual([]);
    });

    it.each([
        [undefined],
        [null],
        [''],
        ['не json'],
        ['[]'],
        ['"строка"'],
        [[]],
        [{}],
        [5],
    ])('не замер (%p) -> null, без исключения', body => {
        expect(readFirstLoadReport(body)).toBeNull();
    });
});
