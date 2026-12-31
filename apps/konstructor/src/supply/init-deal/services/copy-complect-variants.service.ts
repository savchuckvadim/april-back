import { Logger } from '@nestjs/common';
import { bitrixErrorText, BitrixService, IBXItem } from '@lib/bitrix';
import { BitrixOwnerType } from '@lib/bitrix/domain/enums/bitrix-constants.enum';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import {
    buildComplectVariantStageId,
    COMPLECT_VARIANT_SMART_TYPE,
    COMPLECT_VARIANT_STAGE,
} from '@lib/portal-lib/pbx/pbx-complect-variant-smart';
import { ListProductRowDto } from '@lib/bitrix/domain/crm/product-row/dto/list-product-row.sto';
import type { IBXProductRowRow } from '@lib/bitrix/domain/crm/product-row/interface/bx-product-row.interface';
import { getErrorString } from '@lib/shared';
import {
    readSnapshotPeriodVariants,
    type PeriodVariants,
} from '../../../modules/inner-deal/lib/snapshot-period-variants.util';
import { InnerDealService } from '../../../modules/inner-deal/services/inner-deal.service';
import { parseComplectComposition } from '../../../modules/inner-deal/type/complect-composition.type';
import {
    isFinalVariantStage,
    selectPeriodVariants,
    selectVariantsToCopy,
} from '../lib/select-variants-to-copy';

/** Вариант исходной сделки вместе с прочитанным элементом смарта. */
interface SourceVariant {
    sourceItemId: number;
    item: IBXItem;
    stageId: string | null;
}

/** Откуда, куда и от чьего имени едут варианты одного переноса. */
interface VariantsRoute {
    domain: string;
    sourceDealId: number;
    targetDealId: number;
    userId: number | null;
    entityTypeId: number;
    /** Префикс смарта из портальной схемы: `T416_`. */
    smartCrm: string;
    /**
     * Перезаключение: кто едет, решает следующий период, и его наборы встают
     * на место наборов действующего комплекта. Нет — едет то, что лежит в самих
     * вариантах.
     */
    period: PeriodVariants | null;
}

/** Что удалось перенести. */
export interface CopyComplectVariantsResult {
    /** Сколько вариантов было у исходной сделки. */
    found: number;
    /** Сколько из них отобрано к переносу (участники, см. selectVariantsToCopy). */
    selected: number;
    /** Сколько перенесено целиком (элемент + товарные строки + слепок). */
    copied: number;
    /**
     * ИСХОДНЫЕ элементы, которые реально уехали в поставку. Нужны роботу, чтобы
     * закрыть их «Успехом»: судьба варианта видна только здесь — дальше по коду
     * источник уже не фигурирует.
     */
    movedSourceIds: number[];
    /**
     * ИСХОДНЫЕ элементы, которые остались на старой сделке и ещё не закрыты:
     * неучастники отбора. Их робот помечает «Не состоялся». Уже финальные
     * (успех / отклонён / не состоялся) сюда не попадают — переписывать ручное
     * решение менеджера нельзя.
     */
    notMovedSourceIds: number[];
}

/**
 * Итог замены. В `notMovedSourceIds` здесь ещё и прежние копии сервисной
 * сделки, а при сбое только недоделанные новые: закрыть нужно их.
 */
export interface ReplaceComplectVariantsResult
    extends CopyComplectVariantsResult {
    /** Почему в сделке остались прежние копии; замена прошла — null. */
    failure: string | null;
}

/** Перенос не состоялся: смарта нет, вариантов нет или робот идёт повторно. */
const emptyResult = (
    found: number,
    selected = 0,
): CopyComplectVariantsResult => ({
    found,
    selected,
    copied: 0,
    movedSourceIds: [],
    notMovedSourceIds: [],
});

/**
 * Наборы для замены. Участники едут и с итоговой стадией: первая передача
 * закрыла их «Успехом», а менеджер передаёт те же наборы ещё раз. Прочитаны
 * не все участники — ошибка: состав в сервисной сделке был бы неполным.
 */
