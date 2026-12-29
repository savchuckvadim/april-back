import { Logger } from '@nestjs/common';
import { BitrixService, IBXItem } from '@lib/bitrix';
import { BitrixOwnerType } from '@lib/bitrix/domain/enums/bitrix-constants.enum';
import { getCallContext, runWithCallContext } from '@lib/core/call-context';
import { DealSendJobDto, DealSendSmartTarget } from '../dto/deal-send-job.dto';
import { dealCreateRefusalOf } from '../lib/deal-create-refusal.util';
import { describeDealSendError } from '../lib/deal-send-job.options';
import { DealWriteRejectedException } from '../lib/deal-write-rejected.exception';

/** Подпись тревоги Битрикса: сбой одной попытки ещё не потеря записи. */
export const DEAL_WRITE_OPERATION =
    'Запись сделки конструктора (сбой повторит очередь)';

/** Что записано: число полей и строк (null — строки не трогали). */
export interface DealSendWriteResult {
    fields: number;
    rows: number | null;
    /** Не писали: у сделки есть более позднее сохранение — оно и запишет. */
    superseded?: boolean;
}

/** Упавший шаг записи. */
interface WriteFailure {
    text: string;
    /** Битрикс отверг данные: повтор получит тот же ответ. */
    isRejected: boolean;
}

const writeErrorOf = (label: string, failures: WriteFailure[]): Error => {
    const text = `${label}: ${failures.map(failure => failure.text).join('; ')}`;
    return failures.every(failure => failure.isRejected)
        ? new DealWriteRejectedException(text)
        : new Error(text);
};

/**
 * Пишет в Bitrix то, что собрал конструктор: поля сделки и товарные строки.
 *
 * Поля и строки — независимые шаги, как у легаси (Laravel писал строки после
 * batch с halt 0): сбой обновления полей не отменяет запись строк. Если упал
 * хоть один шаг, бросаем общую ошибку — Bull повторит задание целиком, оба
 * шага идемпотентны. Все упавшие шаги Битрикс отверг —
 * DealWriteRejectedException: долго повторять нечего.
 *
 * Не @Injectable: внутри per-domain инстанс Bitrix, держать его в синглтоне
 * нельзя (CLAUDE.md — race condition).
 */
export class DealSendWriterService {
    private readonly logger = new Logger(DealSendWriterService.name);

    constructor(private readonly bitrix: BitrixService) {}

    /**
     * `isSuperseded` спрашиваем ещё раз перед строками: пока Битрикс писал поля,
     * сделку могли сохранить заново, и старые строки легли бы поверх новых.
     */
    async write(
        job: DealSendJobDto,
        isSuperseded: () => Promise<boolean> = () => Promise.resolve(false),
    ): Promise<DealSendWriteResult> {
        const target = job.target;
        const label =
            target?.kind === 'smart'
                ? `${job.domain} смарт ${target.entityTypeId}/${target.smartId}`
                : `${job.domain} сделка ${job.dealId}`;
        const failures: WriteFailure[] = [];

        const fieldCount = Object.keys(job.fields).length;
        if (fieldCount) {
            await this.step('поля', failures, () =>
                target?.kind === 'smart'
                    ? this.updateSmart(target, job)
                    : this.bitrix.deal.update(job.dealId, job.fields),
            );
        }

        let rows: number | null = null;
        if (job.productRows && fieldCount && (await isSuperseded())) {
            this.logger.log(`${label}: строки пишет более позднее сохранение`);
            return { fields: fieldCount, rows, superseded: true };
        }
        if (job.productRows) {
            const written = await this.step('строки', failures, () =>
                this.bitrix.productRow.set({
                    ownerType:
                        target?.kind === 'smart'
                            ? (target.ownerType as BitrixOwnerType)
                            : BitrixOwnerType.DEAL,
                    ownerId:
                        target?.kind === 'smart' ? target.smartId : job.dealId,
                    productRows: job.productRows ?? [],
                }),
            );
            rows = written ? job.productRows.length : null;
        }

        if (failures.length) throw writeErrorOf(label, failures);
        this.logger.log(
            `${label}: полей ${fieldCount}, ${rows === null ? 'товарные строки не переданы' : `строк ${rows}`}`,
        );
        return { fields: fieldCount, rows };
    }

    /**
     * Шаг записи: ошибку запоминаем, следующий шаг всё равно выполняем.
     *
     * Повторов у ядра Битрикса здесь нет. Не дождавшись ответа 30 с, оно
     * отправило бы те же данные ещё раз, а сделку за это время могли сохранить
     * заново. Повторяет задание: оно перед записью спрашивает, последняя ли она.
     */
    private async step(
        name: string,
        failures: WriteFailure[],
        work: () => Promise<unknown>,
    ): Promise<boolean> {
        try {
            await runWithCallContext(
                {
                    ...getCallContext(),
                    operation: DEAL_WRITE_OPERATION,
                    requestRetries: 0,
                },
                work,
            );
            return true;
        } catch (error) {
            failures.push({
                text: `${name} — ${describeDealSendError(error)}`,
                isRejected: dealCreateRefusalOf(error) === 'rejected',
            });
            return false;
        }
    }

    /**
     * Элемент смарта (сервисный отдел, «предложение на будущий период»):
     * поля — crm.item.update, строки — crm.item.productrow.set с ownerType
     * динамического типа. Легаси делал это с фронта тремя вызовами.
     */
    private updateSmart(
        target: DealSendSmartTarget,
        job: DealSendJobDto,
    ): Promise<unknown> {
        return this.bitrix.item.update(
            target.smartId,
            // библиотека типизирует entityTypeId константой сделки; у смарта он свой
            target.entityTypeId as never,
            job.fields as Partial<IBXItem>,
        );
    }
}
