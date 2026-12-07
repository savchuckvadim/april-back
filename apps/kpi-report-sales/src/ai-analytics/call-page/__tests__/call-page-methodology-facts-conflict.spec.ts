import { readCallPageAnalysis } from '../call-page-analysis.reader';
import { presentCallPage } from '../call-page.presenter';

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

/**
 * Звонок 5813 (07.12.2026): пункт «Назначил демонстрацию» пропущен, а в
 * итогах разговора записан показ со временем — пункт спорит с фактами
 * разбора (facts_conflict).
 */
const ANALYSIS = {
    callType: 'presentation',
    summary: 'Показ.',
    nextStep: {
        set: true,
        kind: 'presentation',
        description: 'Повторный звонок для проведения презентации (10 минут)',
        time: 'с часу до двух',
    },
    methodology: {
        code: 'goal',
        title: 'От цели',
        checkpointsDone: 1,
        checkpointsTotal: 1,
        checkpointsDisputed: 2,
        spiralsFull: null,
        spiralsMinFull: null,
        checkpoints: [
            point('Назначил демонстрацию на конкретные день и время', {
                status: 'missed',
                disputed: true,
                disputeReasons: ['facts_conflict'],
            }),
            point('Выяснил бюджет', {
                quote: 'Бюджет у нас сто тысяч',
                disputed: true,
                disputeReasons: ['facts_conflict', 'quote_not_found'],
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
            startedAt: new Date('2026-12-07T09:00:00.000Z'),
            durationSec: '60',
            segments: [],
            text: '',
            hasAudio: false,
        },
        view,
        managerName: null,
        smartUrl: null,
        crmUrl: null,
    });
};

describe('страница звонка: пункт спорит с итогами разговора', () => {
    const page = pageOf(ANALYSIS);

    it('«пропущен» со спором по фактам — «Спорно», нейтрально, причина «в итогах разговора записано иначе»', () => {
        expect(page.methodology?.checkpoints[0]).toMatchObject({
            status: 'missed',
            statusTitle: 'Спорно',
            tone: 'neutral',
            disputed: true,
            disputeReasons: ['facts_conflict'],
            disputeTitles: ['В итогах разговора записано иначе'],
        });
    });

    it('причины — в порядке справочника, подписи из той же константы', () => {
        expect(page.methodology?.checkpoints[1]).toMatchObject({
            disputeReasons: ['quote_not_found', 'facts_conflict'],
            disputeTitles: [
                'Цитата не найдена в разговоре',
                'В итогах разговора записано иначе',
            ],
        });
        expect(page.methodology?.checkpoints[2]).toMatchObject({
            statusTitle: 'Выполнен',
            tone: 'good',
        });
    });

    it('у записи без счётчиков спорный «пропущен» — ни в выполненных, ни в применимых', () => {
        const legacy = pageOf({
            ...ANALYSIS,
            methodology: {
                ...ANALYSIS.methodology,
                checkpointsDone: undefined,
                checkpointsTotal: undefined,
            },
        });
        expect(legacy.methodology).toMatchObject({
            checkpointsDone: 1,
            checkpointsTotal: 1,
        });
    });
});
