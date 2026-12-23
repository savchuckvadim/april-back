/**
 * Ответы ручек хранилища задач. Классы повторяют результаты
 * `KpiTaskStoreStatusService` и `KpiTaskStoreJobsService` — расхождение
 * формы ловит компилятор через `implements`.
 */
import { ApiProperty } from '@nestjs/swagger';
import {
    REPORT_TASK_STORE_MODES,
    type ReportTaskStoreMode,
} from '@lib/portal-lib/store/app-settings';
import {
    KPI_TASK_SYNC_STATUSES,
    type KpiTaskSyncStatus,
} from '../../constants/kpi-task-store.const';
import {
    KPI_TASK_STORE_JOB_KINDS,
    KPI_TASK_STORE_RELOAD_SCOPES,
    type KpiTaskStoreJobKind,
    type KpiTaskStoreReloadScope,
} from '../../constants/kpi-task-store-jobs.const';
import {
    KPI_TASK_STORE_RELOAD_STATUSES,
    type KpiTaskStoreReloadResult,
    type KpiTaskStoreReloadStatus,
    type KpiTaskStoreStatus,
    type KpiTaskStoreSyncView,
} from '../../types/kpi-task-store-admin.type';

const DOMAIN_EXAMPLE = 'april-garant.bitrix24.ru';

/** Строка состояния загрузки задач портала. */
export class KpiTaskStoreSyncDto implements KpiTaskStoreSyncView {
    @ApiProperty({
        description:
            'Группа обзвона, для которой загружены задачи; сменилась группа ' +
            'у портала — нужна полная перечитка.',
        example: 89,
        type: Number,
        nullable: true,
    })
    groupId: number | null;

    @ApiProperty({
        description:
            'До какого времени изменения задач дочитано (ISO, UTC): дочитка ' +
            'берёт задачи, изменённые позже этого момента (с запасом). Пусто ' +
            'при выполненной полной перечитке — дочитка упёрлась в ' +
            'предохранитель страниц (текст — в error): до следующей полной ' +
            'перечитки дочиток нет, числа считаются из Битрикса.',
        example: '2026-12-23T06:45:00.000Z',
        type: String,
        nullable: true,
    })
    cursorChangedAt: string | null;

    @ApiProperty({
        description:
            'Конец последней удачной полной перечитки (ISO); не было — null, ' +
            'и тогда числа из базы не берутся.',
        example: '2026-12-21T00:42:10.000Z',
        type: String,
        nullable: true,
    })
    fullLoadedAt: string | null;

    @ApiProperty({
        description:
            'Конец последней удачной ночной перечитки открытых задач (ISO); ' +
            'не было — null.',
        example: '2026-12-23T00:35:02.000Z',
        type: String,
        nullable: true,
    })
    openReloadedAt: string | null;

    @ApiProperty({
        description:
            'На какой момент база полная (ISO): конец последней удачной ' +
            'дочитки, а после полной перечитки — её начало (правки, сделанные ' +
            'во время прохода, подберёт ближайшая дочитка); не было — null.',
        example: '2026-12-23T06:46:01.000Z',
        type: String,
        nullable: true,
    })
    deltaAt: string | null;

    @ApiProperty({
        description:
            'ok — последний проход удачен; error — последний проход упал ' +
            '(текст — в error, отметки и курсор не сдвинуты); loading — ' +
            'проход идёт или оборвался, не дойдя до конца (смотреть updatedAt).',
        example: 'ok',
        type: String,
        enum: KPI_TASK_SYNC_STATUSES,
    })
    status: KpiTaskSyncStatus;

    @ApiProperty({
        description:
            'Сколько строк задач портала лежало в базе после последнего ' +
            'удачного прохода.',
        example: 44438,
        type: Number,
    })
    rowsCount: number;

    @ApiProperty({
        description: 'Текст ошибки последнего прохода; без ошибки — null.',
        example: null,
        type: String,
        nullable: true,
    })
    error: string | null;

