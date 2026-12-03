import {
    stitchConversation,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import {
    findConversationChain,
    newCheckRun,
    noteOverlong,
    noteSpend,
    type ConversationAssemblyDeps,
} from './conversation-assembly.util';
import type { ConversationCandidate } from './conversation-chain.util';
import type { ConversationCheckRun } from './conversation-check-run';
import { formatConversationLog } from './conversation-log.util';
import {
    appliedSearchScopeOf,
    usableRowsAround,
} from './conversation-rows.util';
import { CONVERSATION_MIN_RECORDS } from './conversation-service.const';
import type { ConversationSettings } from './conversation-settings.util';
import { runShadowCheck } from './conversation-shadow-check';
import { ConversationShadowTasks } from './conversation-shadow-tasks';
import type { ConversationResolution } from './conversation-source.types';
import {
    conversationSourceOf,
    recordSourceOf,
} from './conversation-source.util';

/**
 * Сборка разговора для первичного разбора (склейка записей): якорь →
 * кандидаты из хранилища → цепочка (одна и та же от любой её записи) →
 * проверка пар моделью → склейка.
 *
 * Режим перезвона из другой карточки:
 * - `off` — кандидаты только своей сущности, как до него;
 * - `shadow` — склеивается ровно то же, что при `off` (тот же запрос, та же
 *   цепочка); после этого запускается теневая проверка (runShadowCheck) —
 *   без ожидания: результат возвращается сразу, тень пишет только в журнал;
 * - `on` — кандидаты по всем сущностям менеджера, склеивается цепочка со
 *   сцепленными записями других карточек.
 *
 * Не `@Injectable`: создаётся сервисом, состояния на звонок нет (ответы и
 * счётчики — в ConversationCheckRun, свой на каждый вызов; теневые проверки
 * в полёте — в ConversationShadowTasks). Bitrix не нужен.
 */
export class ConversationAssembler {
    private readonly shadows: ConversationShadowTasks;

    constructor(private readonly deps: ConversationAssemblyDeps) {
        this.shadows = new ConversationShadowTasks(deps.logger);
    }

    /** Разговор с записью `anchorId`; склейки нет — null. */
    async assemble(
        domain: string,
        anchorId: number,
        settings: ConversationSettings,
    ): Promise<ConversationResolution | null> {
        const anchor = await this.deps.reader.read(anchorId);
        if (anchor === null) return null;
        const resolution = await this.applied(domain, anchor, settings);
        if (settings.otherEntityMode === 'shadow') {
            this.shadows.start(() =>
                runShadowCheck(this.deps, domain, anchor, settings),
            );
        }

        return resolution;
    }

    /** Теневые проверки, запущенные до вызова, завершились (для тестов). */
    shadowsSettled(): Promise<void> {
        return this.shadows.settled();
    }

    /**
     * Применяемый результат: соседи по сущности якоря (при `on` — по всем
     * сущностям менеджера), цепочка, проверка моделью и склейка.
     */
    private async applied(
        domain: string,
        anchor: TranscriptionPipelineView,
        settings: ConversationSettings,
    ): Promise<ConversationResolution | null> {
        const found = await findConversationChain(
            this.deps,
            domain,
            anchor,
            settings,
            appliedSearchScopeOf(settings.otherEntityMode),
        );
        if (found === null) return null;
        const anchorId = Number(anchor.id);
        const { logger } = this.deps;
        noteOverlong(logger, domain, anchorId, found.chain, false);
        const run = newCheckRun(this.deps, domain, found.stored);
        const { records } = found.chain;
        const resolution =
            records.length < CONVERSATION_MIN_RECORDS
                ? null
                : await this.confirmAndStitch(domain, anchor, records, run);
        if (resolution === null) {
            noteSpend(logger, domain, anchorId, run, 'miss');
        }

        return resolution;
    }

    /**
     * Соседние записи проверяются моделью, подтверждённые склеиваются. Меньше
     * двух подтверждённых записей — `null`.
     */
    private async confirmAndStitch(
        domain: string,
        anchor: TranscriptionPipelineView,
        applied: readonly ConversationCandidate[],
        run: ConversationCheckRun,
    ): Promise<ConversationResolution | null> {
        const anchorId = Number(anchor.id);
        const rows = await this.deps.reader.readMany(
            applied.map(candidate => candidate.transcriptionId),
            anchor,
        );
        const around = usableRowsAround(
            rows,
            applied.findIndex(item => item.transcriptionId === anchorId),
        );
        if (around === null) return null;
        const { from, to } = await run.confirmAround(
            around.rows,
            around.anchorIndex,
        );
        const confirmed = around.rows.slice(from, to + 1);
        if (confirmed.length < CONVERSATION_MIN_RECORDS) return null;

        const stitched = stitchConversation(confirmed.map(recordSourceOf));
        const { records } = stitched;
        this.deps.logger.log(
            formatConversationLog({
                domain,
                transcriptionIds: records.map(record => record.transcriptionId),
                gapsSec: records.slice(1).map(record => record.gapSec),
                requests: run.requestsSent,
                cacheHits: run.cacheHits,
            }),
        );
        const mainId = records[records.length - 1].transcriptionId;

        return {
            rows: confirmed,
            mainId,
            anchorIsMain: mainId === anchorId,
            source: conversationSourceOf(stitched),
            completions: run.completions,
        };
    }
}
