import type { CabinetContext } from '@lib/cabinet';

export const DOMAIN = 'client.bitrix24.ru';
export const PORTAL_ID = 12;

/** Владелец портала, прошедший гард кабинета. */
export const OWNER_CTX: CabinetContext = {
    subject: { kind: 'account', userId: 17n, login: 'owner@company.ru' },
    portal: {
        id: BigInt(PORTAL_ID),
        domain: DOMAIN,
        memberId: 'member-1',
        clientId: null,
        approvalStatus: null,
    },
    level: 'owner',
    membership: { id: 'm-1', userId: 17n, role: 'owner', bitrixUserId: null },
};

const document = (fileName: string, source: string) => ({
    fileName,
    kind: 'call-classify',
    source,
    absolutePath: `/${source}`,
});

/** База знаний: один общий документ и один документ портала DOMAIN. */
export const makeKnowledge = () => ({
    knowledgeStorage: {
        listDocuments: jest.fn((domain: string | undefined) =>
            Promise.resolve([
                domain === undefined
                    ? document('shared.md', 'shared')
                    : document('mine.md', DOMAIN),
            ]),
        ),
        findDocument: jest.fn().mockResolvedValue(document('mine.md', DOMAIN)),
        saveTextDocument: jest
            .fn()
            .mockResolvedValue(document('mine.md', DOMAIN)),
        deleteDocument: jest.fn().mockResolvedValue(undefined),
    },
    knowledgeContent: {
        readDocument: jest.fn().mockResolvedValue({
            fileName: 'mine.md',
            kind: 'call-classify',
            source: DOMAIN,
            text: 'мой текст',
        }),
    },
    callTypeRegistry: {
        resolve: jest.fn().mockResolvedValue({
            codes: ['cold'],
            types: {
                cold: {
                    code: 'cold',
                    title: 'Холодный звонок',
                    focus: 'Выход на ЛПР',
                    knowledgeKind: 'call-analysis-cold',
                },
            },
            source: 'builtin',
        }),
        invalidate: jest.fn(),
    },
});
