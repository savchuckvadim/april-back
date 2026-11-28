import type { DatedEarlyRecord } from '@lib/sales-ai-analytics';
import {
    buildEarlyRows,
    callRowsOf,
    earlyRowsVisible,
    isEarlyRow,
    linkIdOf,
    listDurationOf,
} from '../calls-list-conversation.util';
import type { CallListQuery } from '../calls-list.types';
import { queryOf, rowOf } from './calls-list.fixtures';

const earlyRecord = (
    transcriptionId: string,
    patch: Partial<DatedEarlyRecord> = {},
): DatedEarlyRecord => ({
    transcriptionId,
    managerId: '447',
    callStartedAt: new Date('2026-11-10T07:00:00.000Z'),
    durationSec: 719.6,
    callType: 'presentation',
    mainTranscriptionId: '22',
    order: 1,
    ...patch,
});

describe('listDurationOf', () => {
    it('положительные секунды округляются, остальное — null', () => {
        expect(listDurationOf(95.6)).toBe(96);
        expect(listDurationOf(0)).toBeNull();
        expect(listDurationOf(-3)).toBeNull();
        expect(listDurationOf(null)).toBeNull();
    });
});

describe('isEarlyRow / callRowsOf / linkIdOf', () => {
    const call = rowOf('1');
    const early = rowOf('2', { mainTranscriptionId: '3', recordOrder: 1 });

    it('ранняя запись — строка с номером главной записи', () => {
        expect(isEarlyRow(call)).toBe(false);
        expect(isEarlyRow(early)).toBe(true);
    });

    it('главная запись с числом записей ранней не считается', () => {
        expect(isEarlyRow(rowOf('3', { recordsCount: 2 }))).toBe(false);
    });

    it('звонки — без ранних записей', () => {
        expect(
            callRowsOf([call, early]).map(row => row.transcriptionId),
        ).toEqual(['1']);
    });

    it('ссылка ранней записи ведёт на главную, остальных — на саму строку', () => {
        expect(linkIdOf(early)).toBe('3');
        expect(linkIdOf(call)).toBe('1');
    });
});

describe('buildEarlyRows', () => {
    it('строка без оценки, бейджей и пунктов методики, с номером главной и порядком', () => {
        const [row] = buildEarlyRows(
            [earlyRecord('21', { order: 2 })],
            ['pres.a', 'pres.b'],
        );

        expect(row).toEqual({
            transcriptionId: '21',
            managerId: '447',
            startedAt: '2026-11-10T07:00:00.000Z',
            durationSec: 720,
            callType: 'presentation',
            aiScore: null,
            badges: [],
            points: '--',
            mainTranscriptionId: '22',
            recordOrder: 2,
        });
    });

    it('менеджер приводится к общему виду, неизвестная длительность и тип — null', () => {
        const [row] = buildEarlyRows(
            [
                earlyRecord('21', {
                    managerId: null,
                    durationSec: null,
                    callType: null,
                }),
            ],
            [],
        );

        expect(row.managerId).toBeNull();
        expect(row.durationSec).toBeNull();
        expect(row.callType).toBeNull();
        expect(row.points).toBe('');
    });

    it('нет ранних записей — пусто', () => {
        expect(buildEarlyRows([], ['pres.a'])).toEqual([]);
    });
});

describe('earlyRowsVisible', () => {
    it('в обычном просмотре видны', () => {
        expect(earlyRowsVisible(queryOf())).toBe(true);
    });

    it('менеджеры, типы звонка, порядок и страница их не скрывают', () => {
        expect(
            earlyRowsVisible(
                queryOf({
                    managerIds: ['447'],
                    callTypes: ['cold'],
                    sort: 'score_desc',
                    page: 2,
                }),
            ),
        ).toBe(true);
    });

    const hiding: [string, Partial<CallListQuery>][] = [
        ['оценка от', { scoreMin: 5 }],
        ['оценка до', { scoreMax: 8 }],
        ['отзывы', { review: 'reviewed' }],
        ['бейджи', { badges: ['signal'] }],
        ['пункты методики', { points: [{ code: 'pres.a', state: 'done' }] }],
    ];

    it.each(hiding)('фильтр «%s» их скрывает', (_name, fields) => {
        expect(earlyRowsVisible(queryOf(fields))).toBe(false);
    });
});
