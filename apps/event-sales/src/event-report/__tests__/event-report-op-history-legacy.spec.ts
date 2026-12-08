import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { EventReportContext } from '../services/context/event-report.context';
import { EventReportEntityFieldsModel } from '../services/entity/event-report-entity-fields.model';
import { toBatchSafeText } from '@lib/bitrix/consts/batch.consts';

/**
 * «ОП Текущая история работы» (op_history) при включённом старом формате
 * (`with_op_history_legacy`, gsirk): только у клиента, запись в конец,
 * «дата (автор) - комментарий». Выключено — новый формат, как раньше.
 */
const NOW = new Date('2026-12-08T09:51:00.000Z'); // 17:51 по Иркутску

const FIELDS: Record<string, { bitrixId: string }> = {
    op_history: { bitrixId: 'OP_HISTORY' },
};

const portal = {
    getTimezone: () => 'Asia/Irkutsk',
    getPortal: () => ({ domain: 'gsirk.bitrix24.ru' }),
    getEntityFieldByCode: (_entity: string, code: string) => FIELDS[code],
    getFieldItemByCode: () => undefined,
    getDealCategoryByCode: () => undefined,
} as unknown as PortalModel;

const PREVIOUS = '13.06.2025 (Вадим Савчук) - фыв';

const makeCtx = (
    report: Record<string, unknown>,
    init: Record<string, unknown> = {},
): EventReportContext =>
    new EventReportContext(
        {
            domain: 'gsirk.bitrix24.ru',
            report: {
                resultStatus: 'result',
                description: 'Недозвон - трубку не берут\nМария',
                workStatus: { current: { code: 'inJob' } },
                ...report,
            },
            plan: { isPlanned: false, isActive: false },
            currentTask: { id: 1, eventType: 'warm', name: 'Звонок' },
        } as never,
        portal as never,
        {
            entityType: 'company',
            entityId: 70901,
            company: { ID: '70901', UF_CRM_OP_HISTORY: PREVIOUS },
            lead: null,
            currentBaseDeal: null,
            currentPresDeal: null,
            ...init,
        } as never,
        NOW,
    );

const historyOf = (
    ctx: EventReportContext,
    entityType: 'company' | 'lead' | 'deal',
): unknown =>
    new EventReportEntityFieldsModel(
        portal,
        ctx,
        entityType,
        entityType === 'deal'
            ? ({
                  deal: { ID: '286609', UF_CRM_OP_HISTORY: 'сделка' },
                  role: 'base',
              } as never)
            : null,
    ).toFields()['UF_CRM_OP_HISTORY'];

describe('«ОП Текущая история работы» в старом формате', () => {
    it('компания: запись «дата (автор) - комментарий» дописана в конец', () => {
        const ctx = makeCtx({});
        ctx.setOpHistoryLegacyAuthor('Алексей Шаматов');
        expect(historyOf(ctx, 'company')).toBe(
            toBatchSafeText(
                `${PREVIOUS}  |  08.12.2026 (Алексей Шаматов) - Недозвон - трубку не берут\nМария`,
            ),
        );
    });

    it('отказ — с пометками резюме', () => {
        const ctx = makeCtx({
            description: 'Отказ от демо',
            workStatus: { current: { code: 'fail' } },
        });
        ctx.setOpHistoryLegacyAuthor('Алексей Шаматов');
        expect(historyOf(ctx, 'company')).toBe(
            `${PREVIOUS}  |  08.12.2026 __ РЕЗЮМЕ __  (Алексей Шаматов) - Отказ от демо _________    `,
        );
    });

    it('сделка поле не получает', () => {
        const ctx = makeCtx({});
        ctx.setOpHistoryLegacyAuthor('Алексей Шаматов');
        expect(historyOf(ctx, 'deal')).toBeUndefined();
    });

    it('лид получает запись, только если компании нет', () => {
        const withCompany = makeCtx({});
        withCompany.setOpHistoryLegacyAuthor('Алексей Шаматов');
        expect(historyOf(withCompany, 'lead')).toBeUndefined();

        const leadOnly = makeCtx(
            {},
            {
                entityType: 'lead',
                company: null,
                lead: { ID: '5', UF_CRM_OP_HISTORY: '' },
            },
        );
        leadOnly.setOpHistoryLegacyAuthor('Алексей Шаматов');
        expect(historyOf(leadOnly, 'lead')).toBe(
            toBatchSafeText(
                '08.12.2026 (Алексей Шаматов) - Недозвон - трубку не берут\nМария',
            ),
        );
    });

    it('выключено — новый формат: новая запись впереди старой', () => {
        const value = historyOf(makeCtx({}), 'company');
        expect(typeof value).toBe('string');
        expect(String(value).endsWith(` | ${PREVIOUS}`)).toBe(true);
        expect(String(value)).not.toContain('(Алексей Шаматов)');
    });
});
