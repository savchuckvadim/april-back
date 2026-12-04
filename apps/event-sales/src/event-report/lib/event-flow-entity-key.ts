import { EventFlowJobData } from '../dto/event-flow-job.dto';

/**
 * Ключ сериализации отчётов — КЛИЕНТ, а не сущность плейсмента: отчёт из
 * задачи и отчёт из карточки компании трогают одни и те же сделки, и лок
 * обязан поймать оба. Приоритет тот же, что у резолва владельца в init:
 * компания → сделка → лид. Контекста нет (старый клиент) — ключа нет:
 * лучше без сериализации, чем с ложной (два разных клиента под одним
 * ключом ждали бы друг друга).
 */
export const eventFlowEntityKey = (
    dto: EventFlowJobData['dto'],
): string | null => {
    const context = dto?.context;
    if (!context) return null;
    if (context.companyId) return `company:${context.companyId}`;
    if (context.dealId) return `deal:${context.dealId}`;
    if (context.leadId) return `lead:${context.leadId}`;
    return null;
};
