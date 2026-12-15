/**
 * Ответ ручек загрузки истории и перечитки: поставлена ли цепочка месяцев.
 * Классы повторяют результат `KpiDayStoreJobsService` (`implements`).
 */
import { ApiProperty } from '@nestjs/swagger';
import type { IsoDayRange } from '../../lib/kpi-day.util';
import {
    KPI_DAY_STORE_JOBS_STATUS,
    type KpiDayStoreJobsResult,
    type KpiDayStoreJobsStatus,
} from '../../types/kpi-day-store-admin.type';

const JOBS_STATUSES: readonly KpiDayStoreJobsStatus[] = Object.values(
    KPI_DAY_STORE_JOBS_STATUS,
);

/** Месяц цепочки — диапазон дней внутри календарного месяца. */
export class KpiDayStoreMonthDto implements IsoDayRange {
    @ApiProperty({
        description:
            'Первый день месяца в цепочке (обрезан по началу периода).',
        example: '2026-12-01',
        type: String,
    })
    from: string;

    @ApiProperty({
        description:
            'Последний день месяца в цепочке (обрезан по концу периода).',
        example: '2026-12-14',
        type: String,
    })
    to: string;
}

/** Ответ POST admin/kpi-day-store/backfill и resync. */
export class KpiDayStoreJobsResponseDto implements KpiDayStoreJobsResult {
    @ApiProperty({
        description: 'Домен портала.',
        example: 'april-garant.bitrix24.ru',
        type: String,
    })
    domain: string;

    @ApiProperty({
        description: 'Первый день периода.',
        example: '2026-12-01',
        type: String,
    })
    from: string;

    @ApiProperty({
        description: 'Последний день периода.',
        example: '2026-12-14',
        type: String,
    })
    to: string;

    @ApiProperty({
        description:
            'queued — первый месяц поставлен, остальные воркер ставит ' +
            'цепочкой; already-running — у портала уже идёт или ждёт ' +
            'загрузка хранилища, новая не поставлена.',
        example: 'queued',
        type: String,
        enum: JOBS_STATUSES,
    })
    status: KpiDayStoreJobsStatus;

    @ApiProperty({
        description: 'Пояснение для человека: что поставлено или почему нет.',
        example:
            'Поставлено месяцев: 2. Первый уже в очереди, следующий воркер ставит после предыдущего.',
        type: String,
    })
    message: string;

    @ApiProperty({
        description:
            'Месяцы периода в порядке загрузки — от свежего к старому; не ' +
            'ставили — пустой список.',
        type: [KpiDayStoreMonthDto],
    })
    months: KpiDayStoreMonthDto[];

    @ApiProperty({
        description:
            'jobId первого (самого свежего) месяца в очереди kpi-day-store: kpi-day-store:' +
            '{причина}:{домен}:{с}:{по}:{метка запуска}; не ставили — null.',
        example:
            'kpi-day-store:backfill:april-garant.bitrix24.ru:2026-11-01:2026-11-30:1765700000000',
        type: String,
        nullable: true,
    })
    jobId: string | null;
}
