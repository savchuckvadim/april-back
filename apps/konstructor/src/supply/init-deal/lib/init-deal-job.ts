import type { JobOptions } from 'bull';
import { JobNames } from '@lib/queue/constants/job-names.enum';
import { QueueNames } from '@lib/queue/constants/queue-names.enum';
import { QueueDispatcherService } from '@lib/queue/dispatch/queue-dispatcher.service';
import { InitDealDto, SupplyInitDealFlow } from '../dto/init-deal.dto';

/** Заявка RPA «Поставка»: тип процесса и элемент. */
export interface InitDealRpaRef {
    typeId: number;
    itemId: number;
}

/**
 * Повторы джобы создания сервисной сделки. Ошибки здесь — лимиты и 5xx
 * Битрикса, им нужна пауза в десятки секунд: 30 с, затем 60 с.
 *
 * Повторять безопасно только потому, что use-case идемпотентен: id сделки
 * записан в заявку и в журнал шагов, и повтор доделывает начатое по этой
 * же сделке (README модуля). Упавшая окончательно джоба живёт неделю для разбора;
 * перед новой постановкой её удаляет {@link dispatchInitDealJob}.
 */
export const INIT_DEAL_JOB_OPTIONS: Omit<JobOptions, 'jobId'> = {
    attempts: 3,
    backoff: { type: 'exponential', delay: 30_000 },
    removeOnComplete: true,
    removeOnFail: { age: 7 * 24 * 60 * 60 },
};

/**
 * Один id джобы на заявку: пока джоба ждёт, выполняется или ждёт повтора,
 * второй вызов робота и подстраховка не ставят её ещё раз — двух
 * параллельных прогонов по одной заявке не бывает.
 */
export const initDealJobId = (domain: string, ref: InitDealRpaRef): string =>
    `service-deal-init_${domain}_${ref.typeId}_${ref.itemId}`;

/** document_id робота: ["rpa", "<...>", "<typeId>:<itemId>"]; не разобрать — null. */
export const parseInitDealDocumentId = (
    documentId: readonly string[] | undefined,
): InitDealRpaRef | null => {
    const [typeIdStr, itemIdStr] = String(documentId?.[2] ?? '').split(':');
    const typeId = Number(typeIdStr);
    const itemId = Number(itemIdStr);
    if (!Number.isInteger(typeId) || typeId <= 0) return null;
    if (!Number.isInteger(itemId) || itemId <= 0) return null;
    return { typeId, itemId };
};

/** Тело джобы, как его прислал бы робот, — для подстраховки. */
export const buildInitDealJobDto = (
    domain: string,
    ref: InitDealRpaRef,
    flow: SupplyInitDealFlow | null,
): InitDealDto => ({
    auth: { domain },
    document_id: [
        'rpa',
        'Bitrix\\Rpa\\Integration\\Bizproc\\Document\\Item',
        `${ref.typeId}:${ref.itemId}`,
    ],
    ...(flow ? { flow } : {}),
});

export type InitDealDispatchStatus =
    /** Джоба поставлена. */
    | 'queued'
    /** Такая же джоба уже ждёт или выполняется — второй не ставим. */
    | 'already-queued';

/** Состояния Bull, в которых джоба ещё отработает сама. */
const PENDING_STATES = new Set(['waiting', 'active', 'delayed', 'paused']);

/**
 * Поставить джобу заявки (робот и подстраховка — одной функцией).
 * Документ без разборчивого `typeId:itemId` ставится без id, как раньше:
 * use-case сам скажет, что разобрать его нельзя.
 */
export async function dispatchInitDealJob(
    dispatcher: QueueDispatcherService,
    dto: InitDealDto,
): Promise<{ status: InitDealDispatchStatus; jobId: string | null }> {
    const ref = parseInitDealDocumentId(dto.document_id);
    if (!ref) {
        await dispatcher.dispatch(
            QueueNames.SERVICE_DEALS,
            JobNames.SERVICE_DEAL_INIT,
            dto,
            undefined,
            INIT_DEAL_JOB_OPTIONS,
        );
        return { status: 'queued', jobId: null };
    }
    const jobId = initDealJobId(dto.auth.domain, ref);
    const existing = await dispatcher
        .getQueue(QueueNames.SERVICE_DEALS)
        .getJob(jobId);
    if (existing) {
        const state = await existing.getState();
        if (PENDING_STATES.has(state)) {
            return { status: 'already-queued', jobId };
        }
        // Готовая или упавшая джоба с тем же id заблокировала бы новую
        // постановку: Bull молча игнорирует add с занятым id.
        await existing.remove();
    }
    await dispatcher.dispatch(
        QueueNames.SERVICE_DEALS,
        JobNames.SERVICE_DEAL_INIT,
        dto,
        jobId,
        INIT_DEAL_JOB_OPTIONS,
    );
    return { status: 'queued', jobId };
}

/** Ждёт ли джоба заявки своей очереди (подстраховке её трогать рано). */
export async function isInitDealJobPending(
    dispatcher: QueueDispatcherService,
    domain: string,
    ref: InitDealRpaRef,
): Promise<boolean> {
    const job = await dispatcher
        .getQueue(QueueNames.SERVICE_DEALS)
        .getJob(initDealJobId(domain, ref));
    if (!job) return false;
    return PENDING_STATES.has(await job.getState());
}

/** Ссылка на заявку для людей (Telegram, комментарии). */
export const initDealRpaLink = (domain: string, ref: InitDealRpaRef): string =>
    `https://${domain}/rpa/item/${ref.typeId}/${ref.itemId}/`;
