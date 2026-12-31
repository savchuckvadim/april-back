import { ComplectVariantLifecycleService } from '../../../modules/complect-variant-lifecycle';
import type { InnerDealService } from '../../../modules/inner-deal/services/inner-deal.service';
import * as variantsClosing from '../../init-deal/services/close-source-variants';
import { CopyComplectVariantsService } from '../../init-deal/services/copy-complect-variants.service';
import type { DirectServiceDealDto } from '../dto/direct-service-deal.dto';
import { ServiceDealCompositionService } from '../services/service-deal-composition.service';
import {
    DOMAIN,
    makeContext,
    makeDto,
    MANAGER_OS_ID,
    SERVICE_DEAL_ID,
    SOURCE_DEAL_ID,
} from './handover.fixtures';

const NEW_DEAL = {
    dealId: SERVICE_DEAL_ID,
    action: 'created',
    isNew: true,
} as const;
const EXISTING = {
    dealId: SERVICE_DEAL_ID,
    action: 'updated',
    isNew: false,
} as const;

const MOVED = {
    found: 2,
    selected: 1,
    copied: 1,
    movedSourceIds: [5001],
    notMovedSourceIds: [5002],
};
const REPLACED = { ...MOVED, notMovedSourceIds: [8001], failure: null };

const setup = () => {
    const copySnapshot = jest
        .fn()
        .mockResolvedValue({ copied: true, reason: null, deal: null });
    const copy = jest
        .spyOn(CopyComplectVariantsService.prototype, 'copy')
        .mockResolvedValue(MOVED);
    const replace = jest
        .spyOn(CopyComplectVariantsService.prototype, 'replace')
        .mockResolvedValue(REPLACED);
    const close = jest
        .spyOn(variantsClosing, 'closeSourceVariants')
        .mockResolvedValue(undefined);
    const stage = jest
        .spyOn(ComplectVariantLifecycleService.prototype, 'markSupply')
        .mockResolvedValue({ requested: 1, moved: 1, skipped: 0 });
    const context = makeContext({
        dto: makeDto({
            variants: [
                { variantSmartId: 5001 },
            ] as unknown as DirectServiceDealDto['variants'],
        }),
    });
    const service = new ServiceDealCompositionService({
        copySnapshot,
    } as unknown as InnerDealService);
    return { close, context, copy, copySnapshot, replace, service, stage };
};

/** Участник продажи и кто ответственный за копии. */
const ROUTE = [DOMAIN, SOURCE_DEAL_ID, SERVICE_DEAL_ID, MANAGER_OS_ID, [5001]];