const selectReplacement = (
    candidates: readonly SourceVariant[],
    participantIds: readonly number[],
): SourceVariant[] => {
    const participants = new Set(participantIds);
    if (!participants.size) return selectVariantsToCopy(candidates);
    const selected = candidates.filter(candidate =>
        participants.has(candidate.sourceItemId),
    );
    if (selected.length < participants.size) {
        throw new Error('прочитаны не все варианты исходной сделки');
    }
    return selected;
};

/** Остались на исходной сделке и ещё не закрыты: их ждёт «Не состоялся». */
const leftOpenIds = (
    candidates: readonly SourceVariant[],
    copyIds: ReadonlyMap<number, number>,
): number[] =>
    candidates
        .filter(
            candidate =>
                !copyIds.has(candidate.sourceItemId) &&
                !isFinalVariantStage(candidate.stageId),
        )
        .map(candidate => candidate.sourceItemId);

/**
 * Поля элемента смарта, которые не переносятся: их задаёт новая сделка.
 *
 * `stageId` здесь НЕТ намеренно: стадия — это признак участия варианта
 * («Текущий», «Отклонён»), и потеряв её при переезде, отдел сервиса получил бы
 * кучу одинаковых черновиков без следов выбора менеджера.
 */
const SKIPPED_ITEM_FIELDS = new Set([
    'id',
    'xmlId',
    'createdTime',
    'updatedTime',
    'movedTime',
    'createdBy',
    'updatedBy',
    'movedBy',
    'entityTypeId',
    'parentId2',
    'previousStageId',
]);

/**
 * Перенос вариантов комплекта с исходной сделки на созданную роботом.
 *
 * Когда поставка (или перезаключение) доезжает до отдела сервиса, вместе с ней
 * обязаны переехать ВСЕ собранные наборы, а не один: на сделке их может быть
 * несколько, и у каждого свой договор — в том числе разного типа.
 *
 * На каждый вариант создаётся свой элемент смарта на новой сделке, к нему
 * копируются товарные строки и слепок конструктора. После переноса открытый
 * вариант в настройках целевой сделки указывает на копию.
 *
 * Не @Injectable: внутри per-domain инстанс Bitrix (CLAUDE.md — race condition).
 */
