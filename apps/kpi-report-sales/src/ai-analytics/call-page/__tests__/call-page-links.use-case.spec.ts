import type { RequesterAccess } from '../../domain/access/perimeter.util';
import { CALL_PAGE_LINKS_MAX } from '../call-page.const';
import { CallPageLinksUseCase } from '../call-page-links.use-case';

const DOMAIN = 'gsr.bitrix24.ru';
const REQUESTER = '10';

/** Руководитель отдела: видит менеджеров 317 и 318. */
const HEAD: RequesterAccess = { role: 'op', visibleManagerIds: ['317', '318'] };
/** Видит всех. */
const CUP: RequesterAccess = { role: 'cup', visibleManagerIds: null };
/** Суперпользователь вендора. */
const SUPER: RequesterAccess = {
    role: 'cup',
    visibleManagerIds: null,
    isSuperUser: true,
};
/** Менеджер с самопросмотром: видит только свои звонки. */
const MANAGER: RequesterAccess = {
    role: 'manager',
    visibleManagerIds: ['317'],
};

/** Расшифровки портала: номер → менеджер. Чужого портала здесь нет. */
const ROWS: Record<string, string | null> = {
    '10245': '317',
    '10301': '318',
    '10302': '999',
    '10303': null,
};

const makeDeps = () => {
    const transcriptions = {
        findLiteByIds: jest.fn((_domain: string, ids: readonly string[]) =>
            Promise.resolve(
                ids
                    .filter(id => id in ROWS)
                    .map(id => ({ id, domain: DOMAIN, userId: ROWS[id] })),
            ),
        ),
    };
    const links = {
        urlsFor: jest.fn((_domain: string, ids: readonly string[]) =>
            Promise.resolve(
                new Map(ids.map(id => [id, `https://site/call/token-${id}`])),
            ),
        ),
    };
    const leads = {
        urlsFor: jest.fn(
            (
                _domain: string,
                ids: readonly string[],
                viewer: { userId: string; role: string },
            ) =>
                Promise.resolve(
                    new Map(
                        ids.map(id => [
                            id,
                            `https://site/call/token-${id}/lead/${viewer.role}-${viewer.userId}`,
                        ]),
                    ),
                ),
        ),
    };
    const useCase = new CallPageLinksUseCase(
        transcriptions as never,
        links as never,
        leads as never,
    );
    return { useCase, transcriptions, links, leads };
};

describe('CallPageLinksUseCase: периметр', () => {
    it('ссылки выдаются только на звонки менеджеров из периметра — в порядке запроса', async () => {
        const { useCase, links } = makeDeps();

        const result = await useCase.execute(
            DOMAIN,
            ['10301', '10302', '10245', '10303'],
            MANAGER,
            REQUESTER,
        );

        expect(result).toEqual([
            { transcriptionId: '10245', url: 'https://site/call/token-10245' },
        ]);
        // Чужому менеджеру и звонку без менеджера ссылка даже не строится.
        expect(links.urlsFor).toHaveBeenCalledWith(DOMAIN, ['10245']);
    });

    it('тот, кто видит всех, получает и звонок без менеджера', async () => {
        const { useCase } = makeDeps();

        const result = await useCase.execute(
            DOMAIN,
            ['10302', '10303'],
            CUP,
            REQUESTER,
        );

        expect(result.map(item => item.transcriptionId)).toEqual([
            '10302',
            '10303',
        ]);
    });

    it('номер чужого портала или несуществующий молча пропускается', async () => {
        const { useCase, transcriptions } = makeDeps();

        const result = await useCase.execute(
            DOMAIN,
            ['555555', '10245'],
            CUP,
            REQUESTER,
        );

        expect(result.map(item => item.transcriptionId)).toEqual(['10245']);
        expect(transcriptions.findLiteByIds).toHaveBeenCalledWith(DOMAIN, [
            '555555',
            '10245',
        ]);
    });

    it('повторы в запросе схлопываются, лишнее сверх предела не читается', async () => {
        const { useCase, transcriptions } = makeDeps();
        const many = Array.from({ length: CALL_PAGE_LINKS_MAX + 20 }, (_, i) =>
            String(20000 + i),
        );

        await useCase.execute(
            DOMAIN,
            ['10245', '10245', ...many],
            CUP,
            REQUESTER,
        );

        const asked = (
            transcriptions.findLiteByIds.mock.calls[0] as unknown[]
        )[1] as string[];
        expect(asked).toHaveLength(CALL_PAGE_LINKS_MAX);
        expect(asked.filter(id => id === '10245')).toHaveLength(1);
    });

    it('никто из периметра не подошёл — ссылки не строятся вовсе', async () => {
        const { useCase, links, leads } = makeDeps();

        await expect(
            useCase.execute(DOMAIN, ['10302'], HEAD, REQUESTER),
        ).resolves.toEqual([]);
        await expect(
            useCase.execute(DOMAIN, [], HEAD, REQUESTER),
        ).resolves.toEqual([]);
        expect(links.urlsFor).not.toHaveBeenCalled();
        expect(leads.urlsFor).not.toHaveBeenCalled();
    });
});

describe('CallPageLinksUseCase: личные ссылки руководителю', () => {
    it('руководителю — личные ссылки с ролью leader, обычные не выпускаются', async () => {
        const { useCase, links, leads } = makeDeps();

        const result = await useCase.execute(
            DOMAIN,
            ['10301', '10302', '10245'],
            HEAD,
            REQUESTER,
        );

        expect(result).toEqual([
            {
                transcriptionId: '10301',
                url: 'https://site/call/token-10301/lead/leader-10',
            },
            {
                transcriptionId: '10245',
                url: 'https://site/call/token-10245/lead/leader-10',
            },
        ]);
        expect(leads.urlsFor).toHaveBeenCalledWith(DOMAIN, ['10301', '10245'], {
            userId: REQUESTER,
            role: 'leader',
        });
        expect(links.urlsFor).not.toHaveBeenCalled();
    });

    it('суперпользователю — личные ссылки с ролью superuser', async () => {
        const { useCase } = makeDeps();

        const [item] = await useCase.execute(
            DOMAIN,
            ['10245'],
            SUPER,
            REQUESTER,
        );

        expect(item?.url).toBe(
            'https://site/call/token-10245/lead/superuser-10',
        );
    });

    it('менеджеру (самопросмотр) — обычные ссылки', async () => {
        const { useCase, leads } = makeDeps();

        const [item] = await useCase.execute(
            DOMAIN,
            ['10245'],
            MANAGER,
            REQUESTER,
        );

        expect(item?.url).toBe('https://site/call/token-10245');
        expect(leads.urlsFor).not.toHaveBeenCalled();
    });

    it('id пользователя не число — обычные ссылки и руководителю', async () => {
        const { useCase, leads, links } = makeDeps();

        await useCase.execute(DOMAIN, ['10245'], HEAD, 'abc');

        expect(leads.urlsFor).not.toHaveBeenCalled();
        expect(links.urlsFor).toHaveBeenCalledWith(DOMAIN, ['10245']);
    });
});
