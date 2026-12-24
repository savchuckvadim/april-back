import { Injectable, Logger } from '@nestjs/common';
import type { rq_counter } from 'generated/prisma';
import { CounterRepository } from '../repository/counter.repository';
import { CounterType } from '../lib/counter-type.enum';
import {
    formatDocumentNumber,
    fallbackDocumentNumber,
    fallbackInvoiceNumber,
    nextCounterValue,
    ONEC_DOCUMENT_NUMBER_MAX_LENGTH,
} from '../lib/counter-format.util';

/**
 * Запасной номер без нумератора: у счёта — с местом под «-9» и в пределах
 * поля номера 1С (`fallbackInvoiceNumber`), у КП-предложения и договора —
 * прежний вид (`fallbackDocumentNumber`).
 */
const fallbackFor = (rqId: number, type: CounterType): string =>
    type === CounterType.INVOICE
        ? fallbackInvoiceNumber(rqId)
        : fallbackDocumentNumber(rqId);

@Injectable()
export class CounterNumberService {
    private readonly logger = new Logger(CounterNumberService.name);

    constructor(private readonly repo: CounterRepository) {}

    /**
     * Atomically increments the counter and returns the next document number.
     * Uses a DB transaction — two concurrent calls are guaranteed
     * to receive different sequential numbers.
     */
    async getNextNumber(rqId: number, type: CounterType): Promise<string> {
        const pivot = await this.repo.findPivot(rqId, type);

        if (!pivot) {
            return fallbackFor(rqId, type);
        }

        return this.issue(rqId, type, pivot);
    }

    /**
     * Следующий номер только у настроенного нумератора: у реквизитов нет
     * счётчика этого типа — `null` (вместо случайного запасного номера, как
     * у `getNextNumber`). Вызывающий сам решает, чем заменить номер.
     */
    async getNextNumberIfConfigured(
        rqId: number,
        type: CounterType,
    ): Promise<string | null> {
        const pivot = await this.repo.findPivot(rqId, type);
        if (!pivot) {
            return null;
        }
        return this.issue(rqId, type, pivot);
    }

    /**
     * Запасной номер счёта тем же правилом, что `getNextNumber` без
     * нумератора счетов (`fallbackInvoiceNumber`). `maxLength` — сколько
     * знаков номеру можно занять (по умолчанию 9: место под «-9»). Счётчик
     * не трогается.
     */
    fallbackInvoiceNumber(rqId: number, maxLength?: number): string {
        return fallbackInvoiceNumber(rqId, maxLength);
    }

    /**
     * Шаг счётчика в транзакции и номер по формату связи. Номер счёта длиннее
     * поля 1С выдаётся как есть (обрезанный номер разошёлся бы с журналом и
     * документом), владельцу уходит warn с подсказкой, что поправить.
     */
    private async issue(
        rqId: number,
        type: CounterType,
        pivot: rq_counter,
    ): Promise<string> {
        const newCount = await this.repo.incrementAndGet(
            pivot.rq_id,
            pivot.counter_id,
            pivot.size,
        );
        const number = formatDocumentNumber(pivot, newCount);
        if (
            type === CounterType.INVOICE &&
            number.length > ONEC_DOCUMENT_NUMBER_MAX_LENGTH
        ) {
            this.logger.warn(
                `Реквизиты ${rqId}: нумератор счетов выдал № ${number} длиной ${number.length} знаков. ` +
                    `В 1С номер счёта вмещает ${ONEC_DOCUMENT_NUMBER_MAX_LENGTH} знаков: номер выдан без сокращения, бухгалтер не введёт его целиком. ` +
                    'Укоротите префикс или постфикс нумератора либо уберите из него день, месяц или год (админка, нумераторы реквизитов)',
            );
        }
        return number;
    }

    /**
     * Returns the current counter value formatted as a document number,
     * without incrementing.
     */
    async peekCurrentNumber(rqId: number, type: CounterType): Promise<string> {
        const pivot = await this.repo.findPivot(rqId, type);

        if (!pivot) {
            return fallbackFor(rqId, type);
        }

        return formatDocumentNumber(pivot, pivot.count);
    }

    /**
     * Возвращает номер, который выдаст следующий getNextNumber, без записи
     * в базу: счётчик остаётся прежним. Шаг считается той же функцией
     * nextCounterValue, что и инкремент в репозитории. Если между просмотром
     * и выдачей номер возьмёт другой документ, выданное число окажется больше.
     */
    async previewNextNumber(rqId: number, type: CounterType): Promise<string> {
        const pivot = await this.repo.findPivot(rqId, type);

        if (!pivot) {
            return fallbackFor(rqId, type);
        }

        return formatDocumentNumber(
            pivot,
            nextCounterValue(pivot.count, pivot.size),
        );
    }

    /**
     * Set cirrent value
     * почти админский ендпоинт при котором задается значение от которого будет отсчитываться
     *
     *
     */
    async setCurrent(
        rqId: number,
        type: CounterType,
        value: number,
    ): Promise<string> {
        // ищем существующую pivot таблицу
        const pivot = await this.repo.findPivot(rqId, type);

        if (!pivot) {
            //если не находим -
            return fallbackFor(rqId, type);
        }

        const newCount = await this.repo.setCurrent(
            pivot.rq_id,
            pivot.counter_id,
            value,
        );

        return formatDocumentNumber(pivot, newCount);
    }
}