    @ApiProperty({
        description:
            'Когда строку состояния писали последний раз — начало или конец ' +
            'прохода (ISO).',
        example: '2026-12-23T06:46:01.000Z',
        type: String,
        nullable: true,
    })
    updatedAt: string | null;
}

/** Ответ GET admin/kpi-task-store/status. */
export class KpiTaskStoreStatusResponseDto implements KpiTaskStoreStatus {
    @ApiProperty({
        description: 'Домен портала.',
        example: DOMAIN_EXAMPLE,
        type: String,
    })
    domain: string;

    @ApiProperty({
        description:
            'Режим задач в базе у портала: off — выключено, shadow — ' +
            'загрузка и сверка (показывается Битрикс), on — числа из базы.',
        example: 'shadow',
        type: String,
        enum: REPORT_TASK_STORE_MODES,
    })
    mode: ReportTaskStoreMode;

    @ApiProperty({
        description:
            'Как часто дочитывать изменения в рабочее время портала и за ' +
            'час до его начала, минут.',
        example: 15,
        type: Number,
    })
    refreshIntervalMin: number;

    @ApiProperty({
        description:
            'Состояние загрузки задач портала; загрузки ещё не было — null.',
        type: KpiTaskStoreSyncDto,
        nullable: true,
    })
    sync: KpiTaskStoreSyncDto | null;

    @ApiProperty({
        description: 'Сколько строк задач портала лежит в базе сейчас.',
        example: 44438,
        type: Number,
    })
    rows: number;

    @ApiProperty({
        description: 'Из них открытых (не «ждёт контроля» и не «завершена»).',
        example: 8445,
        type: Number,
    })
    open: number;

    @ApiProperty({
        description:
            'Из открытых — со сроком раньше момента ответа (просрочено ' +
            'сейчас по данным базы).',
        example: 6579,
        type: Number,
    })
    overdueNow: number;

    @ApiProperty({
        description:
            'Момент ответа (ISO) — от него считается «просрочено сейчас».',
        example: '2026-12-23T07:00:00.000Z',
        type: String,
    })
    checkedAt: string;
}

/** Ответ POST admin/kpi-task-store/reload. */
export class KpiTaskStoreReloadResponseDto implements KpiTaskStoreReloadResult {
    @ApiProperty({
        description: 'Домен портала.',
        example: DOMAIN_EXAMPLE,
        type: String,
    })
    domain: string;

    @ApiProperty({
        description: 'Что просили перечитать: full — всё, open — открытые.',
        example: 'full',
        type: String,
        enum: KPI_TASK_STORE_RELOAD_SCOPES,
    })
    scope: KpiTaskStoreReloadScope;

    @ApiProperty({
        description:
            'Вид прохода в очереди: full-reload — полная перечитка, ' +
            'open-reload — перечитка открытых.',
        example: 'full-reload',
        type: String,
        enum: KPI_TASK_STORE_JOB_KINDS,
    })
    kind: KpiTaskStoreJobKind;

    @ApiProperty({
        description:
            'queued — перечитка поставлена в очередь; already-running — у ' +
            'портала уже ждёт или идёт перечитка, новая не поставлена.',
        example: 'queued',
        type: String,
        enum: KPI_TASK_STORE_RELOAD_STATUSES,
    })
    status: KpiTaskStoreReloadStatus;

    @ApiProperty({
        description: 'Пояснение для человека: что поставлено или почему нет.',
        example: 'Полная перечитка задач группы обзвона поставлена в очередь.',
        type: String,
    })
    message: string;

    @ApiProperty({
        description:
            'jobId в очереди kpi-task-store: kpi-task-store:admin:{вид}:' +
            '{домен}:{время постановки, мс}; не ставили — null.',
        example:
            'kpi-task-store:admin:full-reload:april-garant.bitrix24.ru:1766472000000',
        type: String,
        nullable: true,
    })
    jobId: string | null;
}
