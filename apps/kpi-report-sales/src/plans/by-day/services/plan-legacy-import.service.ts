import {
    Injectable,
    Logger,
    ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PBXService } from '@/modules/pbx';
import { RedisService } from '@/core/redis/redis.service';
import {
    PlansConfigService,
    type PlansByDayImportMark,
} from '../../services/plans-config.service';
import {
    PLAN_DAYS_LOG_TAG,
    PLAN_LEGACY_IMPORT_LOCK_TTL_MS,
    PLAN_LEGACY_IMPORT_POLL_MS,
    PLAN_LEGACY_IMPORT_WAIT_MS,
} from '../constants/plan-days.const';
import { legacyNormDrafts } from '../domain/plan-legacy.util';
import { PlanDaysCacheService } from './plan-days-cache.service';
import { PlanDaysRepository } from './plan-days.repository';
import { PlanLegacyTargetsReader } from './plan-legacy-targets.reader';

/** Снятие замка только своим токеном (атомарно). */
const RELEASE_LOCK_LUA =
    "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

const sleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms));

/**
 * Разовый перенос планов из полей пользователя `UF_USR_A_SALES_PLAN_*` в
 * нормы «действует всегда» (личные, месячные, ставка прежнего счёта —
 * `legacyNormDrafts`) при первом обращении к планам по дням на портале:
 * любое чтение и любая правка сначала проходят здесь, поэтому новых норм
 * до переноса не бывает.
 *
 * Отметка переноса — в envelope конфига планов (переживает Redis и
 * сохранение конфига); есть нормы, а отметки нет (потерялась) — отметка
 * восстанавливается без повторного переноса. Два процесса не переносят
 * одновременно: замок в Redis, второй ждёт отметку до 30 секунд, затем
 * 503 «идёт перенос». Подтверждённый перенос помнится в памяти процесса.
 *
 * Без bitrix-состояния: инстанс берётся на вызов через PBXService.
 */
@Injectable()
export class PlanLegacyImportService {
    private readonly logger = new Logger(PlanLegacyImportService.name);
    private readonly imported = new Set<string>();

    constructor(
        private readonly pbx: PBXService,
        private readonly redisService: RedisService,
        private readonly config: PlansConfigService,
        private readonly repository: PlanDaysRepository,
        private readonly cache: PlanDaysCacheService,
    ) {}

    /** Перенос уже был или сделан сейчас; возвращает отметку. */
    async ensureImported(
        domain: string,
        portalId: bigint,
        editorUserId: number | null = null,
    ): Promise<PlansByDayImportMark | null> {
        if (this.imported.has(domain)) return null;
        const existing = await this.settledMark(domain, portalId);
        if (existing) return existing;

        const lockKey = `kpi-plans:legacy-import:${domain}`;
        const token = randomUUID();
        const acquired = await this.redisService
            .getClient()
            .set(lockKey, token, 'PX', PLAN_LEGACY_IMPORT_LOCK_TTL_MS, 'NX');
        if (acquired !== 'OK') return this.waitForOther(domain);
        try {
            const again = await this.settledMark(domain, portalId);
            if (again) return again;
            return await this.runImport(domain, portalId, editorUserId);
        } finally {
            await this.redisService
                .getClient()
                .eval(RELEASE_LOCK_LUA, 1, lockKey, token)
                .catch((error: unknown) =>
                    this.logger.warn(
                        `${PLAN_DAYS_LOG_TAG} ${domain}: замок переноса не снят — ${(error as Error).message}`,
                    ),
                );
        }
    }

    /**
     * Отметка есть — перенос был. Отметки нет, но нормы есть — отметка
     * потерялась: восстановить без переноса (нормы не дублируются).
     */
    private async settledMark(
        domain: string,
        portalId: bigint,
    ): Promise<PlansByDayImportMark | null> {
        const mark = await this.config.getByDayImport(domain);
        if (mark) {
            this.imported.add(domain);
            return mark;
        }
        if ((await this.repository.countNorms(portalId)) === 0) return null;
        const restored: PlansByDayImportMark = {
            importedAt: new Date().toISOString(),
            norms: 0,
            users: 0,
        };
        await this.config.markByDayImport(domain, restored);
        this.logger.warn(
            `${PLAN_DAYS_LOG_TAG} ${domain}: нормы есть, отметки переноса нет — отметка восстановлена, поля не переносятся`,
        );
        this.imported.add(domain);
        return restored;
    }

    private async runImport(
        domain: string,
        portalId: bigint,
        editorUserId: number | null,
    ): Promise<PlansByDayImportMark> {
        const config = await this.config.getConfig(domain);
        const { bitrix } = await this.pbx.init(domain);
        const targets = await new PlanLegacyTargetsReader(bitrix).readAll();
        const drafts = legacyNormDrafts(
            targets,
            config.indicators,
            editorUserId,
        );
        const now = new Date();
        const norms = await this.repository.createNorms(portalId, drafts, now);
        const mark: PlansByDayImportMark = {
            importedAt: now.toISOString(),
            norms,
            users: new Set(drafts.map(draft => draft.userId)).size,
        };
        await this.config.markByDayImport(domain, mark);
        await this.cache.invalidate(domain);
        this.imported.add(domain);
        this.logger.log(
            `${PLAN_DAYS_LOG_TAG} ${domain}: перенос полей пользователя в нормы — ` +
                `норм ${mark.norms}, сотрудников ${mark.users}`,
        );
        return mark;
    }

    /** Переносит другой процесс: ждать его отметку, затем 503. */
    private async waitForOther(domain: string): Promise<PlansByDayImportMark> {
        const deadline = Date.now() + PLAN_LEGACY_IMPORT_WAIT_MS;
        while (Date.now() < deadline) {
            await sleep(PLAN_LEGACY_IMPORT_POLL_MS);
            const mark = await this.config.getByDayImport(domain);
            if (mark) {
                this.imported.add(domain);
                return mark;
            }
        }
        throw new ServiceUnavailableException(
            'Идёт перенос планов из полей пользователя в нормы — повторите через минуту.',
        );
    }
}
