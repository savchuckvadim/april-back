import { Logger } from '@nestjs/common';
import { BitrixService } from '@lib/bitrix';
import {
    AiService,
    TranscriptionPipelineView,
    TranscriptionStoreService,
} from '@lib/call-lib';
import { callMoment } from '@lib/call-lib/call-report/services/call-report-list-truth.types';
import type {
    CallReportDealFamily,
    CallReportDealFamilyService,
} from '@lib/call-lib/call-report/services/call-report-deal-family.service';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import type { CallPassport } from '../call-context-builder.service';
import { CALL_HISTORY_LOOKUP_LIMIT } from '../call-context-history.const';
import { buildCallHistoryParts } from '../call-context-history.util';
import { familyResolveArgsOf } from '../call-family-context.util';
import {
    CLIENT_STORY_READ_LIMIT,
    type CallFamilyHolder,
} from './client-story.types';
import { presentationCallDate } from './client-story-calls.util';
import {
    clientStoryCrmRefs,
    clientStoryEntityRefs,
    clientStoryLinks,
    hasFamilyDeals,
    type ClientStoryLink,
    type ClientStoryOwnerRefs,
} from './client-story-links.util';
import { ClientStoryListsReader } from './client-story-lists.reader';
import {
    lastPresentationDate,
    storyRecordsBefore,
    toCallReport,
    toOrigin,
    toStoryItems,
} from './client-story-select.util';

/** Зависимости шага — сервисы сборщика паспорта. */
export interface ClientStoryStepDeps {
    dealFamily: CallReportDealFamilyService;
    transcriptionStore: TranscriptionStoreService;
    aiService: AiService;
    logger: Logger;
}

/**
 * Контекст работы с клиентом в паспорте звонка (правило разбора портала
 * client_story): запись менеджера об этом звонке, хронология по связке
 * сделок, был ли раньше показ и прошлые звонки всей связки.
 *
 * НЕ @Injectable: создаётся `new` на ОДНУ сборку паспорта и только при
 * включённом правиле — состояние сборки (связка, прочитана ли хронология)
 * живёт в экземпляре, а не в синглтоне сборщика. Без правила шага нет, и
 * паспорт собирается побайтно как раньше, без единого лишнего чтения.
 *
 * Чтения Битрикса сверх прежних: связка — ответ раскладки, уже полученный
 * шагом кодов основной сделки (иначе один вызов раскладки, его ответ
 * запоминает сама раскладка); списки — не больше двух чтений. Fail-open:
 * любая ошибка — строка в журнал и паспорт без этих полей.
 */
export class CallClientStoryStep {
    private family: CallReportDealFamily | null = null;
    /** Хронология прочитана и связка найдена — «показа не было» можно утверждать. */
    private storyKnown = false;
    /** Дата проведённой презентации из хронологии; не нашли — undefined. */
    private shownInStory: string | null | undefined;
    /** Дата прошлого звонка связки типа «Презентация»; нет — undefined. */
    private shownInCalls: string | null | undefined;

    constructor(private readonly deps: ClientStoryStepDeps) {}

    /** Связка и списки отчётности: запись этого звонка, хронология, начало. */
    async readLists(
        bitrix: BitrixService,
        portal: PortalModel,
        row: TranscriptionPipelineView,
        passport: CallPassport,
        callType: string | null,
        holder: CallFamilyHolder,
    ): Promise<void> {
        try {
            this.family = await this.familyOf(row, passport, callType, holder);
            const links = this.linksOf(row, passport);
            const callAt = callMoment(row.callStartedAt);
            if (!links.length || callAt === null) return;
            const lists = await new ClientStoryListsReader(bitrix, portal).read(
                clientStoryCrmRefs(links),
                callAt,
                row.userId,
            );
            const callReport = toCallReport(lists.selection);
            if (callReport) passport.callReport = callReport;
            if (lists.history === null) return;
            this.warnIfPageFull(lists.history.length, row);
            const before = storyRecordsBefore(
                lists.history,
                callAt,
                portal.getTimezone(),
                [lists.selection.report, lists.selection.plan],
            );
            passport.story = toStoryItems(before);
            const origin = toOrigin(before);
            if (origin) passport.origin = origin;
            this.shownInStory = lastPresentationDate(before);
            this.storyKnown = hasFamilyDeals(this.family);
        } catch (error) {
            this.deps.logger.warn(
                `Паспорт: история клиента не собрана (${row.domain}): ${(error as Error).message}`,
            );
        }
    }

