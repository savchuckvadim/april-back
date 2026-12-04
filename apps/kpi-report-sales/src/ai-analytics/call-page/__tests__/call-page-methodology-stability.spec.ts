import type { TranscriptSegment } from '@lib/call-lib';
import { readCallPageAnalysis } from '../call-page-analysis.reader';
import { presentCallPage } from '../call-page.presenter';

const SEGMENTS: TranscriptSegment[] = [
    {
        startSec: 0,
        endSec: 6,
        speaker: 'manager',
        text: 'Позвоню вам в четверг, чтобы узнать решение.',
    },
    {
        startSec: 7,
        endSec: 12,
        speaker: 'manager',
        text: 'Звоню узнать, как вам наша рассылка.',
    },
];

const point = (
    code: string,
    title: string,
    over: Record<string, unknown> = {},
): Record<string, unknown> => ({
    code,
    title,
    status: 'done',
    mandatory: true,
    quote: null,
    startSec: null,
    endSec: null,
    ...over,
});

/**
 * Разбор с устойчивостью выводов: неустойчивый пункт (ответы модели
 * разошлись), исключённый ошибкой пункт и сама ошибка.
 */
const ANALYSIS = {
    callType: 'presentation',
    summary: 'Звонок по решению.',
    methodology: {
        code: 'stability',
        title: 'Устойчивость',
        checkpointsDone: 0,
        checkpointsTotal: 1,
        errorsFound: 1,
        errorsChecked: 1,
        checkpointsUnstable: 1,
        spiralsFull: null,
        spiralsMinFull: null,
        checkpoints: [
            point('pres.system', 'Спросил, с какой системой работает', {
                quote: 'Позвоню вам в четверг, чтобы узнать решение',
                unstable: true,
                votes: { done: 1, missed: 1, not_applicable: 1 },
            }),
            point('deal.decision', 'Договорился позвонить за решением', {
                status: 'missed',
                excludedBy: 'deal.err.feedback',
                votes: { done: 2, missed: 1 },
            }),
            point('deal.err.feedback', 'Позвонил по обратной связи', {
                kind: 'error',
                quote: 'Звоню узнать, как вам наша рассылка',
            }),
        ],
    },
};

const pageOf = (analysis: unknown) => {
    const view = readCallPageAnalysis(analysis);
    if (view === null) throw new Error('разбор не прочитан');
    return presentCallPage({
        call: {
            startedAt: new Date('2026-12-04T09:00:00.000Z'),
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
 * Устойчивость выводов на странице звонка (04.12.2026): неустойчивый пункт
 * — нейтрально, «Не определить: ответы разошлись»; исключённый пункт —
 * «Пропущен» с названием ошибки, из-за которой не засчитан.
 */
describe('страница звонка: неустойчивые и исключённые пункты методики', () => {
    const page = pageOf(ANALYSIS);
    const rowOf = (index: number) => page.methodology?.checkpoints[index];

    it('неустойчивый пункт: признак, подпись и тон как у спорного; голосов на странице нет', () => {
        expect(rowOf(0)).toMatchObject({
            status: 'done',
            statusTitle: 'Не определить: ответы разошлись',
            tone: 'neutral',
            unstable: true,
        });
        expect(rowOf(0)).not.toHaveProperty('votes');
        expect(rowOf(0)).not.toHaveProperty('disputed');
    });

    it('у неустойчивого пункта нет цитаты и места в разговоре — как в ленте сделки', () => {
        expect(rowOf(0)).toMatchObject({ quote: null, highlightId: null });
        expect(
            page.highlights.some(
                item => item.label === 'Спросил, с какой системой работает',
            ),
        ).toBe(false);
        // Цитата устойчивого пункта — как раньше.
        expect(rowOf(2)?.quote).toBe('Звоню узнать, как вам наша рассылка');
    });

    it('исключённый пункт: «Пропущен» и название ошибки; gated и голоса не отдаются', () => {
        expect(rowOf(1)).toMatchObject({
            status: 'missed',
            statusTitle: 'Пропущен',
            tone: 'bad',
            excludedByTitle: 'Позвонил по обратной связи',
        });
        expect(rowOf(1)).not.toHaveProperty('votes');
        expect(rowOf(1)).not.toHaveProperty('gated');
        expect(rowOf(1)).not.toHaveProperty('unstable');
    });

    it('у прочих пунктов новых полей нет', () => {
        expect(rowOf(2)).toMatchObject({ statusTitle: 'Ошибка допущена' });
        expect(Object.keys(rowOf(2) ?? {})).toEqual(
            expect.not.arrayContaining(['unstable', 'excludedByTitle']),
        );
    });

    it('ошибки, исключившей пункт, нет среди строк — названия нет', () => {
        const lonely = pageOf({
            ...ANALYSIS,
            methodology: {
                ...ANALYSIS.methodology,
                checkpoints: ANALYSIS.methodology.checkpoints.slice(0, 2),
            },
        });
        expect(lonely.methodology?.checkpoints[1]).not.toHaveProperty(
            'excludedByTitle',
        );
    });

    it('у записи без счётчиков неустойчивый — «не знаем»: ни в выполненных, ни в применимых', () => {
        const legacy = pageOf({
            ...ANALYSIS,
            methodology: {
                ...ANALYSIS.methodology,
                checkpointsDone: undefined,
                checkpointsTotal: undefined,
            },
        });
        expect(legacy.methodology).toMatchObject({
            checkpointsDone: 0,
            checkpointsTotal: 1,
        });
    });
});
