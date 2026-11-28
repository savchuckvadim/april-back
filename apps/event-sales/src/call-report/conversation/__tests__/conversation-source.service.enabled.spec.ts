import {
    MODE_ON,
    makeConversationService,
    spyOnServiceLog,
} from './conversation-source.fixture';

/** ConversationSourceService.isEnabled: тот же режим, что читает resolve, одним чтением настроек. */
describe('ConversationSourceService.isEnabled', () => {
    beforeEach(() => spyOnServiceLog());
    afterEach(() => jest.restoreAllMocks());

    it('режим по умолчанию — выключен', async () => {
        const { service } = makeConversationService();

        await expect(service.isEnabled()).resolves.toBe(false);
    });

    it('режим включён в настройках — true', async () => {
        const { service } = makeConversationService({ settings: MODE_ON });

        await expect(service.isEnabled()).resolves.toBe(true);
    });

    it('режим явно выключен — false', async () => {
        const { service } = makeConversationService({
            settings: { CALL_CONVERSATION_MODE: 'off' },
        });

        await expect(service.isEnabled()).resolves.toBe(false);
    });

    it('настройки не прочитались — выключен (значения по умолчанию), без исключения', async () => {
        const { service } = makeConversationService({ readerFails: true });

        await expect(service.isEnabled()).resolves.toBe(false);
    });

    it('читает настройки один раз и не обращается к хранилищу расшифровок', async () => {
        const {
            service,
            reader,
            findPipelineById,
            findConversationCandidates,
        } = makeConversationService({ settings: MODE_ON });

        await service.isEnabled();

        expect(reader.getMany).toHaveBeenCalledTimes(1);
        expect(findPipelineById).not.toHaveBeenCalled();
        expect(findConversationCandidates).not.toHaveBeenCalled();
    });
});
