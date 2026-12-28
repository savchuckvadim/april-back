import { createHash } from 'crypto';
import type { DirectServiceDealDto } from '../dto/direct-service-deal.dto';

/**
 * Отпечаток тела запроса. Готовый ответ отдаётся только на точный повтор:
 * менеджер поправил рег. лист или менеджера ОС и нажал «Передать» ещё раз —
 * тело другое, и правки доедут до сделки.
 */
export const handoverFingerprint = (dto: DirectServiceDealDto): string =>
    createHash('sha256').update(JSON.stringify(dto)).digest('hex');
