import { DocumentVariantDto } from '@app/konstructor/document-generate/dto/document-variant/document-variant.dto';
import { RegionDto } from '@app/konstructor/document-generate/dto/region.dto';
import {
    ContractSpecificationDto,
    ContractSpecificationItemDto,
} from '@app/konstructor/document-generate/dto/specification/specification.dto';
import { productNamesOf } from '@app/konstructor/contract/specification-form/lib/set-specification.util';
import {
    saleGoodsOf,
    variantSpecificationOf,
} from '@app/konstructor/document-generate/lib/sale-set.util';
import { isLtSpecificationCode } from '@app/konstructor/document-generate/lib/specification-lt.util';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { COMPLECT_VARIANT_SMART_TYPE } from '@lib/portal-lib/pbx/pbx-complect-variant-smart';
import { InitSupplyDto } from '../dto/init-supply.dto';
import { fallbackLtRows } from './variant-lt-rows';

/** Код поля заявки RPA со ссылками на элементы вариантов (множественное crm). */
export const RPA_COMPLECT_VARIANTS_FIELD = 'complect_variants';

/**
 * Заявка «глазами одного участника»: всё про сделку — из запроса, всё про
 * комплект — из варианта. Так сервисы комментария таймлайна печатают
 * страницу участника тем же кодом, что и одиночную заявку.
 */
export const initSupplyForVariant = (
    dto: InitSupplyDto,
    variant: DocumentVariantDto,
): InitSupplyDto => ({
    ...dto,
    contract: variant.contract,
    contractType: variant.contractType,
    supply: variant.supply,
    total: [variant.total],
    contractSpecificationState:
        variant.contractSpecificationState ??
        specificationFromComplect(variant, dto.contractSpecificationState),
});

/**
 * Регион страницы участника, когда их несколько. Заявка несёт регион открытой
 * сборки, а соседний вариант мог быть собран для другого региона. Поэтому
 * название остаётся, только если законодательство региона есть в наполнении
 * варианта: блоком региона или в общем «Региональном законодательстве».
 */
export const regionForVariant = (
    region: RegionDto,
    variant: DocumentVariantDto,
): RegionDto => {
    const isInComplect = (variant.complect ?? []).some(group =>
        group.value.some(
            block =>
                block.checked &&
                (block.code === region?.name ||
                    (Boolean(block.title) &&
                        block.title === region?.infoblock)),
        ),
    );
    return isInComplect ? region : { ...region, title: '' };
};

/**
 * Спецификация участника из его собственных данных: наполнение, консалтинг,
 * срок лицензии и Legal Tech. Наименование составляют его комплекты; Гаранта в
 * наборе нет — название варианта.
 *
 * Спецификация заявки описывает открытую сборку, поэтому из неё не берётся
 * ничего: раньше соседний вариант получал чужие ПК/ГЛ и срок лицензии.
 * Исключение одно: старый фронт не присылает `lt` варианта, и бесплатный
 * Legal Tech тогда остаётся от заявки (см. fallbackLtRows).
 */
export const specificationFromComplect = (
    variant: DocumentVariantDto,
    base: ContractSpecificationDto,
): ContractSpecificationDto => {
    const complects = productNamesOf(saleGoodsOf(variant).rows);
    const own = variantSpecificationOf(
        variant,
        complects.length ? complects : [variant.title].filter(Boolean),
    );
    if (variant.lt) return own;

    // строки запасного пути несут только код и значение: ровно это читают
    // разделы записи
    const fallback = fallbackLtRows(variant, base).map(
        row => ({ ...row, name: row.code }) as ContractSpecificationItemDto,
    );
    return {
        items: [
            ...own.items.filter(item => !isLtSpecificationCode(item.code)),
            ...fallback,
        ],
    };
};

/**
 * Значение множественного crm-поля со ссылками на варианты:
 * `T{hex(entityTypeId)}_{id}` — так Битрикс адресует элементы динамических
 * типов; префикс уже лежит в `smarts.crm`. Поля на портале нет или смарт не
 * установлен — пусто, заявка создаётся без ссылок.
 */
export const buildVariantLinksField = (
    dto: InitSupplyDto,
    portalModel: PortalModel,
): Record<string, string[]> => {
    const ids = (dto.variants ?? [])
        .map(variant => variant.variantSmartId)
        .filter((id): id is number => typeof id === 'number' && id > 0);
    if (!ids.length) {
        return {};
    }

    const fieldId = portalModel.getRpaFieldBitrixIdByCode(
        'supply',
        RPA_COMPLECT_VARIANTS_FIELD,
    );
    const smart = portalModel.getSmartByType(COMPLECT_VARIANT_SMART_TYPE);
    if (!fieldId || !smart?.crm) {
        return {};
    }

    return { [fieldId]: ids.map(id => `${smart.crm}${id}`) };
};

/**
 * Id участников заявки — варианты, которые менеджер продаёт. Берём
 * положительные целые из `variantSmartId`, без повторов, в порядке запроса.
 * Пустой список означает запрос без вариантов (старый фронт или сделка без
 * вариантов).
 */
export const participantVariantIds = (dto: InitSupplyDto): number[] => {
    const unique = new Set<number>();
    for (const variant of dto.variants ?? []) {
        const id = Number(variant.variantSmartId);
        if (Number.isInteger(id) && id > 0) {
            unique.add(id);
        }
    }
    return [...unique];
};

/**
 * Варианты сделки, которые остаются вне поставки: строки слепков с элементом
 * смарта, чьего id нет среди участников заявки. Без участников список пуст:
 * запрос без вариантов ничего не закрывает.
 */
export const selectLeftoutVariantIds = (
    dealVariants: readonly { smartId: number | null }[],
    participantIds: readonly number[],
): number[] => {
    if (!participantIds.length) {
        return [];
    }
    const participants = new Set(participantIds);
    const leftout = new Set<number>();
    for (const row of dealVariants) {
        if (row.smartId && !participants.has(row.smartId)) {
            leftout.add(row.smartId);
        }
    }
    return [...leftout];
};
