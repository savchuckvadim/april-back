import {
    clientTypeBucketOf,
    isReportBreakdownColumnCode,
    parseEventTagTitles,
    parseReportViewClientTypeSplit,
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

describe('названия признаков из каталога event_tags', () => {
    it('каталог перекрывает встроенные, битые записи пропускаются', () => {
        expect(
            parseEventTagTitles(
                JSON.stringify([
                    { code: 'law_forum', title: ' Юрфорум ', types: [] },
                    { code: 'taken_to_work', title: 'Взял в работу' },
                    { code: 'no_title' },
                    'мусор',
                ]),
            ),
        ).toEqual({ law_forum: 'Юрфорум', taken_to_work: 'Взял в работу' });
    });

    it('пусто и битый JSON — только встроенные', () => {
        expect(parseEventTagTitles('')).toEqual({
            taken_to_work: 'Взят в работу',
        });
        expect(parseEventTagTitles('[')).toEqual({
            taken_to_work: 'Взят в работу',
        });
    });
});