export class CopyComplectVariantsService {
    private readonly logger = new Logger(CopyComplectVariantsService.name);

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portalModel: PortalModel,
        private readonly innerDealService: InnerDealService,
    ) {}

    async copy(
        domain: string,
        sourceDealId: number,
        targetDealId: number,
        userId: number | null,
        /**
         * Элементы, которые продаёт менеджер: их называет облегчённая передача
         * (direct-service-deal). Заявки RPA там нет, и остальные варианты
         * сделки ещё не закрыты (по заявке их закрывает init-supply). Пусто —
         * едут все незакрытые.
         */
        participantIds: readonly number[] = [],
        /** Элемент смарта следующего периода: только перезаключение. */
        serviceSmartId: number | null = null,
    ): Promise<CopyComplectVariantsResult> {
        const smart = this.portalSmart();
        if (!smart) {
            // смарт на портале не установлен — сделки живут по-старому
            return emptyResult(0);
        }

        const variants = await this.innerDealService.listVariants(
            domain,
            sourceDealId,
        );
        if (!variants.length) {
            return emptyResult(0);
        }

        // Повторный прогон робота не должен плодить копии. Элемент смарта
        // каждый раз создаётся заново (новый id), поэтому связать копию с
        // источником нечем — единственный надёжный признак «уже переносили»
        // это наличие вариантов в целевой сделке.
        const alreadyInTarget = await this.innerDealService.listVariants(
            domain,
            targetDealId,
        );
        if (alreadyInTarget.length) {
            this.logger.log(
                `${domain}: в сделке ${targetDealId} уже ${alreadyInTarget.length} вариант(ов) — перенос пропущен`,
            );
            return emptyResult(variants.length);
        }

        const route = {
            domain,
            sourceDealId,
            targetDealId,
            userId,
            period: await this.readPeriodVariants(domain, serviceSmartId),
            ...smart,
        };
        const candidates = await this.readCandidates(
            route.entityTypeId,
            variants,
        );
        const participants = new Set(participantIds);
        const selected = selectPeriodVariants(
            selectVariantsToCopy(candidates),
            route.period,
        ).filter(
            candidate =>
                !participants.size || participants.has(candidate.sourceItemId),
        );
        // id исходного элемента → id его копии на новой сделке
        const copyIds = new Map<number, number>();
        let copied = 0;

        for (const candidate of selected) {
            const newItemId = await this.createItemCopy(route, candidate);
            if (!newItemId) {
                this.logger.warn(
                    `Вариант ${candidate.sourceItemId} не скопирован`,
                );
                continue;
            }
            // копия создана — вариант физически уехал в поставку; слепок
            // может не доехать, но судьбу исходника это уже не меняет
            copyIds.set(candidate.sourceItemId, newItemId);
            if (await this.copyContent(route, candidate, newItemId)) {
                copied += 1;
            }
        }

        await this.pointOpenVariantToCopy(route, copyIds);
        this.logger.log(
            `${domain}: вариантов ${variants.length}, отобрано ${selected.length}, перенесено ${copied} (сделка ${sourceDealId} → ${targetDealId})`,
        );
        return {
            found: variants.length,
            selected: selected.length,
            copied,
            movedSourceIds: [...copyIds.keys()],
            // финальные стадии не трогаем — там уже есть итог
            notMovedSourceIds: leftOpenIds(candidates, copyIds),
        };
    }

    /**
     * Обновление уже созданной сервисной сделки (direct-service-deal): новые
     * наборы встают на место прежних копий.
     *
     * Всё или ничего: набор не скопировался — на закрытие идут новые копии, а
     * прежние остаются. Иначе в сервисной сделке лежала бы половина состава
     * или два состава сразу. Причина в `failure`, исключения наружу нет.
     *
     * Ехать нечему (участников нет, все варианты закрыты) — состав несёт
     * слепок самой сделки. Прежние копии держат старый и тоже закрываются.
     */
    async replace(
        domain: string,
        sourceDealId: number,
        targetDealId: number,
        userId: number | null,
        participantIds: readonly number[],
    ): Promise<ReplaceComplectVariantsResult> {
        const smart = this.portalSmart();
        if (!smart) return { ...emptyResult(0), failure: null };

        const [variants, previous] = await Promise.all([
            this.innerDealService.listVariants(domain, sourceDealId),
            this.innerDealService.listVariants(domain, targetDealId),
        ]);
        const route = {
            domain,
            sourceDealId,
            targetDealId,
            userId,
            // облегчённая передача идёт из отдела продаж: следующего периода там нет
            period: null,
            ...smart,
        };
        const copyIds = new Map<number, number>();
        try {
            const candidates = await this.readCandidates(
                route.entityTypeId,
                variants,
            );
            const selected = selectReplacement(candidates, participantIds);
            const copied = await this.copyAll(route, selected, copyIds);
            await this.pointOpenVariantToCopy(route, copyIds);
            this.logger.log(
                `${domain}: сделка ${targetDealId} обновлена, наборов ${copied}, прежних копий ${previous.length}`,
            );
            return {
                found: variants.length,
                selected: selected.length,
                copied,
                movedSourceIds: [...copyIds.keys()],
                notMovedSourceIds: [
                    ...leftOpenIds(candidates, copyIds),
                    ...previous.flatMap(row => row.smartId ?? []),
                ],
                failure: null,
            };
        } catch (error) {
            const failure = bitrixErrorText(error);
            this.logger.warn(
                `${domain}: варианты сделки ${targetDealId} не обновлены, остались прежние — ${failure}`,
            );
            // слепок принёс указатель на вариант исходной сделки
            await this.pointOpenVariantToCopy(route, new Map());
            return {
                ...emptyResult(variants.length),
                notMovedSourceIds: [...copyIds.values()],
                failure,
            };
        }
    }

    /** Смарт вариантов на портале; не установлен — null. */
    private portalSmart(): Pick<
        VariantsRoute,
        'entityTypeId' | 'smartCrm'
    > | null {
        const smart = this.portalModel.getSmartByType(
            COMPLECT_VARIANT_SMART_TYPE,
        );
        return smart?.entityTypeId
            ? { entityTypeId: Number(smart.entityTypeId), smartCrm: smart.crm }
            : null;
    }

    /**
     * Наборы следующего периода лежат в его слепке, в самих вариантах —
     * действующий комплект. Слепок не прочитался — ошибка, и шаг робота
     * повторится: с наборами действующего комплекта новая сделка была бы неверной.
     */
    private async readPeriodVariants(
        domain: string,
        serviceSmartId: number | null,
    ): Promise<PeriodVariants | null> {
        if (!serviceSmartId) return null;
        const snapshot = await this.innerDealService.findByServiceSmartId(
            domain,
            serviceSmartId,
        );
        return readSnapshotPeriodVariants(snapshot?.rows);
    }

    /**
     * Элементы читаем до переноса: кто из вариантов вообще едет, решает
     * стадия, а она есть только в элементе смарта.
     */
    private async readCandidates(
        entityTypeId: number,
        variants: readonly { smartId: number | null }[],
    ): Promise<SourceVariant[]> {
        const candidates: SourceVariant[] = [];
        for (const { smartId } of variants) {
            const item = smartId
                ? await this.readItem(entityTypeId, smartId)
                : null;
            if (!smartId || !item) {
                continue;
            }
            candidates.push({
                sourceItemId: smartId,
                item,
                stageId: typeof item.stageId === 'string' ? item.stageId : null,
            });
        }
        return candidates;
    }

    /**
     * Копии всех наборов; одна не создалась — ошибка. Созданные видны
     * вызывающему в `copyIds` и при сбое.
     */
    private async copyAll(
        route: VariantsRoute,
        selected: readonly SourceVariant[],
        copyIds: Map<number, number>,
    ): Promise<number> {
        let copied = 0;
        for (const candidate of selected) {
            const newItemId = await this.createItemCopy(route, candidate);
            if (!newItemId) {
                throw new Error(
                    `вариант ${candidate.sourceItemId} не скопирован`,
                );
            }
            copyIds.set(candidate.sourceItemId, newItemId);
            if (await this.copyContent(route, candidate, newItemId)) {
                copied += 1;
            }
        }
        return copied;
    }

    /**
     * Товарные строки и слепок варианта; false — слепка у варианта нет. Набор
     * следующего периода, если он есть, встаёт на место набора источника.
     */
    private async copyContent(
        route: VariantsRoute,
        { sourceItemId }: SourceVariant,
        newItemId: number,
    ): Promise<boolean> {
        const build = route.period?.builds.get(sourceItemId);
        if (build?.productRows.length) {
            await this.setProductRows(route, newItemId, build.productRows);
        } else {
            await this.copyProductRows(route, sourceItemId, newItemId);
        }
        const result = await this.innerDealService.copySnapshot({
            domain: route.domain,
            source: {
                kind: 'variant',
                dealId: route.sourceDealId,
                variantSmartId: sourceItemId,
            },
            targetDealId: route.targetDealId,
            variantSmartId: newItemId,
            userId: route.userId,
            department: 'service',
            force: true,
            rows: build?.rows,
        });
        return result.copied;
    }

    /**
     * Открытый вариант целевой сделки указывает на копию.
     *
     * Слепок сделки копируется раньше вариантов и приносит настройки со
     * СТАРЫМ id открытого варианта: этот id принадлежит исходной сделке, и
     * конструктор в сервисной сделке открывал бы чужой элемент. Здесь
     * `openVariantSmartId` получает id копии открытого варианта. Если
     * открытый вариант остался на исходной сделке, указатель получает null.
     * Остальные настройки остаются теми, что принёс слепок. У перезаключения
     * настройки свои, вместе с открытым вариантом: в исходной сделке остались
     * настройки действующего комплекта.
     *
     * Ничего не пишем, когда у исходной сделки нет открытого варианта и когда
     * у цели нет строки слепка: строка с одними настройками заблокировала бы
     * ручное восстановление слепка без force. Сбой записи не роняет перенос:
     * варианты уже созданы, и робот должен закрыть исходники.
     */
    private async pointOpenVariantToCopy(
        { domain, sourceDealId, targetDealId, period }: VariantsRoute,
        copyIds: ReadonlyMap<number, number>,
    ): Promise<void> {
        try {
            const sourceRow = await this.innerDealService.findSnapshot(
                domain,
                sourceDealId,
                null,
            );
            const source =
                period?.composition ??
                parseComplectComposition(sourceRow?.settings);
            if (!source || (!period && source.openVariantSmartId === null)) {
                return;
            }

            const targetRow = await this.innerDealService.findSnapshot(
                domain,
                targetDealId,
                null,
            );
            if (!targetRow) {
                this.logger.warn(
                    `${domain}: у сделки ${targetDealId} нет слепка — открытый вариант в настройках не переведён`,
                );
                return;
            }

            const settings =
                period?.composition ??
                parseComplectComposition(targetRow.settings) ??
                source;
            await this.innerDealService.updateSettings(domain, targetDealId, {
                ...settings,
                openVariantSmartId:
                    copyIds.get(source.openVariantSmartId ?? 0) ?? null,
            });
        } catch (error) {
            this.logger.warn(
                `${domain}: открытый вариант в настройках сделки ${targetDealId} не переведён на копию — ${getErrorString(error)}`,
            );
        }
    }

    /** Элемент варианта из Битрикса. null — прочитать не удалось. */
    private async readItem(
        entityTypeId: number,
        sourceItemId: number,
    ): Promise<IBXItem | null> {
        const response = await this.bitrix.item.get(
            String(sourceItemId),
            String(entityTypeId),
        );
        const sourceItem = response?.result?.item;
        if (!sourceItem) {
            this.logger.warn(`Вариант ${sourceItemId} не прочитан`);
            return null;
        }
        return sourceItem;
    }

    /** Копия элемента смарта на новой сделке. null — создать не удалось. */
    private async createItemCopy(
        { entityTypeId, targetDealId }: VariantsRoute,
        source: SourceVariant,
    ): Promise<number | null> {
        const fields = this.buildItemFields(source, targetDealId);
        const created = await this.bitrix.item.add(
            String(entityTypeId),
            fields,
        );
        const newItemId = Number(created?.result?.item?.id);
        if (!Number.isFinite(newItemId) || newItemId <= 0) {
            return null;
        }
        return newItemId;
    }

    /** Значения исходного элемента минус то, что принадлежит старой сделке. */
    private buildItemFields(
        { item, stageId }: SourceVariant,
        targetDealId: number,
    ): Partial<IBXItem> {
        const fields: Partial<IBXItem> = {};
        const entries = Object.entries(item) as [string, unknown][];
        for (const [key, value] of entries) {
            if (SKIPPED_ITEM_FIELDS.has(key)) {
                continue;
            }
            if (value === null || value === undefined || value === '') {
                continue;
            }
            fields[key] = value;
        }
        fields.parentId2 = targetDealId;
        if (isFinalVariantStage(stageId)) {
            // закрыт исходник, а у копии поставка только начинается
            fields.stageId =
                buildComplectVariantStageId(
                    stageId,
                    COMPLECT_VARIANT_STAGE.SUPPLY,
                ) ?? undefined;
        }
        return fields;
    }

    /** Товарные строки варианта — из элемента в элемент. */
    private async copyProductRows(
        route: VariantsRoute,
        sourceItemId: number,
        targetItemId: number,
    ): Promise<void> {
        const listed = await this.bitrix.productRow.list({
            '=ownerType': this.rowsOwnerType(route),
            '=ownerId': sourceItemId,
        } as ListProductRowDto);

        const rows = listed?.result?.productRows ?? [];
        if (!rows.length) {
            return;
        }

        await this.setProductRows(
            route,
            targetItemId,
            rows.map(row => {
                const copy = { ...row };
                delete copy.id;
                return copy;
            }),
        );
    }

    /** Товарные строки элемента целиком: прежние Битрикс заменяет. */
    private async setProductRows(
        route: VariantsRoute,
        targetItemId: number,
        productRows: readonly object[],
    ): Promise<void> {
        await this.bitrix.productRow.set({
            ownerType: this.rowsOwnerType(route) as BitrixOwnerType,
            ownerId: targetItemId,
            productRows: productRows as IBXProductRowRow[],
        });
    }

    /**
     * ownerType динамического типа: `T{hex(entityTypeId)}` — в портальной
     * схеме он лежит в smarts.crm с хвостовым подчёркиванием.
     */
    private rowsOwnerType({ entityTypeId, smartCrm }: VariantsRoute): string {
        return smartCrm
            ? smartCrm.replace(/_$/, '')
            : `T${entityTypeId.toString(16)}`;
    }
}
