import { CabinetPortalRepository } from '../../../persistence/cabinet-portal.repository';
import {
    connectedPortal,
    DAY,
    freshPortal,
    portalRow,
    readerOf,
} from '../../connection-flow/__tests__/connection-flow.fixture';
import { CabinetConnectionBoardService } from '../cabinet-connection-board.service';

describe('CabinetConnectionBoardService (доска подключений)', () => {
    it('все порталы в порядке доски и клиенты без портала', async () => {
        const { reader, calls } = readerOf([
            connectedPortal(),
            freshPortal({ id: 2n, domain: 'fresh.bitrix24.ru' }),
            connectedPortal({
                portal: portalRow({
                    id: 3n,
                    domain: 'waiting.bitrix24.ru',
                    approval_status: 'pending',
                }),
                install: null,
                members: [],
            }),
        ]);
        const portals = {
            listClientsWithoutPortal: jest.fn().mockResolvedValue([
                { id: 9n, name: 'Бета', email: 'b@b.ru', created_at: DAY },
                { id: 6n, name: 'Альфа', email: null, created_at: null },
            ]),
        };
        const service = new CabinetConnectionBoardService(
            reader,
            portals as unknown as CabinetPortalRepository,
        );

        const board = await service.board();

        expect(board.portals.map(row => row.domain)).toEqual([
            'waiting.bitrix24.ru',
            'fresh.bitrix24.ru',
            'company.bitrix24.ru',
        ]);
        expect(board.portals.every(row => row.totalCount === 8)).toBe(true);
        expect(board.clientsWithoutPortal).toEqual([
            {
                clientId: 9,
                name: 'Бета',
                email: 'b@b.ru',
                createdAt: DAY.toISOString(),
            },
            { clientId: 6, name: 'Альфа', email: null, createdAt: null },
        ]);
        // Доска читает сразу все порталы, без отбора по id.
        expect(calls.listConnectionPortals).toHaveBeenCalledWith(undefined);
    });

    it('пустая база — пустая доска', async () => {
        const service = new CabinetConnectionBoardService(readerOf([]).reader, {
            listClientsWithoutPortal: () => Promise.resolve([]),
        } as unknown as CabinetPortalRepository);

        expect(await service.board()).toEqual({
            portals: [],
            clientsWithoutPortal: [],
        });
    });
});
