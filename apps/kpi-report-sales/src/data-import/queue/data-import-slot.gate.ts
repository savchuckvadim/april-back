import { Injectable } from '@nestjs/common';
import { QueueLaneService, QueueNames } from '@/modules/queue';

/** Место загрузки занято: работай, продлевай после пачки, освободи в finally. */
export interface DataImportSlot {
    release(): Promise<void>;
    /** false — аренда потеряна (процесс висел дольше аренды). */
    renew(): Promise<boolean>;
}

export type DataImportSlotResult =
    | { status: 'acquired'; slot: DataImportSlot }
    | { status: 'busy'; reason: string };

/**
 * Вход задачи загрузки в работу: замок на саму загрузку (одна загрузка не
 * идёт дважды) и одно из `data_import_max_parallel` мест портала. Оба —
 * аренды QueueLaneService: короткие, продлеваются таймером и после каждой
 * пачки, упавший процесс освобождает их сам. Раньше (этап 2) место портала
 * давал QueueConcurrencyService со счётчиком на 10 минут: задача дольше
 * переставала его занимать — для записи на час это не годится.
 */
@Injectable()
export class DataImportSlotGate {
    constructor(private readonly lanes: QueueLaneService) {}

    async enter(
        domain: string,
        importId: string,
        maxParallel: number,
    ): Promise<DataImportSlotResult> {
        const queue = QueueNames.KPI_DATA_IMPORT;
        const portal = domain.toLowerCase();
        const lock = await this.lanes.acquire({
            queue,
            lane: `${portal}:import:${importId}`,
        });
        if (lock.status !== 'acquired') {
            return { status: 'busy', reason: `import-${lock.status}` };
        }
        const place = await this.lanes.acquireOneOf({
            queue,
            lane: `${portal}:slot`,
            capacity: maxParallel,
        });
        if (place.status !== 'acquired') {
            await lock.release();
            return { status: 'busy', reason: `portal-${place.status}` };
        }
        return {
            status: 'acquired',
            slot: {
                release: async () => {
                    await place.release();
                    await lock.release();
                },
                renew: async () => {
                    const [a, b] = [await lock.renew(), await place.renew()];
                    return a && b;
                },
            },
        };
    }
}
