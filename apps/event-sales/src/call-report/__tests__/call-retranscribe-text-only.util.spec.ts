import {
    isTextOnlyRetranscribe,
    markTranscriptReplaced,
    settleRetranscribedAnalysis,
    textOnlyRetranscribeNote,
} from '../use-cases/call-retranscribe-text-only.util';

/**
 * «Только расшифровка»: метка ставится на действующую запись разбора строки,
 * у части разговора — на разбор главной записи; остальной `user_result`
 * цел; нет записи — ничего; сбой не бросается. Обычный режим — superseded.
 */
const NOW = new Date('2026-12-07T09:30:00.000Z');

type Rec = {
    id: string;
    type: string;
    status: string;
    user_result?: unknown;
};

const makeAi = (byTranscription: Record<string, Rec[]>) => ({
    findByTranscriptionIds: jest.fn((ids: string[]) =>
        Promise.resolve(byTranscription[ids[0]] ?? []),
    ),
    update: jest.fn((id: string) => Promise.resolve({ id })),
});

const logger = () => ({ warn: jest.fn() });

const ANALYSIS: Rec = {
    id: '20',
    type: 'agent-analysis',
    status: 'done',
    user_result: { callType: 'cold', manualCallType: 'decision', score: 7 },
};

describe('markTranscriptReplaced', () => {
    it('метка на действующей записи разбора; остальной user_result цел; замещённая и классификация не трогаются', async () => {
        const ai = makeAi({
            '42': [
                { id: '10', type: 'call-classify', status: 'done' },
                { id: '15', type: 'agent-analysis', status: 'superseded' },
                ANALYSIS,
            ],
        });
        await expect(
            markTranscriptReplaced(ai as never, '42', NOW, logger()),
        ).resolves.toBe('20');
        expect(ai.update).toHaveBeenCalledTimes(1);
        expect(ai.update).toHaveBeenCalledWith('20', {
            user_result: {
                callType: 'cold',
                manualCallType: 'decision',
                score: 7,
                transcriptReplacedAt: '2026-12-07T09:30:00.000Z',
            },
        });
    });

    it('неполный разбор: сохранённые проходы по прежнему тексту убираются, остальное цело', async () => {
        const ai = makeAi({
            '42': [
                {
                    ...ANALYSIS,
                    user_result: {
                        score: 7,
                        incompleteParts: ['closing'],
                        extra: {
                            speakerLabels: true,
                            focusPasses: {
                                promptVersion: 'v1',
                                passes: { form: { score: 5 } },
                            },
                        },
                    },
                },
            ],
        });
        await markTranscriptReplaced(ai as never, '42', NOW, logger());
        expect(ai.update).toHaveBeenCalledWith('20', {
            user_result: {
                score: 7,
                incompleteParts: ['closing'],
                extra: { speakerLabels: true },
                transcriptReplacedAt: NOW.toISOString(),
            },
        });
    });

    it('действующей записи разбора нет — ничего не ставится, без ошибки', async () => {
        const ai = makeAi({
            '42': [{ id: '15', type: 'agent-analysis', status: 'superseded' }],
        });
        const log = logger();
        await expect(
            markTranscriptReplaced(ai as never, '42', NOW, log),
        ).resolves.toBeNull();
        expect(ai.update).not.toHaveBeenCalled();
        expect(log.warn).not.toHaveBeenCalled();
    });

    it('часть разговора: своего разбора нет — метка на действующий разбор главной записи', async () => {
        const ai = makeAi({
            '41': [
                {
                    id: '30',
                    type: 'conversation-record',
                    status: 'done',
                    user_result: { mainTranscriptionId: 42, order: 1 },
                },
            ],
            '42': [ANALYSIS],
        });
        await expect(
            markTranscriptReplaced(ai as never, '41', NOW, logger()),
        ).resolves.toBe('20');
        expect(ai.findByTranscriptionIds).toHaveBeenLastCalledWith(['42']);
        expect(ai.update).toHaveBeenCalledWith(
            '20',
            expect.objectContaining({
                user_result: expect.objectContaining({
                    score: 7,
                    transcriptReplacedAt: NOW.toISOString(),
                }) as unknown,
            }),
        );
    });

    it('у главной записи разговора нет действующего разбора — ничего', async () => {
        const ai = makeAi({
            '41': [
                {
                    id: '30',
                    type: 'conversation-record',
                    status: 'done',
                    user_result: { mainTranscriptionId: 42, order: 1 },
                },
            ],
        });
        await expect(
            markTranscriptReplaced(ai as never, '41', NOW, logger()),
        ).resolves.toBeNull();
        expect(ai.update).not.toHaveBeenCalled();
    });

    it('сбой записи метки не бросается — предупреждение в журнал', async () => {
        const ai = makeAi({ '42': [ANALYSIS] });
        ai.update.mockRejectedValueOnce(new Error('база недоступна'));
        const log = logger();
        await expect(
            markTranscriptReplaced(ai as never, '42', NOW, log),
        ).resolves.toBeNull();
        expect(log.warn).toHaveBeenCalledWith(
            expect.stringContaining('база недоступна'),
        );
    });
});

describe('settleRetranscribedAnalysis', () => {
    const records = (): Record<string, Rec[]> => ({
        '42': [{ id: '10', type: 'call-classify', status: 'done' }, ANALYSIS],
    });

    it('обычный режим — классификация и разбор получают superseded, метки нет', async () => {
        const ai = makeAi(records());
        await settleRetranscribedAnalysis(ai as never, '42', {
            textOnly: false,
            now: NOW,
            logger: logger(),
        });
        expect(ai.update).toHaveBeenCalledWith('10', { status: 'superseded' });
        expect(ai.update).toHaveBeenCalledWith('20', { status: 'superseded' });
        expect(ai.update).toHaveBeenCalledTimes(2);
    });

    it('«только расшифровка» — ничего не замещено, только метка', async () => {
        const ai = makeAi(records());
        await settleRetranscribedAnalysis(ai as never, '42', {
            textOnly: true,
            now: NOW,
            logger: logger(),
        });
        expect(ai.update).toHaveBeenCalledTimes(1);
        expect(ai.update).not.toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ status: 'superseded' }),
        );
    });
});

describe('isTextOnlyRetranscribe и строка журнала', () => {
    it('режим — только вместе с повторным распознаванием', () => {
        expect(
            isTextOnlyRetranscribe({ retranscribe: true, textOnly: true }),
        ).toBe(true);
        expect(isTextOnlyRetranscribe({ retranscribe: true })).toBe(false);
        expect(isTextOnlyRetranscribe({ textOnly: true })).toBe(false);
    });

    it('строка журнала по-русски, с подсказкой про переразбор по списку', () => {
        expect(textOnlyRetranscribeNote('42')).toBe(
            'Строка 42: расшифровка заменена, разбор не запускался — обновите переразбором по списку',
        );
    });
});
