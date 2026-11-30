import {
    RETRANSCRIBE_SUPERSEDED_TYPES,
    supersedeAnalysisRecords,
} from '../use-cases/call-retranscribe-supersede.util';

const makeAi = (records: { id: string; type: string; status: string }[]) => ({
    findByTranscriptionIds: jest.fn().mockResolvedValue(records),
    update: jest.fn().mockResolvedValue({}),
});

describe('supersedeAnalysisRecords', () => {
    it('замещаются только классификация и глубокий разбор', () => {
        expect([...RETRANSCRIBE_SUPERSEDED_TYPES]).toEqual([
            'call-classify',
            'agent-analysis',
        ]);
    });

    it('действующие записи получают superseded, остальные не трогаются', async () => {
        const ai = makeAi([
            { id: '1', type: 'call-classify', status: 'done' },
            { id: '2', type: 'agent-analysis', status: 'done' },
            { id: '3', type: 'agent-analysis', status: 'superseded' },
            { id: '4', type: 'call-resume', status: 'done' },
            { id: '5', type: 'agent-analysis-retest', status: 'done' },
        ]);
        await expect(supersedeAnalysisRecords(ai as never, '42')).resolves.toBe(
            2,
        );
        expect(ai.findByTranscriptionIds).toHaveBeenCalledWith(['42']);
        expect(ai.update.mock.calls).toEqual([
            ['1', { status: 'superseded' }],
            ['2', { status: 'superseded' }],
        ]);
    });

    it('записей нет — ноль, обновлений нет', async () => {
        const ai = makeAi([]);
        await expect(supersedeAnalysisRecords(ai as never, '42')).resolves.toBe(
            0,
        );
        expect(ai.update).not.toHaveBeenCalled();
    });

    it('сбой обновления пробрасывается: новый разбор не должен лечь рядом со старым молча', async () => {
        const ai = makeAi([{ id: '1', type: 'call-classify', status: 'done' }]);
        ai.update.mockRejectedValue(new Error('db down'));
        await expect(
            supersedeAnalysisRecords(ai as never, '42'),
        ).rejects.toThrow('db down');
    });
});
