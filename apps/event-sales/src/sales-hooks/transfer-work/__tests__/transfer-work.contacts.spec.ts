import { ITEM, makeCtx, portal } from './transfer-work.harness';

describe('TransferWorkUseCase — контакты клиента', () => {
    /*
     * Решение владельца 17.09.2026: при передаче новый ответственный
     * ставится везде, в том числе на контактах сделки и компании.
     */
    it('контакты основной сделки и компании получают нового ответственного', async () => {
        const { ctx, contactUpdates, useCase } = makeCtx([
            { CONTACT_ID: '301' },
            { CONTACT_ID: '302' },
        ]);

        await useCase.execute(ctx as never, [ITEM]);

        expect(contactUpdates).toEqual([
            { id: 301, fields: { ASSIGNED_BY_ID: '8' } },
            { id: 302, fields: { ASSIGNED_BY_ID: '8' } },
        ]);
    });

    /*
     * Чтение тоже идёт batch'ем: отправь его после записи — оно увезёт
     * накопленные команды мимо буфера.
     */
    it('накопленное отправляется до чтения, контакты читаются до записи', async () => {
        const { ctx, events, useCase } = makeCtx([{ CONTACT_ID: '301' }]);

        await useCase.execute(ctx as never, [ITEM]);

        expect(events[0]).toBe('flush');
        const lastRead = events.lastIndexOf('read');
        const firstWrite = events.findIndex(event => event.endsWith('.update'));
        expect(lastRead).toBeLessThan(firstWrite);
    });

    /*
     * Резолвер имён сам шлёт batch: до чтений он увёз бы их команды, после
     * первой записи — закоммиченные группы буфера. Место одно — между.
     */
    it('имена резолвятся после всех чтений и до первой записи', async () => {
        const { ctx, events, useCase } = makeCtx([{ CONTACT_ID: '301' }]);

        await useCase.execute(ctx as never, [ITEM]);

        const names = events.indexOf('names');
        const firstWrite = events.findIndex(event => event.endsWith('.update'));
        expect(names).toBeGreaterThan(events.lastIndexOf('read'));
        expect(names).toBeLessThan(firstWrite);
    });

    it('больше десяти контактов — переезжают все, остальные своими группами', async () => {
        const many = Array.from({ length: 12 }, (_, i) => ({
            CONTACT_ID: String(400 + i),
        }));
        const { ctx, contactUpdates, useCase } = makeCtx(many);

        const result = await useCase.execute(ctx as never, [ITEM]);

        // 12 контактов сделки + контакт компании 302.
        expect(contactUpdates).toHaveLength(13);
        expect(result.warnings.join(' ')).not.toContain('первых');
    });

    /*
     * 25.10.2026: «Менеджер по продажам Гарант» идёт за ответственным —
     * у сделок и компании, как уже было у лидов.
     */
    it('сделке и компании — новый ответственный и менеджер по продажам', async () => {
        const withManagerOp = {
            ...portal,
            getEntityFieldByCode: (_entity: string, code: string) =>
                code === 'manager_op'
                    ? { bitrixId: 'UF_CRM_MANAGER_OP' }
                    : undefined,
        } as unknown as typeof portal;
        const { ctx, dealUpdates, companyUpdates, useCase } = makeCtx(
            [{ CONTACT_ID: '301' }],
            { portal: withManagerOp },
        );

        await useCase.execute(ctx as never, [ITEM]);

        expect(dealUpdates[0]?.fields).toMatchObject({
            ASSIGNED_BY_ID: '8',
            UF_CRM_MANAGER_OP: 8,
        });
        expect(companyUpdates[0]?.fields).toEqual({
            ASSIGNED_BY_ID: '8',
            UF_CRM_MANAGER_OP: 8,
        });
    });
});
