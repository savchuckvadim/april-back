import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { EnumColdCallEntityType, EnumColdCallIsTmc } from '../dto/cold.dto';
import { buildColdSentMark } from '../lib/cold-sent-mark';
import { ColdTarget } from '../services/target/cold-target.types';

/**
 * Отметка «хук отправлен» на входной сущности: метка подстраховки, сброс
 * «ОП ХО с очищением?» и сброс `take` в «ОП ХО: клиент в работе» — по слепку
 * портала, а без него по канонному имени поля.
 */
const FIELDS: Record<string, string> = {
    op_xo_revive_sent_at: 'OP_XO_REVIVE_SENT_AT',
    op_xo_is_force: 'OP_XO_IS_FORCE',
    op_xo_busy_mode: 'OP_XO_BUSY_MODE',
};

const portal = (installed: string[] = Object.keys(FIELDS)) =>
    ({
        getEntityFieldByCode: (_entity: string, code: string) =>
            installed.includes(code) ? { bitrixId: FIELDS[code] } : undefined,
        getFieldBitrixId: (field: { bitrixId: string }) =>
            `UF_CRM_${field.bitrixId}`,
    }) as unknown as PortalModel;

const companyTarget = (row: Record<string, unknown>): ColdTarget => ({
    hookKey: 'h1',
    hook: {
        entityType: EnumColdCallEntityType.COMPANY,
        entityId: '7',
        isTmc: EnumColdCallIsTmc.N,
    },
    kind: 'company',
    company: row as never,
    companyId: 7,
    entryDeal: null,
    rootDealId: null,
});

const STAMP = '16.12.2026 18:00:00';

describe('buildColdSentMark', () => {
    it('метка, сброс «с очищением?» и take → пусто; команда и адресат — вход хука', () => {
        const mark = buildColdSentMark({
            PortalModel: portal(),
            target: companyTarget({ UF_CRM_OP_XO_BUSY_MODE: 'take' }),
            stamp: STAMP,
        });
        expect(mark).toEqual({
            cmd: 'xo2_sent_h1',
            entityType: 'company',
            entityId: 7,
            fields: {
                UF_CRM_OP_XO_REVIVE_SENT_AT: STAMP,
                UF_CRM_OP_XO_IS_FORCE: '0',
                UF_CRM_OP_XO_BUSY_MODE: '',
            },
        });
    });

    it.each(['skip', 'assign', '', undefined])(
        'в поле «%s» — поле режима не трогаем',
        value => {
            const mark = buildColdSentMark({
                PortalModel: portal(),
                target: companyTarget(
                    value === undefined
                        ? {}
                        : { UF_CRM_OP_XO_BUSY_MODE: value },
                ),
                stamp: STAMP,
            });
            expect(mark?.fields).not.toHaveProperty('UF_CRM_OP_XO_BUSY_MODE');
            expect(mark?.fields).toMatchObject({ UF_CRM_OP_XO_IS_FORCE: '0' });
        },
    );

    it('метки подстраховки на портале нет — разовые признаки сбрасываются всё равно', () => {
        const mark = buildColdSentMark({
            PortalModel: portal(['op_xo_is_force', 'op_xo_busy_mode']),
            target: companyTarget({ UF_CRM_OP_XO_BUSY_MODE: 'take' }),
            stamp: STAMP,
        });
        expect(mark?.fields).toEqual({
            UF_CRM_OP_XO_IS_FORCE: '0',
            UF_CRM_OP_XO_BUSY_MODE: '',
        });
    });

    it('поля режима нет в слепке, но take есть в строке по канонному имени — сбрасывается по нему', () => {
        const mark = buildColdSentMark({
            PortalModel: portal(['op_xo_revive_sent_at', 'op_xo_is_force']),
            target: companyTarget({ UF_CRM_OP_XO_BUSY_MODE: 'take' }),
            stamp: STAMP,
        });
        expect(mark?.fields).toMatchObject({ UF_CRM_OP_XO_BUSY_MODE: '' });
    });

    it('писать нечего (полей нет) или у входа нет id — null', () => {
        expect(
            buildColdSentMark({
                PortalModel: portal([]),
                target: companyTarget({}),
                stamp: STAMP,
            }),
        ).toBeNull();
        const noId = companyTarget({});
        noId.hook.entityId = 'abc';
        expect(
            buildColdSentMark({
                PortalModel: portal(),
                target: noId,
                stamp: STAMP,
            }),
        ).toBeNull();
    });

    it('вход-сделка: поля читаются со сделки, команда — на сделку', () => {
        const target: ColdTarget = {
            hookKey: 'h2',
            hook: {
                entityType: EnumColdCallEntityType.DEAL,
                entityId: '600',
                isTmc: EnumColdCallIsTmc.N,
            },
            kind: 'company',
            company: { ID: '7', UF_CRM_OP_XO_BUSY_MODE: 'take' } as never,
            companyId: 7,
            entryDeal: { ID: '600', UF_CRM_OP_XO_BUSY_MODE: 'skip' } as never,
            rootDealId: 500,
        };
        const mark = buildColdSentMark({
            PortalModel: portal(),
            target,
            stamp: STAMP,
        });
        expect(mark).toMatchObject({
            cmd: 'xo2_sent_h2',
            entityType: 'deal',
            entityId: 600,
        });
        // take стоит на компании, но вход — сделка со skip: ничего не сбрасываем.
        expect(mark?.fields).not.toHaveProperty('UF_CRM_OP_XO_BUSY_MODE');
    });
});
