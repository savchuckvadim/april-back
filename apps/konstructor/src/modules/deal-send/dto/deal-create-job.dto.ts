import { IBXDeal, IBXProductRowRow } from '@lib/bitrix';
import type { DealCreateSnapshotDto } from './deal-create-background.dto';

/** Задание фонового создания: сделки ещё нет, всё остальное уже готово. */
export interface DealCreateJobDto {
    domain: string;
    /** Ключ нажатия «Создать сделку»: по нему повтор не заводит вторую. */
    requestKey: string;
    /** Поля crm.deal.add: воронка, стадия, компания, ответственный, поставщик. */
    createFields: Partial<IBXDeal>;
    /** Стадии воронки, на которых сделка закончена: новой они не мешают. */
    finalStageIds: string[];
    /** Поля и строки, которые ложатся в уже созданную сделку. */
    fields: Partial<IBXDeal>;
    productRows?: IBXProductRowRow[];
    /** Сборка конструктора; сохранена под сделкой — из задания убирается. */
    snapshot?: DealCreateSnapshotDto | null;
    /** Сборка новее той, что уже лежит под сделкой: её кладём поверх. */
    isSnapshotNewer?: boolean;
    /** Сделка появилась: её номер статус отдаёт фронту. */
    dealId?: number;
}
