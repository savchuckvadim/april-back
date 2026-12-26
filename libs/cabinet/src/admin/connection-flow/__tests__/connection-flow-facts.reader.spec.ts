import { ConnectionFlowSources } from '../connection-flow-facts.builder';
import {
    connectedPortal,
    freshPortal,
    installRow,
    member,
    portalRow,
    readerOf,
} from './connection-flow.fixture';

/** Портал со своей установкой и своим владельцем. */
const portalWorld = (id: bigint): ConnectionFlowSources =>
    connectedPortal({
        portal: portalRow({ id, domain: `p${id}.bitrix24.ru` }),
        install: installRow({ id: `install-${id}`, portal_id: id }),
        components: connectedPortal().components.map(item => ({
            ...item,
            marketplace_install_id: `install-${id}`,
        })),
        members: [
            member('owner', {
                portalId: id,
                user: {
                    ...member('owner').user,
                    id,
                    name: `Имя${id}`,
                    surname: 'Владелец',
                },
            }),
        ],
    });

describe('ConnectionFlowFactsReader', () => {
    it('число запросов одинаково для одного портала и для многих', async () => {
        const one = readerOf([portalWorld(1n)]);
        await one.reader.read();
        const many = readerOf(
            Array.from({ length: 40 }, (_, index) =>
                portalWorld(BigInt(index + 1)),
            ),
        );
        const facts = await many.reader.read();

        expect(facts).toHaveLength(40);
        for (const [name, call] of Object.entries(many.calls)) {
            expect([name, call.mock.calls.length]).toEqual([name, 1]);
        }
        for (const [name, call] of Object.entries(one.calls)) {
            expect([name, call.mock.calls.length]).toEqual([name, 1]);
        }
    });

    it('строки не путаются между порталами', async () => {
        const { reader } = readerOf([
            portalWorld(1n),
            freshPortal({ id: 2n, domain: 'fresh.bitrix24.ru' }),
            portalWorld(3n),
        ]);

        const [first, fresh, third] = await reader.read();

        expect(first.owner?.name).toBe('Владелец Имя1');
        expect(first.entities).toMatchObject({ status: 'installed' });
        expect(fresh.owner).toBeNull();
        expect(fresh.install.active).toBe(false);
        expect(fresh.webhook.set).toBe(false);
        expect(third.owner?.name).toBe('Владелец Имя3');
        expect(third.portal.portalId).toBe(3);
    });

    it('один портал — тот же путь со списком из одного id', async () => {
        const { reader, calls } = readerOf([portalWorld(1n), portalWorld(2n)]);

        const facts = await reader.read([2n]);

        expect(facts.map(item => item.portal.portalId)).toEqual([2]);
        expect(calls.listConnectionPortals).toHaveBeenCalledWith([2n]);
        expect(calls.listAppInstalls).toHaveBeenCalledWith([2n]);
    });

    it('порталов нет — остальные таблицы не читаются', async () => {
        const { reader, calls } = readerOf([]);

        expect(await reader.read()).toEqual([]);
        expect(calls.listAppInstalls).not.toHaveBeenCalled();
        expect(calls.summaries).not.toHaveBeenCalled();
    });
});
