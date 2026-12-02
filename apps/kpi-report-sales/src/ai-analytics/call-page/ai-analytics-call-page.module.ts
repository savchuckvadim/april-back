import { Module } from '@nestjs/common';
import { PBXModule } from 'src/modules/pbx/pbx.module';
import { RedisModule } from '@/core/redis/redis.module';
import { PortalSessionModule } from '@lib/auth';
import {
    AiModule,
    CallPageLinkModule,
    TranscriptionStoreModule,
} from '@lib/call-lib';
import { PortalViewReaderModule } from '../../portal-view/portal-view-reader.module';
import { AiAnalyticsCoreModule } from '../core/ai-analytics-core.module';
import { AiAnalyticsCallReviewStore } from '../store/ai-analytics-call-review.store';
import { CallPageLinksController } from './call-page-links.controller';
import { CallPageLinksUseCase } from './call-page-links.use-case';
import { PbxAicallSmartModule } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import { CallPageViewerResolver } from './call-page-viewer.resolver';
import { PortalStoreModule } from '@lib/portal-lib/store/portal-store.module';
import { CallPageAudioService } from './call-page-audio.service';
import { CallPageCallResolver } from './call-page-call.resolver';
import { CallPageConversationService } from './call-page-conversation.service';
import { CallPageLeadAccess } from './call-page-lead.access';
import { CallPageLeadController } from './call-page-lead.controller';
import { CallPageLeadUseCase } from './call-page-lead.use-case';
import { CallPageManagerNameService } from './call-page-manager-name.service';
import { CallPageSpeakerLabelsService } from './call-page-speaker-labels.service';
import { CallPageController } from './call-page.controller';
import { CallPageUseCase } from './call-page.use-case';
import { CallReviewRateLimiter } from './call-review-rate-limit';

/**
 * Срез «страница разбора звонка»: ручки `GET ai-analytics/call-page/:token`
 * (карточка) и `.../audio` (запись), личная страница руководителя
 * `.../lead/:lead` (отзывы по звонку) и `.../lead/:lead/review` (свой
 * отзыв). Поверхность API приложения растёт ровно на эти открытые роуты и
 * на выдачу ссылок спискам (ai/rules/app-api-surface.md).
 *
 * Проверка ссылки и личного ключа — `CallPageLinkModule` (общий с
 * event-sales, который ссылки выпускает), строка расшифровки —
 * `TranscriptionStoreModule` (только сервисы), отзывы руководителей —
 * записи `ais` (`AiModule`), частота сохранений — Redis (`RedisModule`),
 * портал для имени менеджера и записи — `PBXModule`, карточка разбора в
 * Битриксе — `PbxAicallSmartModule`. Разговор из нескольких записей
 * (`CallPageConversationService`) читает строки записей и их `ais` через
 * те же `TranscriptionStoreModule` и `AiModule`. Собственный @Module по правилу
 * владения общими файлами: корневой модуль его только импортирует.
 *
 * Вид разбора портала — читатель «Вида отчёта» из `PortalViewReaderModule`,
 * как в срезе списка, без импорта `PortalViewModule` с его контроллером.
 */
@Module({
    imports: [
        PBXModule,
        // Периметр видимости менеджеров, обратная связь, кэш и сессия
        // портала — для ссылок спискам «Отчёта» и права на отзыв.
        AiAnalyticsCoreModule,
        PortalSessionModule,
        CallPageLinkModule,
        TranscriptionStoreModule,
        PbxAicallSmartModule,
        AiModule,
        RedisModule,
        PortalViewReaderModule,
        // Настройка AI портала «разметка говорящих»: подписи «Менеджер» /
        // «Клиент» на странице — только пока она включена
        PortalStoreModule,
    ],
    controllers: [
        CallPageController,
        CallPageLinksController,
        CallPageLeadController,
    ],
    providers: [
        CallPageCallResolver,
        CallPageConversationService,
        CallPageManagerNameService,
        CallPageSpeakerLabelsService,
        CallPageAudioService,
        CallPageUseCase,
        CallPageLinksUseCase,
        AiAnalyticsCallReviewStore,
        CallReviewRateLimiter,
        CallPageLeadAccess,
        CallPageLeadUseCase,
        CallPageViewerResolver,
    ],
})
export class AiAnalyticsCallPageModule {}
