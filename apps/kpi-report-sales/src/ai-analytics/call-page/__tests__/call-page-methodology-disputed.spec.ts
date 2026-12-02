import type { TranscriptSegment } from '@lib/call-lib';
import { readCallPageAnalysis } from '../call-page-analysis.reader';
import { presentCallPage } from '../call-page.presenter';

const SEGMENTS: TranscriptSegment[] = [
    {
        startSec: 0,
        endSec: 6,
        speaker: 'client',
        text: 'Бюджет у нас примерно сто тысяч в год.',
    },
    {
        startSec: 7,
        endSec: 12,
        speaker: 'manager',
        text: 'Я вам просто пришлю демо-доступ, посмотрите сами.',
    },
];

const point = (
    title: string,
    over: Record<string, unknown> = {},
): Record<string, unknown> => ({
    title,
    status: 'done',
    mandatory: true,
    quote: null,
    startSec: null,
    endSec: null,
    ...over,
});

/** Разбор с проверкой вердиктов: спорная проверка, спорная ошибка, выполненный пункт. */
const ANALYSIS = {
    callType: 'presentation',
    summary: 'Показ.',
    methodology: {
        code: 'verify',
        title: 'Проверка',
        checkpointsDone: 1,
        checkpointsTotal: 2,
        errorsFound: 0,
        errorsChecked: 1,
        checkpointsDisputed: 2,
        spiralsFull: null,
        spiralsMinFull: null,
        checkpoints: [
            point('Выяснил бюджет', {
                quote: 'Бюджет у нас примерно сто тысяч в год',
                disputed: true,
                disputeReasons: ['wrong_speaker', 'чужая причина'],
            }),
            point('Подменил показ демо-доступом', {
                kind: 'error',
                quote: 'пришлю демо-доступ',
                disputed: true,
                disputeReasons: ['quote_not_proving'],
            }),
            point('Назвал цену после показа'),
        ],
    },
};

const pageOf = (analysis: unknown) => {
    const view = readCallPageAnalysis(analysis);
    if (view === null) throw new Error('разбор не прочитан');
    return presentCallPage({
        call: {
            startedAt: new Date('2026-12-02T09:00:00.000Z'),
            durationSec: '60',
            segments: SEGMENTS,
            text: SEGMENTS.map(segment => segment.text).join(' '),
            hasAudio: false,
        },
        view,
        managerName: null,
        smartUrl: null,
        crmUrl: null,
    });
};

/**
 * Спорные пункты на странице звонка (02.12.2026): «Спорно» с причинами
 * словами и нейтральным тоном, а не «Выполнен» / «Ошибка допущена».
 */
describe('страница звонка: спорные пункты методики', () => {
    const page = pageOf(ANALYSIS);

    it('подпись «Спорно», причины кодами и словами (чужие отброшены), тон нейтральный', () => {
        expect(
            page.methodology?.checkpoints.map(item => [
                item.statusTitle,
                item.tone,
                item.disputed,
                item.disputeReasons,
                item.disputeTitles,
            ]),
        ).toEqual([
            [
                'Спорно',
                'neutral',
                true,
                ['wrong_speaker'],
                ['В цитате слова другой стороны'],
            ],
            [
                'Спорно',
                'neutral',
                true,
                ['quote_not_proving'],
                ['Цитата не доказывает пункт'],
            ],
            ['Выполнен', 'good', undefined, undefined, undefined],
        ]);
        expect(page.methodology?.checkpoints[0].status).toBe('done');
    });

    it('подсветка спорного пункта — нейтральная, с пометкой «Спорно»', () => {
        const highlightOf = (index: number) =>
            page.highlights.find(
                item =>
                    item.id ===
                    page.methodology?.checkpoints[index].highlightId,
            );
        expect(highlightOf(0)).toMatchObject({
            tone: 'neutral',
            note: 'Спорно',
        });
        expect(highlightOf(1)).toMatchObject({ tone: 'neutral' });
    });

    it('счётчик спорных — в блоке; у записи без счётчиков спорный — «не знаем»: ни в выполненных, ни в применимых', () => {
        expect(page.methodology).toMatchObject({
            checkpointsDone: 1,
            checkpointsTotal: 2,
            checkpointsDisputed: 2,
        });
        const legacy = pageOf({
            ...ANALYSIS,
            methodology: {
                ...ANALYSIS.methodology,
                checkpointsDone: undefined,
                checkpointsTotal: undefined,
                checkpointsDisputed: undefined,
            },
        });
        // В запасном счёте только «Назвал цену» — спорная проверка не входит.
        expect(legacy.methodology?.checkpointsDone).toBe(1);
        expect(legacy.methodology?.checkpointsTotal).toBe(1);
        expect(legacy.methodology?.checkpointsDisputed).toBeUndefined();
    });

    it('правило от спорного пункта — «Не оценено: зависит от спорного пункта», не «Не относится к звонку», в счёт не входит', () => {
        const withRule = pageOf({
            ...ANALYSIS,
            methodology: {
                ...ANALYSIS.methodology,
                checkpointsDone: undefined,
                checkpointsTotal: undefined,
                checkpoints: [
                    ...ANALYSIS.methodology.checkpoints,
                    point('Бюджет обсуждён до цены', {
                        status: 'not_applicable',
                        dependsOnDisputed: true,
                    }),
                    point('Демо по записи', { status: 'not_applicable' }),
                ],
            },
        });
        const [rule, plain] = withRule.methodology?.checkpoints.slice(3) ?? [];
        expect(rule).toMatchObject({
            status: 'not_applicable',
            statusTitle: 'Не оценено: зависит от спорного пункта',
            tone: 'neutral',
            dependsOnDisputed: true,
        });
        expect(plain.statusTitle).toBe('Не относится к звонку');
        expect(plain).not.toHaveProperty('dependsOnDisputed');
        // Запасной счёт: правило «не применимо» — ни в выполненных, ни в применимых.
        expect(withRule.methodology).toMatchObject({
            checkpointsDone: 1,
            checkpointsTotal: 1,
        });
    });
});
