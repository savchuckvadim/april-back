import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { CabinetContext } from '@lib/cabinet';
import { AiSettingsService } from '../services/ai-settings.service';
import { DOMAIN, makeKnowledge, OWNER_CTX } from './ai-settings.fixture';

const makeDeps = () => {
    const portals = { myPortals: jest.fn().mockResolvedValue([]) };
    const knowledge = makeKnowledge();
    const service = new AiSettingsService(
        portals as never,
        knowledge.knowledgeStorage as never,
        knowledge.knowledgeContent as never,
        knowledge.callTypeRegistry as never,
    );
    return { service, portals, ...knowledge };
};

/** Все операции с материалами портала. */
const operations = (
    service: AiSettingsService,
    ctx: CabinetContext,
): Promise<unknown>[] => [
    service.listDocuments(ctx, 'call-classify'),
    service.readDocument(ctx, 'call-classify', 'mine.md'),
    service.upsertDocument(ctx, {
        kind: 'call-classify',
        fileName: 'mine.md',
        content: 'текст',
    }),
    service.deleteDocument(ctx, 'call-classify', 'mine.md'),
    service.getCallTypes(ctx),
];

const expectAllRejected = async (
    results: Promise<unknown>[],
    error: typeof ForbiddenException | typeof BadRequestException,
): Promise<void> => {
    for (const result of await Promise.allSettled(results)) {
        expect(result).toMatchObject({
            status: 'rejected',
            reason: expect.any(error) as unknown,
        });
    }
};

describe('AiSettingsService', () => {
    afterEach(() => jest.clearAllMocks());

    it('мои порталы: только с ролью владельца и с доменом', async () => {
        const { service, portals } = makeDeps();
        portals.myPortals.mockResolvedValue([
            { portalId: 12, domain: DOMAIN, role: 'owner' },
            { portalId: 13, domain: 'member.bitrix24.ru', role: 'member' },
            { portalId: 14, domain: 'director.bitrix24.ru', role: 'director' },
            { portalId: 15, domain: null, role: 'owner' },
            { portalId: 16, domain: 'frame.bitrix24.ru', role: null },
        ]);

        await expect(service.getPortals(OWNER_CTX)).resolves.toEqual([
            { id: 12, domain: DOMAIN },
        ]);
        expect(portals.myPortals).toHaveBeenCalledWith(OWNER_CTX);
    });

    it('портала в контексте нет — 403 на любой операции', async () => {
        const { service, knowledgeStorage } = makeDeps();

        await expectAllRejected(
            operations(service, { ...OWNER_CTX, portal: null }),
            ForbiddenException,
        );
        expect(knowledgeStorage.saveTextDocument).not.toHaveBeenCalled();
        expect(knowledgeStorage.deleteDocument).not.toHaveBeenCalled();
    });

    it('у портала нет домена — 400 на любой операции', async () => {
        const { service, knowledgeStorage } = makeDeps();
        const portal = OWNER_CTX.portal && {
            ...OWNER_CTX.portal,
            domain: null,
        };

        await expectAllRejected(
            operations(service, { ...OWNER_CTX, portal }),
            BadRequestException,
        );
        expect(knowledgeStorage.saveTextDocument).not.toHaveBeenCalled();
        expect(knowledgeStorage.deleteDocument).not.toHaveBeenCalled();
    });

    it('список: клиентские документы editable, общие — только чтение', async () => {
        const { service } = makeDeps();
        const documents = await service.listDocuments(
            OWNER_CTX,
            'call-classify',
        );
        expect(documents).toEqual([
            expect.objectContaining({ fileName: 'mine.md', editable: true }),
            expect.objectContaining({ fileName: 'shared.md', editable: false }),
        ]);
    });

    it('сохранение пишет в клиентскую базу портала из контекста', async () => {
        const { service, knowledgeStorage } = makeDeps();
        await service.upsertDocument(OWNER_CTX, {
            kind: 'call-classify',
            fileName: 'mine.md',
            content: 'текст',
        });
        expect(knowledgeStorage.saveTextDocument).toHaveBeenCalledWith(
            'call-classify',
            'mine.md',
            'текст',
            DOMAIN,
        );
    });

    it('раздел, который ведёт April, клиент не правит — 403', async () => {
        const { service, knowledgeStorage } = makeDeps();
        await expect(
            service.upsertDocument(OWNER_CTX, {
                kind: 'call-etalon',
                fileName: 'a.md',
                content: 'x',
            }),
        ).rejects.toThrow('ведёт April');
        expect(knowledgeStorage.saveTextDocument).not.toHaveBeenCalled();
    });

    it('правка call-type-registry сбрасывает кэш реестра типов', async () => {
        const { service, callTypeRegistry } = makeDeps();
        await service.upsertDocument(OWNER_CTX, {
            kind: 'call-type-registry',
            fileName: 'types.json',
            content: '{"types":[]}',
        });
        expect(callTypeRegistry.invalidate).toHaveBeenCalledWith(DOMAIN);
    });

    it('удаление — строго из клиентской базы портала', async () => {
        const { service, knowledgeStorage } = makeDeps();
        await service.deleteDocument(OWNER_CTX, 'call-classify', 'mine.md');
        expect(knowledgeStorage.deleteDocument).toHaveBeenCalledWith(
            DOMAIN,
            'call-classify',
            'mine.md',
        );
    });
});
