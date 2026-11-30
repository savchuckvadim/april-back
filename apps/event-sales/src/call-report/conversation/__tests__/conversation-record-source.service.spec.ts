import { ConversationRecordSourceService } from '../conversation-record-source.service';
import { fakeStore } from './conversation-source.fixture';
import { quoteRows, restoredConversation } from './conversation-rerun.fixture';

/**
 * Разговор по записи `ais` разбора (дописывание карточек): блока нет — null
 * без обращений к базе; блок есть — строка главной записи и восстановление.
 */

const rows = quoteRows();
const restored = restoredConversation();

function makeService() {
    const { store, findPipelineById } = fakeStore(rows);
    const source = { restore: jest.fn().mockResolvedValue(restored.source) };
    const service = new ConversationRecordSourceService(
        store as never,
        source as never,
    );

    return { service, findPipelineById, source };
}

describe('ConversationRecordSourceService.forAnalysis', () => {
    it('у разбора есть блок: читается строка главной записи, источник — по составу', async () => {
        const { service, findPipelineById, source } = makeService();

        const result = await service.forAnalysis({
            transcription_id: '2',
            user_result: { conversation: restored.block },
        });

        expect(findPipelineById).toHaveBeenCalledWith('2');
        expect(source.restore).toHaveBeenCalledWith(rows[1], restored.block);
        expect(result).toEqual({
            block: restored.block,
            source: restored.source,
        });
    });

    it('блока нет (одиночная запись): null и ни одного обращения к базе', async () => {
        const { service, findPipelineById, source } = makeService();

        const result = await service.forAnalysis({
            transcription_id: '2',
            user_result: { callType: 'cold' },
        });

        expect(result).toBeNull();
        expect(findPipelineById).not.toHaveBeenCalled();
        expect(source.restore).not.toHaveBeenCalled();
    });

    it('у записи ais нет номера расшифровки — null', async () => {
        const { service, findPipelineById } = makeService();

        const result = await service.forAnalysis({
            transcription_id: null,
            user_result: { conversation: restored.block },
        });

        expect(result).toBeNull();
        expect(findPipelineById).not.toHaveBeenCalled();
    });
});