    /**
     * Прошлые звонки всей связки (своя карточка + сделки раскладки) и итог
     * «был ли показ раньше». Записи того же разговора отсеиваются, как в
     * истории своей карточки.
     */
    async fillHistory(
        row: TranscriptionPipelineView,
        passport: CallPassport,
    ): Promise<void> {
        const links = this.linksOf(row, passport);
        try {
            if (row.domain && links.length) {
                await this.readCalls(row, passport, links);
            }
        } catch (error) {
            this.deps.logger.warn(
                `Паспорт: история звонков связки не собрана (${row.domain}): ${(error as Error).message}`,
            );
        }
        passport.shownBefore = this.shownBefore();
    }

    private async readCalls(
        row: TranscriptionPipelineView,
        passport: CallPassport,
        links: readonly ClientStoryLink[],
    ): Promise<void> {
        const previous =
            await this.deps.transcriptionStore.findRecentByEntities(
                row.domain ?? '',
                clientStoryEntityRefs(links),
                row.id,
                CALL_HISTORY_LOOKUP_LIMIT,
            );
        if (!previous.length) return;
        const records = await this.deps.aiService.findByTranscriptionIds(
            previous.map(item => item.id),
        );
        const { history, reserve } = buildCallHistoryParts(previous, records);
        passport.history = history;
        if (reserve.length) passport.historyReserve = reserve;
        this.shownInCalls = presentationCallDate({
            previous,
            kept: [...history, ...reserve],
            records,
            callStartedAt: row.callStartedAt,
        });
    }

    /**
     * Список читается одной страницей: полная страница — записей могло быть
     * больше, хронология неполная. Строка в журнал, чтобы это было видно.
     */
    private warnIfPageFull(
        count: number,
        row: TranscriptionPipelineView,
    ): void {
        if (count < CLIENT_STORY_READ_LIMIT) return;
        this.deps.logger.warn(
            `Паспорт: «ОП История» по клиенту прочитана одной страницей (${count} записей) — хронология может быть неполной (${row.domain}, расшифровка ${row.id})`,
        );
    }

    private shownBefore(): CallPassport['shownBefore'] {
        const date = this.shownInStory ?? this.shownInCalls;
        if (
            this.shownInStory !== undefined ||
            this.shownInCalls !== undefined
        ) {
            return { status: 'yes', date: date ?? null };
        }
        return { status: this.storyKnown ? 'no' : 'unknown' };
    }

    /** Ответ раскладки этой сборки; не спрашивали — один вызов раскладки. */
    private async familyOf(
        row: TranscriptionPipelineView,
        passport: CallPassport,
        callType: string | null,
        holder: CallFamilyHolder,
    ): Promise<CallReportDealFamily | null> {
        if (holder.value) return holder.value;
        if (!row.domain) return null;
        const args = familyResolveArgsOf(passport, row, callType);
        holder.value = await this.deps.dealFamily.resolve(
            row.domain,
            args.dealId,
            args.context,
        );
        return holder.value;
    }

    private linksOf(
        row: TranscriptionPipelineView,
        passport: CallPassport,
    ): ClientStoryLink[] {
        return clientStoryLinks(ownerOf(row, passport), this.family);
    }
}

/** Своя карточка звонка: из паспорта, CRM не прочиталась — из строки. */
function ownerOf(
    row: TranscriptionPipelineView,
    passport: CallPassport,
): ClientStoryOwnerRefs {
    if (passport.entityType && passport.entityId) return passport;
    const entityId = Number(row.entityId);
    const entityType =
        row.entityType === 'deal' || row.entityType === 'lead'
            ? row.entityType
            : null;
    return Number.isFinite(entityId) && entityId > 0 && entityType
        ? { entityType, entityId }
        : { entityType: null, entityId: null };
}
