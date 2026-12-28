import type { IBXDeal } from '@lib/bitrix';
import type { IField } from '@lib/portal-lib/portal/interfaces/portal.interface';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { FormFieldTypeEnum } from '@app/konstructor/document-generate/dto/form-field/form-field.dto';
import {
    SupplyReportCodeEnum,
    type SupplyReportDto,
} from '../../init-supply/dto/supply-fields/supply-fields.dto';

/**
 * Поля формы «Поставка» → поля сервисной сделки с тем же pbx-кодом.
 *
 * Правленное менеджером конструктор уже записал в исходную сделку, и оно
 * переезжает вместе с её полями. Здесь добавляется остальное: ответы по
 * умолчанию, которых менеджер не трогал. Правила те же, что у конструктора
 * (front: entities/supply-report-document/lib/supply-field-store.util.ts).
 */

/**
 * `invoice_number` в форме хранит строку «№ 245 от 01.12.2026», а поле сделки
 * ведёт нумератор счетов: строка стала бы номером следующего счёта.
 */
const RESERVED_CODES: ReadonlySet<string> = new Set([
    SupplyReportCodeEnum.invoice_number,
]);

/** Типы полей сделки, в которые ложится поле формы; файла среди них нет. */
const DEAL_FIELD_TYPES: Readonly<Record<string, readonly string[]>> = {
    date: ['date', 'datetime'],
    string: ['string'],
    text: ['string'],
    select: ['enumeration'],
};

/** Варианты формы, у которых на портале другой код. */
const PORTAL_OPTION_CODE: Readonly<
    Record<string, Readonly<Record<string, string>>>
> = {
    [SupplyReportCodeEnum.invoice_result]: { in_progress: 'in_work' },
};

/** Код выбранного варианта списка; ничего не выбрано — null. */
const optionCodeOf = (value: unknown): string | null => {
    const code =
        typeof value === 'object' && value !== null
            ? (value as { code?: unknown }).code
            : null;
    return typeof code === 'string' && code ? code : null;
};

/** Значение поля сделки; пусто или варианта на портале нет — null. */
const dealValueOf = (
    item: SupplyReportDto,
    field: IField,
    portalModel: PortalModel,
): string | null => {
    if (item.type !== FormFieldTypeEnum.SELECT) {
        const text = typeof item.value === 'string' ? item.value.trim() : '';
        return text || null;
    }
    const code = optionCodeOf(item.value);
    if (!code) return null;
    const option = portalModel.getFieldItemByCode(
        field,
        PORTAL_OPTION_CODE[item.code]?.[code] ?? code,
    );
    return option ? String(option.bitrixId) : null;
};

export const buildSupplyFormDealValues = (
    items: readonly SupplyReportDto[] | undefined,
    portalModel: PortalModel,
): Partial<IBXDeal> => {
    const values: Partial<IBXDeal> = {};
    for (const item of items ?? []) {
        if (RESERVED_CODES.has(item.code)) continue;
        const field = portalModel.getDealFieldByCode(item.code);
        if (!field || !DEAL_FIELD_TYPES[item.type]?.includes(field.type)) {
            continue;
        }
        const value = dealValueOf(item, field, portalModel);
        if (value !== null) {
            values[portalModel.getFieldBitrixId(field)] = value;
        }
    }
    return values;
};
