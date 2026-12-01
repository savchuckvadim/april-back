import { Injectable } from '@nestjs/common';
import {
    CallPageLeadService,
    CallPageLinkService,
    TranscriptionStoreService,
} from '@lib/call-lib';
import {
    isManagerVisible,
    normalizeUserId,
    type RequesterAccess,
} from '../domain/access/perimeter.util';
import { viewerCallPageUrls } from './call-page-viewer-links.util';
import { CALL_PAGE_LINKS_MAX } from './call-page.const';

/** Ссылка на страницу разбора одного звонка. */
export interface CallPageLinkItem {
    transcriptionId: string;
    url: string;
}

/**
 * Ссылки на страницы разбора для списка звонков в приложении «Отчёт».
 * Ссылка-пропуск открывает звонок без входа, поэтому выдаётся только на
 * звонки своего портала и только тех менеджеров, которых пользователь
 * вправе видеть на витрине. Остальные номера молча пропускаются: по ответу
 * нельзя понять, существует ли чужой звонок.
 *
 * Руководителю и суперпользователю — личные ссылки, как в разделе «Разборы
 * звонков» (viewerCallPageUrls): иначе из «Внимания» и «Повестки» он
 * открывал бы разбор как аноним — без отзыва и без рекомендаций при виде
 * разбора «только руководителям».
 *
 * Только чтение базы; к Битриксу не обращается. `@Injectable` без состояния.
 */
@Injectable()
export class CallPageLinksUseCase {
    constructor(
        private readonly transcriptions: TranscriptionStoreService,
        private readonly links: CallPageLinkService,
        private readonly leads: CallPageLeadService,
    ) {}

    async execute(
        domain: string,
        transcriptionIds: readonly string[],
        access: RequesterAccess,
        requesterUserId: string,
    ): Promise<CallPageLinkItem[]> {
        const ids = [...new Set(transcriptionIds)].slice(
            0,
            CALL_PAGE_LINKS_MAX,
        );
        if (ids.length === 0) return [];
        const rows = await this.transcriptions.findLiteByIds(domain, ids);
        const allowed = rows
            .filter(row => isManagerVisible(access, row.userId))
            .map(row => row.id);
        if (allowed.length === 0) return [];
        const urls = await viewerCallPageUrls(
            { links: this.links, leads: this.leads },
            domain,
            allowed,
            { requesterId: normalizeUserId(requesterUserId), access },
        );
        // Порядок — как в запросе: фронту удобнее сопоставлять.
        return ids.flatMap(transcriptionId => {
            const url = urls.get(transcriptionId);
            return url ? [{ transcriptionId, url }] : [];
        });
    }
}
