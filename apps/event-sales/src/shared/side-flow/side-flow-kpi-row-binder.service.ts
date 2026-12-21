import { Injectable, Logger, Optional } from '@nestjs/common';
import {
    FlowBitrix,
    SideFlowName,
    sideFlowLogTag,
    SmartKpiRowRef,
} from './side-flow.types';
import { normalizeListValues } from '../kpi-list-flow/lib/kpi-list-value.util';
import {
    KpiListRowLease,
    KpiListRowLock,
} from '../kpi-list-flow/services/kpi-list-row-lock.service';

/**
 * Сколько дописка ссылки ждёт строку, которую держит правка признаков:
 * фоновый джоб может подождать, а ссылку терять нельзя (до замка её не
 * теряли никогда). Правка держит строку секунды, при тормозящем Битриксе —
 * до минуты-двух.
 */
export const KPI_ROW_BINDER_LOCK_WAIT_MS = 180_000;

/** Прежний адрес помощника — для старых импортов (перенесён в kpi-list-flow). */
export { normalizeListValues };

/** Сырая строка списка из `lists.element.get`. */
type ListRow = Record<string, unknown>;

/**
 * Обратная ссылка ЭЛЕМЕНТА СМАРТА в строках KPI/History-списков.
 *
 * Строки отчёта/плана создаёт основной батч; их id координатор post-flow
 * достаёт из ответа батча и кладёт в джоб (`kpiRows`). Этот сервис после
 * создания/закрытия элемента дописывает `T{hex(entityTypeId)}_{id}` в
 * multiple-crm-поле каждой строки — из строки сводки/истории виден
 * элемент смарта, по которому она написана (решение владельца 31.08).
 *
 * КРИТИЧНО про `lists.element.update`: Битрикс ПЕРЕЗАПИСЫВАЕТ элемент —
 * непереданные свойства ОЧИЩАЮТСЯ. Поэтому строка сначала читается
 * целиком, и назад уезжают NAME + ВСЕ PROPERTY_* (нормализованные из
 * come-back-формы `{key: value}` в массивы значений) + дописанная ссылка.
 *
 * Строка читается и пишется под замком строки (KpiListRowLock, общий с
 * «Изменить признаки»): иначе правка признаков, легшая между чтением и
 * записью, пропала бы. Занятую строку ждём до
 * {@link KPI_ROW_BINDER_LOCK_WAIT_MS}; держат дольше или замок потерян до
 * записи — ссылку не пишем (ошибка в журнал), чужую правку не затираем.
 *
 * Ошибки не роняют джоб: ссылка — украшение, не инвариант. Один
 * `@Injectable()` на оба потока; инстанс Битрикса приходит АРГУМЕНТОМ
 * (правило CLAUDE.md про this.bitrix и race condition).
 */
@Injectable()
export class SideFlowKpiRowBinderService {
    private readonly logger = new Logger(SideFlowKpiRowBinderService.name);

    constructor(
        /** Нет (юнит-тесты) — пишем без замка. */
        @Optional() private readonly rowLock?: KpiListRowLock,
    ) {}

    async append(
        bitrix: FlowBitrix,
        rows: readonly SmartKpiRowRef[],
        entityTypeId: number,
        elementId: number,
        flow?: SideFlowName,
    ): Promise<void> {
        const ref = `T${entityTypeId.toString(16)}_${elementId}`;
        const tag = sideFlowLogTag(flow);

        for (const row of rows) {
            const lease = this.rowLock
                ? await this.rowLock.acquire(
                      bitrix.api.domain,
                      [row],
                      KPI_ROW_BINDER_LOCK_WAIT_MS,
                  )
                : null;
            if (this.rowLock && !lease) {
                this.logger.error(
                    `${tag} строку списка ${row.iblockId}:${row.elementId} ` +
                        `держат дольше ${KPI_ROW_BINDER_LOCK_WAIT_MS / 1000} с — ` +
                        `ссылка ${ref} окончательно не записана`,
                );
                continue;
            }
            try {
                await this.appendToRow(bitrix, row, ref, tag, lease);
            } catch (error) {
                this.logger.warn(
                    `${tag} ссылка ${ref} в строку списка ` +
                        `${row.iblockId}:${row.elementId} не записана: ` +
                        `${(error as Error).message}`,
                );
            } finally {
                await lease?.release();
            }
        }
    }

    private async appendToRow(
        bitrix: FlowBitrix,
        row: SmartKpiRowRef,
        ref: string,
        tag: string,
        lease: KpiListRowLease | null,
    ): Promise<void> {
        const response = (await bitrix.listItem.get({
            IBLOCK_ID: String(row.iblockId),
            // Точная адресация фильтром по ID: сервисный DTO не несёт
            // ELEMENT_ID, а фильтр по ID — штатный у lists.element.get.
            filter: { ID: row.elementId },
        })) as unknown as { result?: ListRow[] } | null;
        const element = response?.result?.[0];
        if (!element) {
            this.logger.warn(
                `${tag} строка списка ${row.iblockId}:${row.elementId} ` +
                    'не прочитана — ссылка на элемент смарта не записана',
            );
            return;
        }

        const current = normalizeListValues(element[row.crmFieldId]);
        if (current.includes(ref)) return;

        const fields: Record<string, unknown> = {
            // NAME обязателен: без него lists.element.update отклоняется.
            NAME: element['NAME'] ?? '',
        };
        // ВСЕ свойства назад как есть: непереданное Битрикс сотрёт.
        for (const [key, value] of Object.entries(element)) {
            if (!key.startsWith('PROPERTY_')) continue;
            fields[key] = normalizeListValues(value);
        }
        fields[row.crmFieldId] = [...current, ref];

        // Замок истёк или перехвачен, пока ждали Битрикс: прочитанная копия
        // могла устареть — запись затёрла бы чужую правку.
        if (lease && !(await lease.isHeld())) {
            this.logger.error(
                `${tag} замок строки ${row.iblockId}:${row.elementId} потерян ` +
                    `до записи — ссылка ${ref} не записана`,
            );
            return;
        }
        await bitrix.listItem.update({
            IBLOCK_ID: String(row.iblockId),
            ELEMENT_ID: row.elementId,
            FIELDS: fields as never,
        });
    }
}
