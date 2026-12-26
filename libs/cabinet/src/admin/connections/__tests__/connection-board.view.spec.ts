import { CONNECTION_FLOW_STEPS } from '../../connection-flow/connection-flow.constants';
import {
    ConnectionFlowSources,
    toConnectionFlowFacts,
} from '../../connection-flow/connection-flow-facts.builder';
import { connectionFlowSteps } from '../../connection-flow/connection-flow.steps';
import {
    connectedPortal,
    DAY,
    freshPortal,
    invitedOwner,
    member,
    portalRow,
    widgetCatalog,
} from '../../connection-flow/__tests__/connection-flow.fixture';
import {
    compareBoardPortals,
    ConnectionBoardPortal,
    toBoardClient,
    toBoardPortal,
} from '../connection-board.view';

const factsOf = async (sources: ConnectionFlowSources) =>
    toConnectionFlowFacts(sources, await widgetCatalog().catalog());

describe('строка доски подключений', () => {
    it('все шаги сделаны — продолжать нечего', async () => {
        const row = toBoardPortal(await factsOf(connectedPortal()));

        expect(row).toMatchObject({
            portalId: 12,
            domain: 'company.bitrix24.ru',
            client: { id: 5, name: 'ООО Ромашка' },
            origin: 'self_installed',
            approval: 'approved',
            doneCount: 8,
            totalCount: 8,
            nextStep: null,
            updatedAt: DAY.toISOString(),
        });
        expect(row.steps.map(step => step.code)).toEqual([
            ...CONNECTION_FLOW_STEPS,
        ]);
        expect(Object.keys(row.steps[0]).sort()).toEqual([
            'code',
            'status',
            'waiting',
        ]);
    });

    it('следующий шаг — первый несделанный, с подсказкой из мастера', async () => {
        const facts = await factsOf(connectedPortal({ nestKey: null }));
        const row = toBoardPortal(facts);
        const webhook = connectionFlowSteps(facts).find(
            step => step.code === 'webhook',
        );

        expect(row.doneCount).toBe(7);
        expect(row.nextStep).toEqual({
            code: 'webhook',
            title: 'Вебхук портала',
            hint: webhook?.hint,
        });
    });

    it('ждём клиента — продолжать со следующего несделанного шага', async () => {
        const row = toBoardPortal(
            await factsOf(
                connectedPortal({ members: [invitedOwner()], nestKey: null }),
            ),
        );

        expect(row.steps.find(step => step.code === 'owner')).toEqual({
            code: 'owner',
            status: 'warn',
            waiting: true,
        });
        expect(row.steps.filter(step => step.waiting)).toHaveLength(1);
        // Ждущий шаг не сделан, просто продолжают не с него.
        expect(row.doneCount).toBe(6);
        expect(row.nextStep?.code).toBe('webhook');
    });

    it('осталось только дождаться клиента — следующий шаг тот, где ждём', async () => {
        const row = toBoardPortal(
            await factsOf(connectedPortal({ members: [invitedOwner()] })),
        );

        expect(row.doneCount).toBe(7);
        expect(row.nextStep).toMatchObject({
            code: 'owner',
            title: 'Владелец кабинета',
        });
    });

    it('необязательный шаг «Сотрудники» не держит портал среди незаконченных', async () => {
        const row = toBoardPortal(
            await factsOf(connectedPortal({ members: [member('owner')] })),
        );

        expect(row.steps.find(step => step.code === 'employees')?.status).toBe(
            'todo',
        );
        expect(row).toMatchObject({
            doneCount: 8,
            totalCount: 8,
            nextStep: null,
        });
    });

    it('новый портал начинается с клиента; дата изменения может быть неизвестна', async () => {
        const row = toBoardPortal(
            await factsOf(freshPortal({ updated_at: null })),
        );
        expect(row.doneCount).toBe(0);
        expect(row.nextStep?.code).toBe('client');
        expect(row.updatedAt).toBeNull();
    });

    it('клиент без портала', () => {
        expect(
            toBoardClient({
                id: 6n,
                name: 'Альфа',
                email: null,
                created_at: DAY,
            }),
        ).toEqual({
            clientId: 6,
            name: 'Альфа',
            email: null,
            createdAt: DAY.toISOString(),
        });
    });
});

describe('порядок доски', () => {
    let base: ConnectionBoardPortal;

    beforeAll(async () => {
        base = toBoardPortal(
            await factsOf(connectedPortal({ portal: portalRow() })),
        );
    });

    const sorted = (rows: Partial<ConnectionBoardPortal>[]) =>
        rows
            .map(row => ({ ...base, ...row }))
            .sort(compareBoardPortals)
            .map(row => row.domain);

    it('сначала ждущие одобрения, затем где сделано меньше, затем по домену', () => {
        expect(
            sorted([
                { domain: 'b.bitrix24.ru', doneCount: 2 },
                { domain: 'c.bitrix24.ru', doneCount: 1 },
                { domain: 'a.bitrix24.ru', doneCount: 2 },
                {
                    domain: 'z.bitrix24.ru',
                    doneCount: 8,
                    approval: 'pending',
                },
            ]),
        ).toEqual([
            'z.bitrix24.ru',
            'c.bitrix24.ru',
            'a.bitrix24.ru',
            'b.bitrix24.ru',
        ]);
    });

    it('портал без домена — последним среди равных', () => {
        expect(
            sorted([
                { domain: null, doneCount: 3 },
                { domain: 'a.bitrix24.ru', doneCount: 3 },
                { domain: null, doneCount: 3 },
            ]),
        ).toEqual(['a.bitrix24.ru', null, null]);
    });
});
