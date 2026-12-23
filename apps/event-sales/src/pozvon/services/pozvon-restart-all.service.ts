import { randomUUID } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { RedisService } from '@lib/core/redis/redis.service';
import { PBXService } from '@/modules/pbx';
import {
    POZVON_JOBS,
    POZVON_QUEUES,
    POZVON_RESTART_ALL_CHUNK,
    POZVON_RESTART_ALL_GUARD_TTL_SEC,
} from '../pozvon.const';
import { PozvonTarget } from '../lib/pozvon-targets';
import { PozvonLaneJobData } from '../queue/pozvon-lane.gate';
import { PozvonClientLoader } from './pozvon-client.loader';
import { PozvonSettingsReader } from './pozvon-settings.reader';

const GUARD_PREFIX = 'event-sales:pozvon:restart-all';

/** Задание сбора пачки. */
export interface PozvonRestartAllPlanJob {
    domain: string;
    runId: string;
}

/** Задание одной части пачки. */
export interface PozvonRestartAllChunkJob extends PozvonLaneJobData {
    runId: string;
    targets: PozvonTarget[];
    /** Номер части с нуля и сколько их всего — в журнал. */
    index: number;
    total: number;
}

/** Итог приёма «перезапустить всех». */
export interface PozvonRestartAllAccept {
    accepted: boolean;
    runId: string | null;
    message: string;
}

/**
 * «Перезапустить всех»: вся стадия прозвона и «Дозвон» портала.
 *
 * HTTP отвечает сразу, работа идёт в своей очереди: на тысячах сделок
 * прогон длится десятки минут, и держать запрос открытым нельзя — прокси
 * оборвёт ответ, а выкладка посреди прогона оставила бы сделки в «Дозвоне».
 *
 * Пачка режется на части по {@link POZVON_RESTART_ALL_CHUNK} компаний.
 * Каждая часть берёт кассу портала только на свою запись: запуски из
 * сущностей идут между частями, а не ждут конца пачки.
 *
 * Второй «перезапустить всех», пока первый собирается или идёт, —
 * отклоняется: иначе сделки прошли бы круг смены стадий дважды.
 */
@Injectable()
export class PozvonRestartAllService {
    private readonly logger = new Logger(PozvonRestartAllService.name);

    constructor(
        private readonly redis: RedisService,
        private readonly pbxService: PBXService,
        private readonly settings: PozvonSettingsReader,
        @InjectQueue(POZVON_QUEUES.restartAll)
        private readonly queue: Queue<
            PozvonRestartAllPlanJob | PozvonRestartAllChunkJob
        >,
    ) {}

    /** Принять запуск: защита от второго, затем задание сбора в очередь. */
    async accept(domain: string): Promise<PozvonRestartAllAccept> {
        const runId = randomUUID();
        const taken = await this.redis
            .getClient()
            .set(
                this.guardKey(domain),
                runId,
                'EX',
                POZVON_RESTART_ALL_GUARD_TTL_SEC,
                'NX',
            );
        if (taken === null) {
            this.logger.warn(
                `[pozvon][пачка] ${domain}: «перезапустить всех» уже идёт — повторный запуск отклонён`,
                { domain },
            );
            return {
                accepted: false,
                runId: null,
                message:
                    '«Перезапустить всех» по этому порталу уже идёт — повторный запуск ' +
                    'отклонён, чтобы сделки не прошли смену стадий дважды.',
            };
        }
        await this.queue.add(
            POZVON_JOBS.restartAllPlan,
            { domain, runId },
            { removeOnComplete: true, removeOnFail: true },
        );
        this.logger.log(`[pozvon][пачка] ${domain}: принято, прогон ${runId}`, {
            domain,
            runId,
        });
        return {
            accepted: true,
            runId,
            message:
                '«Перезапустить всех» принято и поставлено в очередь портала.',
        };
    }

    /**
     * Собрать клиентов и нарезать на части. Пусто — снять защиту. Сбор
     * упал — тоже снять: иначе «перезапустить всех» было бы заперто на
     * 6 часов из-за одного сбоя чтения.
     */
    async plan(job: PozvonRestartAllPlanJob): Promise<void> {
        try {
            await this.planChunks(job);
        } catch (error) {
            await this.release(job.domain, job.runId);
            throw error;
        }
    }

    private async planChunks(job: PozvonRestartAllPlanJob): Promise<void> {
        const { domain, runId } = job;
        const { bitrix, PortalModel: portal } =
            await this.pbxService.init(domain);
        const options = await this.settings.options(domain);
        const targets = await new PozvonClientLoader(
            bitrix,
            portal,
            domain,
        ).restartAllTargets(options);
        if (!targets.length) {
            this.logger.log(
                `[pozvon][пачка] ${domain} ${runId}: клиентов нет` +
                    (options.stage
                        ? ''
                        : ' — прозвон выключен (не задана стадия запуска)'),
                { domain, runId },
            );
            await this.release(domain, runId);
            return;
        }
        const chunks: PozvonTarget[][] = [];
        for (let i = 0; i < targets.length; i += POZVON_RESTART_ALL_CHUNK) {
            chunks.push(targets.slice(i, i + POZVON_RESTART_ALL_CHUNK));
        }
        await this.redis
            .getClient()
            .set(
                this.doneKey(domain, runId),
                '0',
                'EX',
                POZVON_RESTART_ALL_GUARD_TTL_SEC,
            );
        await this.queue.addBulk(
            chunks.map((chunkTargets, index) => ({
                name: POZVON_JOBS.restartAllChunk,
                data: {
                    domain,
                    runId,
                    targets: chunkTargets,
                    index,
                    total: chunks.length,
                },
                opts: { removeOnComplete: true, removeOnFail: true },
            })),
        );
        this.logger.log(
            `[pozvon][пачка] ${domain} ${runId}: клиентов ${targets.length}, частей ${chunks.length}`,
            { domain, runId },
        );
    }

    /** Часть отработала. Последняя — снимает защиту. */
    async chunkDone(job: PozvonRestartAllChunkJob): Promise<void> {
        const client = this.redis.getClient();
        const done = await client.incr(this.doneKey(job.domain, job.runId));
        this.logger.log(
            `[pozvon][пачка] ${job.domain} ${job.runId}: часть ${job.index + 1}/${job.total} готова ` +
                `(всего готово ${done})`,
            { domain: job.domain, runId: job.runId },
        );
        if (done >= job.total) {
            await client.del(this.doneKey(job.domain, job.runId));
            await this.release(job.domain, job.runId);
            this.logger.log(
                `[pozvon][пачка] ${job.domain} ${job.runId}: пачка завершена`,
                {
                    domain: job.domain,
                    runId: job.runId,
                },
            );
        }
    }

    /** Снять защиту — только свою: чужой прогон не трогаем. */
    private async release(domain: string, runId: string): Promise<void> {
        const client = this.redis.getClient();
        const current = await client.get(this.guardKey(domain));
        if (current === runId) await client.del(this.guardKey(domain));
    }

    private guardKey(domain: string): string {
        return `${GUARD_PREFIX}:${domain.replace(/\./g, '_')}`;
    }

    private doneKey(domain: string, runId: string): string {
        return `${this.guardKey(domain)}:done:${runId}`;
    }
}
