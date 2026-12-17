/**
 * Одна норма для всех с исключениями (norms/apply-common): общая версия с
 * даты и личные версии «оставить исключением» с ТОЙ ЖЕ датой — значение и
 * срок той личной, что действовала у сотрудника в эту дату (при равной
 * дате важнее личная, поэтому исключение сохраняется). Предпросмотр —
 * кого общая заменит. Чистые функции.
 */
import { ConflictException } from '@nestjs/common';
import type { PlanIndicatorCode } from '../../constants/plan-indicators.const';
import type { PlanNormPeriodUnit } from '../constants/plan-days.const';
import { planKeepNotReplacedMessage } from '../constants/plan-norm-common.const';
import type { PlanNormRecord } from './plan-days.types';
import { replacedByCommon } from './plan-norm-acting.util';
import type { PlanNormDraft } from './plan-legacy.util';

/** Общая норма с исключениями. */
export interface PlanCommonNormInput {
    code: PlanIndicatorCode;
    unit: PlanNormPeriodUnit;
    value: number;
    validFrom: string;
    /** Кому оставить свою личную норму (без повторов). */
    keepUserIds: readonly number[];
    editorUserId: number;
}

/**
 * Черновики одного применения: первая — общая, затем по исключению на
 * каждого из `keepUserIds` (в порядке списка). Сотрудник из списка, у
 * которого общая с этой даты ничего не заменила бы, — 409 на всё (ничего
 * не создаётся).
 */
export function commonNormDrafts(
    norms: readonly PlanNormRecord[],
    input: PlanCommonNormInput,
): PlanNormDraft[] {
    const replaced = new Map(
        replacedByCommon(norms, input.code, input.validFrom).map(norm => [
            norm.userId,
            norm,
        ]),
    );
    const missing = input.keepUserIds.filter(userId => !replaced.has(userId));
    if (missing.length) {
        throw new ConflictException(
            planKeepNotReplacedMessage(missing, input.validFrom),
        );
    }
    const common: PlanNormDraft = {
        userId: null,
        code: input.code,
        unit: input.unit,
        value: input.value,
        validFrom: input.validFrom,
        createdBy: input.editorUserId,
    };
    const kept = input.keepUserIds.flatMap((userId): PlanNormDraft[] => {
        const own = replaced.get(userId);
        return own
            ? [
                  {
                      userId,
                      code: input.code,
                      unit: own.unit,
                      value: own.value,
                      validFrom: input.validFrom,
                      createdBy: input.editorUserId,
                  },
              ]
            : [];
    });
    return [common, ...kept];
}

/** Предпросмотр: кого показать поимённо и скольких ещё общая заменит. */
export interface PlanCommonNormPreview {
    /** Личные версии, которые общая заменит, — сотрудники продаж в периметре. */
    listed: PlanNormRecord[];
    /** Сколько ещё личных заменит — не из отделов продаж или вне периметра. */
    others: number;
}

/**
 * Кого заменит общая норма: поимённо — сотрудники отделов продаж в
 * периметре (структура не прочиталась, `sales` — null: все в периметре),
 * остальные — числом (уволенные, из других отделов: их имён на экране нет).
 */
export function commonNormPreview(
    norms: readonly PlanNormRecord[],
    code: PlanIndicatorCode,
    validFrom: string,
    sales: readonly number[] | null,
    inPerimeter: (userId: number) => boolean,
): PlanCommonNormPreview {
    const salesSet = sales === null ? null : new Set(sales);
    const replaced = replacedByCommon(norms, code, validFrom);
    const listed = replaced.filter(
        norm =>
            norm.userId !== null &&
            inPerimeter(norm.userId) &&
            (salesSet === null || salesSet.has(norm.userId)),
    );
    return { listed, others: replaced.length - listed.length };
}
