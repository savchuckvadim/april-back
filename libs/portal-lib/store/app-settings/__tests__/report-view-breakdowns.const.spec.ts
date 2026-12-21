import {
    clientTypeBucketOf,
    isReportBreakdownColumnCode,
    isReportTagIndicatorCode,
    parseReportViewClientTypeSplit,
    parseReportViewCommerceTypes,
    parseReportViewTagColumns,
    reportClientTypeColumnCode,
    reportTagColumnCode,
    REPORT_VIEW_BREAKDOWN_LIMITS,
    serializeReportViewClientTypeSplit,
    serializeReportViewTagColumns,
} from '../lib/report-view-breakdowns.const';
import { isReportViewLabelKey } from '../lib/report-view-labels.const';

describe('подколонки отчёта: коды', () => {
    it('коды подколонок однозначны и годятся в ключ своего названия', () => {
        const tag = reportTagColumnCode('call_done', 'taken_to_work');
        expect(tag).toBe('call_done__tag__taken_to_work');
        expect(reportClientTypeColumnCode(tag, 'state')).toBe(
            'call_done__tag__taken_to_work__ct__state',
        );
        expect(isReportViewLabelKey(`ev:${tag}`)).toBe(true);
        expect(isReportBreakdownColumnCode(tag)).toBe(true);
        expect(isReportBreakdownColumnCode('call_done')).toBe(false);
    });

    it('корзина типа клиента: бюджет и коммерсы — свои, остальное и пусто — прочие', () => {
        expect(clientTypeBucketOf('state')).toBe('state');
        expect(clientTypeBucketOf('commerc')).toBe('commerc');
        expect(clientTypeBucketOf('ip')).toBe('other');
        expect(clientTypeBucketOf('')).toBe('other');
        expect(clientTypeBucketOf(null)).toBe('other');
    });

    it('«ИП, физлица, адвокаты — в коммерцию»: они — коммерсы, пусто и неизвестный код — «тип не задан»', () => {
        expect(clientTypeBucketOf('state', true)).toBe('state');
        for (const code of ['commerc', 'ip', 'fiz', 'layer']) {
            expect(clientTypeBucketOf(code, true)).toBe('commerc');
        }
        expect(clientTypeBucketOf('', true)).toBe('unset');
        expect(clientTypeBucketOf(null, true)).toBe('unset');
        expect(clientTypeBucketOf('unknown', true)).toBe('unset');
    });
});

describe('report_view_tag_columns', () => {
    it('пусто, битый JSON и не массив — пустой набор', () => {
        expect(parseReportViewTagColumns('')).toEqual([]);
        expect(parseReportViewTagColumns('{')).toEqual([]);
        expect(parseReportViewTagColumns('{"tag":"a"}')).toEqual([]);
        expect(parseReportViewTagColumns(undefined)).toEqual([]);
    });

    it('чистка: признак по шаблону, показатели без повторов, повтор признака сливается, пустой — не хранится', () => {
        const raw = JSON.stringify([
            { tag: 'law_forum', indicators: ['presentation_done', 'x y'] },
            { tag: 'Bad', indicators: ['call_done'] },
            { tag: 'a__b', indicators: ['call_done'] },
            { tag: 'tail_', indicators: ['call_done'] },
            { tag: 'x'.repeat(41), indicators: ['call_done'] },
            {
                tag: 'law_forum',
                indicators: ['presentation_done', 'call_done'],
            },
            { tag: 'empty', indicators: [] },
        ]);
        expect(parseReportViewTagColumns(raw)).toEqual([
            {
                tag: 'law_forum',
                indicators: ['presentation_done', 'call_done'],
            },
        ]);
    });

    it('запись и чтение — одно и то же; пустой набор пишется пустой строкой', () => {
        const columns = [{ tag: 'taken_to_work', indicators: ['call_done'] }];
        expect(
            parseReportViewTagColumns(serializeReportViewTagColumns(columns)),
        ).toEqual(columns);
        expect(serializeReportViewTagColumns([])).toBe('');
    });

    it('предел числа признаков', () => {
        const many = Array.from(
            { length: REPORT_VIEW_BREAKDOWN_LIMITS.tagColumns + 5 },
            (_, index) => ({ tag: `t${index}`, indicators: ['call_done'] }),
        );
        expect(parseReportViewTagColumns(JSON.stringify(many))).toHaveLength(
            REPORT_VIEW_BREAKDOWN_LIMITS.tagColumns,
        );
    });
});

describe('report_view_client_type_split', () => {
    it('коды через запятую: пробелы, повторы и мусор отброшены', () => {
        expect(
            parseReportViewClientTypeSplit(
                ' call_done, call_done ,Bad,,call_done__tag__law_forum',
            ),
        ).toEqual(['call_done', 'call_done__tag__law_forum']);
        expect(parseReportViewClientTypeSplit(5)).toEqual([]);
        expect(serializeReportViewClientTypeSplit(['a', 'a', 'b'])).toBe('a,b');
    });
});

describe('колонки автоматических признаков', () => {
    it('коды «Взято в работу» и «На решение» — свои колонки, не подколонки', () => {
        expect(isReportTagIndicatorCode('taken_to_work')).toBe(true);
        expect(isReportTagIndicatorCode('sent_to_decision')).toBe(true);
        expect(isReportTagIndicatorCode('taken_to_work__ct__state')).toBe(
            false,
        );
        expect(isReportBreakdownColumnCode('taken_to_work')).toBe(false);
        expect(isReportViewLabelKey('ev:taken_to_work__ct__commerc')).toBe(
            true,
        );
    });

    it('коммерция «Взято в работу»: только коды коммерции без повторов; пусто и мусор — все четыре', () => {
        const all = ['commerc', 'ip', 'fiz', 'layer'];
        expect(parseReportViewCommerceTypes('ip, commerc,ip')).toEqual([
            'ip',
            'commerc',
        ]);
        expect(parseReportViewCommerceTypes('state')).toEqual(all);
        expect(parseReportViewCommerceTypes('')).toEqual(all);
        expect(parseReportViewCommerceTypes(undefined)).toEqual(all);
    });
});
