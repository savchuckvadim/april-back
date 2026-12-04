import { Logger } from '@nestjs/common';
import { BitrixService } from '@lib/bitrix';
import { IBXItem } from '@lib/bitrix/domain/crm/item/interface/item.interface';
import {
    CallReportSmartDegradation,
    CallReportSmartWriteOutcome,
} from './call-report-smart-degradation';
import { describeSmartWriteFailure } from './call-report-smart-failure';
import {
    buildCallReportSmartRequest,
    CallReportSmartFieldsRequest,
} from './call-report-smart-fields.builder';
import { CallReportSmartInfo } from './call-report-smart-resolver.service';
import { CallReportSmartItemInput } from './call-report-smart-writer.types';

/**
 * Обновление существующей карточки со страховкой сбросов — вынесено из
 * writer'а по лимиту файла. Сбросы (0 и пустая строка в полях «не
 * оценено») на портале проверены не для всех типов полей: если портал
 * отвергнет запрос со сбросами, без страховки не записался бы весь разбор,
 * а ночное дописывание повторяло бы ту же ошибку каждую ночь.
 */

/** Итог записи: ответ, выброшенные поля и поля запроса, который прошёл. */
export interface CallReportSmartResetWriteOutcome
    extends CallReportSmartWriteOutcome {
    sent: Record<string, unknown>;
}

/** Запрос без ключей сброса — для повтора после отказа портала. */
export function withoutResetKeys(
    fields: Record<string, unknown>,
    resetKeys: readonly string[],
): Record<string, unknown> {
    const drop = new Set(resetKeys);
    return Object.fromEntries(
        Object.entries(fields).filter(([key]) => !drop.has(key)),
    );
}

/**
 * Явный отказ по лимиту строки («Row size too large» в сообщении или теле
 * ответа): сбросы короткие, повтор без них такой отказ не лечит.
 */
export function isExplicitRowSizeError(error: unknown): boolean {
    const failure = error as {
        message?: unknown;
        response?: { data?: unknown };
    } | null;
    const message = typeof failure?.message === 'string' ? failure.message : '';
    let body = '';
    try {
        body = JSON.stringify(failure?.response?.data ?? '');
    } catch {
        // Циклическая структура в теле — смотрим только сообщение.
        body = '';
    }
    return `${message} ${body}`.includes('Row size too large');
}

export class CallReportSmartResetFallback {
    constructor(
        private readonly bitrix: BitrixService,
        private readonly smartInfo: CallReportSmartInfo,
        private readonly degradation: CallReportSmartDegradation,
        private readonly logger: Logger,
    ) {}

    /** crm.item.update существующего элемента по входу разбора. */
    update(
        itemId: number,
        input: CallReportSmartItemInput,
        domain: string,
    ): Promise<CallReportSmartResetWriteOutcome> {
        const request = buildCallReportSmartRequest(
            input,
            this.smartInfo,
            this.logger,
            'update',
        );
        return this.write(
            request,
            fields =>
                this.bitrix.item.update(
                    itemId,
                    this.smartInfo.entityTypeId as never,
                    fields as Partial<IBXItem>,
                ),
            { itemId, domain },
        );
    }

    /**
     * Запись с деградацией под лимит строки (как раньше). Отказ — и в
     * запросе были сбросы, и это не явный лимит строки: один повтор того же
     * запроса без ключей сброса (тоже с деградацией) и предупреждение в
     * журнал. Без сбросов или по лимиту строки — ошибка наружу, как раньше.
     */
    async write(
        request: CallReportSmartFieldsRequest,
        write: (fields: Record<string, unknown>) => Promise<unknown>,
        context: { itemId: number; domain: string },
    ): Promise<CallReportSmartResetWriteOutcome> {
        try {
            const outcome = await this.degradation.write(request.fields, write);
            return { ...outcome, sent: request.fields };
        } catch (error) {
            if (!request.resetKeys.length || isExplicitRowSizeError(error)) {
                throw error;
            }
            this.logger.warn(
                `Элемент #${context.itemId} (${context.domain}): портал отверг запрос ` +
                    `со сбросами полей «не оценено» — повторяю без них ` +
                    `[${request.resetKeys.join(', ')}]: ${describeSmartWriteFailure(error)}`,
            );
            const sent = withoutResetKeys(request.fields, request.resetKeys);
            const outcome = await this.degradation.write(sent, write);
            return { ...outcome, sent };
        }
    }
}
