import { Logger } from '@nestjs/common';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { EnumColdCallEntityType, EnumColdCallIsTmc } from '../dto/cold.dto';
import { ColdBusyWarnings } from '../services/silence/cold-busy-warnings';
import { ColdTarget } from '../services/target/cold-target.types';

/** Предупреждения о режиме «клиент в работе»: по одному на окно и сущность, в Telegram. */
const target = (
    entityType: EnumColdCallEntityType,
    busy?: 'skip' | 'assign' | 'take',
): ColdTarget => ({
    hookKey: `h_${entityType}`,
    hook: { entityType, entityId: '7', isTmc: EnumColdCallIsTmc.N, busy },
    kind: 'company',
    company: null,
    companyId: 7,
    entryDeal: null,
    rootDealId: null,
});

/** Портал без поля «ОП ХО: клиент в работе» на компании, но с ним на сделке. */
const portal = {
    getEntityFieldByCode: (entity: string, code: string) =>
        code === 'op_xo_busy_mode' && entity === 'company'
            ? undefined
            : { bitrixId: code.toUpperCase() },
    getFieldBitrixId: (field: { bitrixId: string }) =>
        `UF_CRM_${field.bitrixId}`,
} as unknown as PortalModel;

describe('ColdBusyWarnings', () => {
    let warn: jest.SpyInstance;
    beforeEach(() => {
        warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
    });
    afterEach(() => warn.mockRestore());
    /** Вызовы предупреждения: текст и контекст (telegram, domain). */
    const calls = () =>
        warn.mock.calls as unknown as Array<[string, Record<string, unknown>]>;

    it('поля нет на сущности запуска и режим задан в запросе — одно предупреждение в Telegram', () => {
        const warnings = new ColdBusyWarnings('d.b24.ru');
        warnings.missingField(portal, [
            target(EnumColdCallEntityType.COMPANY, 'skip'),
            target(EnumColdCallEntityType.COMPANY, 'skip'),
        ]);
        warnings.missingField(portal, [
            target(EnumColdCallEntityType.COMPANY, 'skip'),
        ]);

        expect(warn).toHaveBeenCalledTimes(1);
        expect(calls()[0][0]).toContain('не установлено на company');
        expect(calls()[0][1]).toMatchObject({
            telegram: true,
            domain: 'd.b24.ru',
        });
    });

    it('режим в запросе не задан — молчим; поле есть на сущности запуска (сделка) — молчим', () => {
        const warnings = new ColdBusyWarnings('d.b24.ru');
        warnings.missingField(portal, [target(EnumColdCallEntityType.COMPANY)]);
        warnings.missingField(portal, [
            target(EnumColdCallEntityType.DEAL, 'assign'),
        ]);
        expect(warn).not.toHaveBeenCalled();
    });

    it('сигналы резолвера: канон и неизвестное значение — по разу на сущность', () => {
        const warnings = new ColdBusyWarnings('d.b24.ru');
        const canon = [
            'busy=skip из поля op_xo_busy_mode (по канону: поля нет в слепке портала)',
        ];
        const unknown = [
            'busy=skip из поля op_xo_busy_mode (в поле неизвестное значение «обойти» — для безопасности обход)',
        ];

        warnings.fromSignals('company', canon);
        warnings.fromSignals('company', canon);
        warnings.fromSignals('deal', canon);
        warnings.fromSignals('company', unknown);
        warnings.fromSignals('company', ['busy=skip из запроса']);

        expect(warn).toHaveBeenCalledTimes(3);
        expect(calls().map(call => call[0])).toEqual([
            expect.stringContaining('есть на company, но его нет в слепке'),
            expect.stringContaining('есть на deal, но его нет в слепке'),
            expect.stringContaining('на company нераспознанное значение'),
        ]);
    });
});