describe('ServiceDealCompositionService: сборка в сервисной сделке', () => {
    afterEach(() => jest.restoreAllMocks());

    it('в новую сделку едут проданные варианты, остальные закрываются', async () => {
        const { close, context, copy, replace, service } = setup();

        expect(await service.move(context, NEW_DEAL)).toBe(1);

        expect(copy).toHaveBeenCalledWith(...ROUTE);
        expect(replace).not.toHaveBeenCalled();
        expect(close).toHaveBeenCalledWith(
            DOMAIN,
            context.bitrix,
            context.portalModel,
            MOVED,
        );
    });

    it('слепок и стадия «Поставка» идут раньше вариантов', async () => {
        const { context, copy, copySnapshot, service, stage } = setup();

        await service.move(context, NEW_DEAL);

        expect(copySnapshot).toHaveBeenCalledWith(
            expect.objectContaining({
                targetDealId: SERVICE_DEAL_ID,
                department: 'service',
                force: true,
            }),
        );
        expect(stage).toHaveBeenCalledWith(DOMAIN, [5001]);
        const copying = copy.mock.invocationCallOrder[0] ?? 0;
        expect(copySnapshot.mock.invocationCallOrder[0]).toBeLessThan(copying);
        expect(stage.mock.invocationCallOrder[0]).toBeLessThan(copying);
    });

    it.each([
        ['REJECTED', []],
        ['FAILED', []],
        ['OFFER', [[5001, 1046, { stageId: 'DT1046_3:SUPPLY' }]]],
    ])(
        'проданный вариант на стадии %s: отказ облегчённая передача не снимает',
        async (suffix, updates) => {
            const { context, service, stage } = setup();
            stage.mockRestore();
            const update = jest
                .fn()
                .mockResolvedValue({ result: { item: { id: 5001 } } });
            const get = jest.fn().mockResolvedValue({
                result: { item: { id: 5001, stageId: `DT1046_3:${suffix}` } },
            });
            Object.assign(context.bitrix, { item: { get, update } });
            jest.spyOn(context.portalModel, 'getSmartByType').mockReturnValue({
                entityTypeId: 1046,
            } as unknown as ReturnType<
                typeof context.portalModel.getSmartByType
            >);

            await service.move(context, NEW_DEAL);

            expect(get).toHaveBeenCalledTimes(1);
            expect(update.mock.calls).toEqual(updates);
        },
    );

    it('у продажи нет сохранённой сборки: замечание, варианты едут', async () => {
        const { context, copySnapshot, service } = setup();
        copySnapshot.mockResolvedValue({
            copied: false,
            reason: 'source_not_found',
            deal: null,
        });

        expect(await service.move(context, NEW_DEAL)).toBe(1);

        expect(context.steps.warnings).toEqual([
            expect.stringContaining('нет сохранённой сборки'),
        ]);
    });

    it('перенос в новую сделку упал: причина в замечаниях', async () => {
        const { close, context, copy, service } = setup();
        copy.mockRejectedValue(new Error('смарт'));

        expect(await service.move(context, NEW_DEAL)).toBe(0);

        expect(context.steps.warnings).toEqual([
            expect.stringMatching(
                /не перенесены.*обновите сделку ещё раз: смарт/,
            ),
        ]);
        expect(close).not.toHaveBeenCalled();
    });

    it.each([
        ['обновление выбранной сделки', EXISTING],
        ['передача продолжается после обрыва', { ...NEW_DEAL, isNew: false }],
    ])('%s: новые наборы встают на место прежних', async (_label, target) => {
        const { close, context, copy, replace, service } = setup();

        expect(await service.move(context, target)).toBe(1);

        expect(replace).toHaveBeenCalledWith(...ROUTE);
        expect(copy).not.toHaveBeenCalled();
        expect(close).toHaveBeenCalledWith(
            DOMAIN,
            context.bitrix,
            context.portalModel,
            REPLACED,
        );
        expect(context.steps.warnings).toEqual([]);
    });

    it('замена не удалась: недоделанные копии закрываются, менеджер видит причину', async () => {
        const { close, context, replace, service } = setup();
        const failed = {
            ...MOVED,
            copied: 0,
            movedSourceIds: [],
            notMovedSourceIds: [9001],
            failure: 'смарт не ответил',
        };
        replace.mockResolvedValue(failed);

        expect(await service.move(context, EXISTING)).toBe(0);

        expect(close).toHaveBeenCalledWith(
            DOMAIN,
            context.bitrix,
            context.portalModel,
            failed,
        );
        expect(context.steps.warnings).toEqual([
            expect.stringMatching(
                /остались прежние варианты.*обновите сделку ещё раз: смарт не ответил/,
            ),
        ]);
    });

    it('слепок не доехал при обновлении: прежний состав остаётся целиком', async () => {
        const { context, copySnapshot, replace, service } = setup();
        copySnapshot.mockRejectedValue(new Error('база'));

        expect(await service.move(context, EXISTING)).toBe(0);

        expect(replace).not.toHaveBeenCalled();
        expect(context.steps.warnings).toEqual([
            'Сборка конструктора не скопирована в сервисную сделку: база',
        ]);
    });
});
