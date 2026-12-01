import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { BitrixService, IBxRpaItem } from '@lib/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { parseBitrixField } from '@lib/shared/lib/date';
import { INIT_DEAL_RPA_FIELD } from '../lib/init-deal-rpa-fields';
import type { InitDealRpaRef } from '../lib/init-deal-job';

dayjs.extend(utc);
dayjs.extend(timezone);

const RPA_CODE = 'supply';

/** Формат datetime-поля, как его пишут роботы и XO-отметки. */
const BITRIX_DATETIME = 'DD.MM.YYYY HH:mm:ss';

/** Поля подстраховки на заявке. null — поле на портале не установлено. */
export interface InitDealMarkerFieldNames {
    queuedAt: string | null;
    serviceDeal: string | null;
    doneAt: string | null;
}

/** Прочитанные отметки заявки. */
export interface InitDealRpaMarkersState {
    /** «Отправлена в очередь»; null — пусто или поля нет. */
    queuedAt: Date | null;
    /** «Сервисная сделка»; undefined — поля нет, null — пусто. */
    serviceDealId: number | null | undefined;
    /** «Сделка заведена» заполнена; null — поля нет. */
    done: boolean | null;
}

/**
 * Id сделки из поля заявки: число, строка «123», crm-вид «D_123» или
 * массив из одного такого значения. Мусор и ноль — null.
 */
export const toDealId = (raw: unknown): number | null => {
    const value: unknown = Array.isArray(raw) ? raw[0] : raw;
    if (typeof value === 'number') {
        return Number.isInteger(value) && value > 0 ? value : null;
    }
    if (typeof value !== 'string') return null;
    const match = /^(?:D_)?(\d+)$/.exec(value.trim());
    const id = match ? Number(match[1]) : NaN;
    return Number.isInteger(id) && id > 0 ? id : null;
};

/**
 * Отметки подстраховки на заявке RPA «Поставка»: чтение из элемента и запись
 * через rpa.item.update. Коды полей — {@link INIT_DEAL_RPA_FIELD}, UF-имена
 * резолвит PortalModel.
 *
 * Не @Injectable: внутри per-domain инстанс Bitrix (CLAUDE.md — race condition).
 */
export class InitDealRpaMarkers {
    readonly fields: InitDealMarkerFieldNames;

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
        private readonly ref: InitDealRpaRef,
    ) {
        const name = (code: string): string | null =>
            this.portal.getRpaFieldBitrixIdByCode(RPA_CODE, code) ?? null;
        this.fields = {
            queuedAt: name(INIT_DEAL_RPA_FIELD.queuedAt),
            serviceDeal: name(INIT_DEAL_RPA_FIELD.serviceDeal),
            doneAt: name(INIT_DEAL_RPA_FIELD.doneAt),
        };
    }

    /** Коды полей подстраховки, которых нет в слепке портала. */
    missing(): string[] {
        const missing: string[] = [];
        if (!this.fields.queuedAt) missing.push(INIT_DEAL_RPA_FIELD.queuedAt);
        if (!this.fields.serviceDeal) {
            missing.push(INIT_DEAL_RPA_FIELD.serviceDeal);
        }
        if (!this.fields.doneAt) missing.push(INIT_DEAL_RPA_FIELD.doneAt);
        return missing;
    }

    read(rpa: IBxRpaItem | Record<string, unknown>): InitDealRpaMarkersState {
        const tz = this.portal.getTimezone();
        const { queuedAt, serviceDeal, doneAt } = this.fields;
        return {
            queuedAt: queuedAt
                ? (parseBitrixField(rpa[queuedAt], tz)?.toDate() ?? null)
                : null,
            serviceDealId: serviceDeal ? toDealId(rpa[serviceDeal]) : undefined,
            done: doneAt ? parseBitrixField(rpa[doneAt], tz) !== null : null,
        };
    }

    /**
     * Записать отметки одной командой. Поля, которых на портале нет,
     * пропускаются; писать нечего — false без запроса.
     */
    async write(values: {
        queuedAt?: Date;
        serviceDealId?: number;
        doneAt?: Date;
    }): Promise<boolean> {
        const fields: Record<string, string | number> = {};
        if (values.queuedAt && this.fields.queuedAt) {
            fields[this.fields.queuedAt] = this.stamp(values.queuedAt);
        }
        if (values.serviceDealId && this.fields.serviceDeal) {
            fields[this.fields.serviceDeal] = values.serviceDealId;
        }
        if (values.doneAt && this.fields.doneAt) {
            fields[this.fields.doneAt] = this.stamp(values.doneAt);
        }
        if (!Object.keys(fields).length) return false;
        await this.bitrix.rpaItem.update({
            typeId: this.ref.typeId,
            id: this.ref.itemId,
            fields,
        });
        return true;
    }

    private stamp(moment: Date): string {
        return dayjs(moment)
            .tz(this.portal.getTimezone())
            .format(BITRIX_DATETIME);
    }
}
