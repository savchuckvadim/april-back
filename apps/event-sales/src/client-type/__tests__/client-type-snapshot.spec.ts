import { clientTypeSnapshot } from '../lib/client-type-snapshot';

/**
 * Снимок «Типа клиента» для записи KPI: компания → сделка → лид, только по
 * коду варианта (id вариантов у сущностей разные), без обращений в Битрикс.
 */
describe('clientTypeSnapshot', () => {
    const fieldOf = (entity: string, offset: number) => ({
        bitrixId: `CT_${entity.toUpperCase()}`,
        items: [
            { code: 'state', bitrixId: 1 + offset },
            { code: 'commerc', bitrixId: 2 + offset },
            // Чужой код варианта в справочнике не считается типом.
            { code: 'unknown', bitrixId: 3 + offset },
        ],
    });
    const portal = (missing: string[] = []) =>
        ({
            getEntityFieldByCode: (entity: string) =>
                missing.includes(entity)
                    ? undefined
                    : fieldOf(entity, entity === 'company' ? 100 : 0),
            getFieldBitrixId: (field: { bitrixId: string }) =>
                `UF_CRM_${field.bitrixId}`,
        }) as never;

    it('компания: id варианта компании, а не сделки', () => {
        expect(
            clientTypeSnapshot(portal(), {
                company: { UF_CRM_CT_COMPANY: 102 },
                deal: { UF_CRM_CT_DEAL: '1' },
                lead: null,
            }),
        ).toBe('commerc');
    });

    it('компании нет — сделка; сделки нет — лид', () => {
        expect(
            clientTypeSnapshot(portal(), {
                company: null,
                deal: { UF_CRM_CT_DEAL: '1' },
                lead: { UF_CRM_CT_LEAD: '2' },
            }),
        ).toBe('state');
        expect(
            clientTypeSnapshot(portal(), {
                company: null,
                deal: null,
                lead: { UF_CRM_CT_LEAD: '2' },
            }),
        ).toBe('commerc');
    });

    it('поля нет на портале у компании — следующая сущность', () => {
        expect(
            clientTypeSnapshot(portal(['company']), {
                company: { UF_CRM_CT_COMPANY: '101' },
                deal: { UF_CRM_CT_DEAL: '2' },
                lead: null,
            }),
        ).toBe('commerc');
    });

    it('пусто и неизвестный вариант — null', () => {
        expect(
            clientTypeSnapshot(portal(), {
                company: { UF_CRM_CT_COMPANY: '' },
                deal: { UF_CRM_CT_DEAL: '3' },
                lead: null,
            }),
        ).toBeNull();
    });
});
