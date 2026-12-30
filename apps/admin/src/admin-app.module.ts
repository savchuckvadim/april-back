import { Module } from '@nestjs/common';
import { AdminClientModule } from './client/client.module';
import { DeletionAdminModule } from './deletion/deletion-admin.module';
import { AdminAppModule } from './app/app.module';
import { AdminPortalModule } from './portal/portal.module';
import { PortalBitrixLoadModule } from './portal/bitrix-load/portal-bitrix-load.module';
import { PortalSourceCheckModule } from './portal/source-check/portal-source-check.module';
import { BtxDealModule } from './portal/btx-deals/btx-deal.module';
import { BtxLeadModule } from './portal/btx-leads/btx-lead.module';
import { BtxCompanyModule } from './portal/btx-companies/btx-company.module';
import { BtxContactModule } from './portal/btx-contacts/btx-contact.module';
import { BtxRpaModule } from './portal/btx-rpas/btx-rpa.module';
import { BitrixFieldModule } from './portal/bitrixfields/bitrixfield.module';
import { SmartModule } from './portal/smarts/smart.module';
import { SkapImportAdminModule } from './skap/skap-import-admin.module';
import { DataImportAdminModule } from './data-import/data-import-admin.module';
import { DealAuditAdminModule } from './deal-audit/deal-audit-admin.module';
import { BxRqModule } from './portal/bx-rqs/bx-rq.module';
import { TimezoneModule } from './portal/timezones/timezone.module';
import { ContractModule } from './garant/contracts/contract.module';
import { MeasureModule } from './garant/measures/measure.module';
import { PortalMeasureModule } from './portal/portal-measures/portal-measure.module';
import { PortalContractModule } from './portal/portal-contracts/portal-contract.module';
import { AdminGarantRegionModule } from './garant/regions/admin-garant-region.module';
import { AdminGarantComplectModule } from './garant/complect/admin-garant-complect.module';
import { AdminGarantSupplyModule } from './garant/supply/admin-garant-supply.module';
import { AdminGarantInfogroupModule } from './garant/info-group/admin-garant-infogroup.module';
import { AdminGarantInfoblockModule } from './garant/infoblock/admin-garant-infoblock.module';
import {
    PortalCategoryModule,
    PortalCategoryAdminModule,
} from '@lib/portal-lib/pbx-domain/category';
// Админ-слои PBX-сущностей PortalDB: контроллеры живут ТОЛЬКО здесь,
// чтобы не торчать в Swagger event-sales и других приложений
// (ai/rules/app-api-surface.md).
import { PortalLeadAdminModule } from '@lib/portal-lib/pbx-domain/portal-lead';
import { PortalContactAdminModule } from '@lib/portal-lib/pbx-domain/portal-contact';
import { PortalCompanyAdminModule } from '@lib/portal-lib/pbx-domain/portal-company';
import { PortalDealAdminModule } from '@lib/portal-lib/pbx-domain/portal-deal';
import { PortalSmartAdminModule } from '@lib/portal-lib/pbx-domain/portal-smart';
import { PortalStoreAdminModule } from '@lib/portal-lib/store/portal-store.admin.module';
import { VendorSettingsModule } from '@lib/portal-lib/store/vendor-settings/vendor-settings.module';
import { VendorSettingsAdminModule } from './vendor-settings/vendor-settings-admin.module';
import { MailSettingsAdminModule } from './mail-settings/mail-settings-admin.module';
import { WidgetsAdminModule } from './widgets/widgets-admin.module';
import { RenewalOfferLinkAdminModule } from '@lib/renewal-offer';
import {
    AiAdminModule,
    CallPageLinkAdminModule,
    KnowledgeBudgetAdminModule,
    TranscriptionAdminModule,
} from '@lib/call-lib';
import { MethodologyAdminModule } from '@lib/call-lib/call-report/methodology';
import { MethodologyAssistAdminModule } from './methodology-assist/methodology-assist-admin.module';
import { MethodologyPreviewAdminModule } from './methodology-preview/methodology-preview-admin.module';
import { AnalysisPreviewAdminModule } from './analysis-preview/analysis-preview-admin.module';
import { CallCatchUpAdminModule } from './call-catch-up/call-catch-up-admin.module';
import { EventReportJournalAdminModule } from './event-report-journal/event-report-journal-admin.module';
import { AiRagAdminModule } from '@lib/ai-rag';
import { SalesAiAnalyticsAdminModule } from '@lib/sales-ai-analytics';
import { KpiDayStoreAdminModule } from '@lib/kpi-day-store';
import { KpiSheetAdminModule } from '@lib/kpi-sheet';
import { KpiTaskStoreAdminModule } from '@lib/kpi-task-store';
import { AdminGarantPackageModule } from '@lib/garant/package';
import { AdminGarantProfPriceModule } from '@lib/garant/price';
// Легаси-контроллеры справочников Гаранта (`/region`, `/portal-region/*`,
// `/complect`, `/contracts`, `/supply`, `/infoblock`, `/infogroup`): живут
// только в админке, под её глобальным гардом. Сервисные модули Гаранта их
// не регистрируют, поэтому konstructor их не публикует.
import { RegionAdminModule } from '@lib/garant/region';
import { ComplectAdminModule } from '@lib/garant/complect';
import { ContractAdminModule } from '@lib/garant/contract';
import { SupplyAdminModule } from '@lib/garant/supply';
import { InfoblockAdminModule } from '@lib/garant/infoblock';
import { InfogroupAdminModule } from '@lib/garant/infogroup';
import { CatalogTableAdminModule } from '@lib/garant/catalog-table';
import { CatalogSeedAdminModule } from '@lib/garant/catalog-install';
import { ProviderAdminModule } from '@lib/portal-lib/konstructor/provider';
import { PortalKeysAdminModule } from '@lib/portal-lib/store/keys/portal-keys.admin.module';
import { PortalAiSettingsAdminModule } from '@lib/portal-lib/store/ai-settings/portal-ai-settings.admin.module';
import { PortalAiProvidersAdminModule } from './portal/ai-providers/ai-providers.module';
import { LlmPromptAdminModule } from './llm-prompt/llm-prompt-admin.module';
import { PortalAppSettingsAdminModule } from '@lib/portal-lib/store/app-settings/portal-app-settings.admin.module';
import { PortalQuestionnairesAdminModule } from '@lib/portal-lib/store/questionnaires/portal-questionnaires.admin.module';
import { PortalBadgesAdminModule } from '@lib/portal-lib/store/badges/portal-badges.admin.module';
import { VendorSuperUserAdminModule } from '@lib/bx-department/vendor-super-user.admin.module';
import { PortalEmployeesAdminModule } from '@lib/bx-department/portal-employees.admin.module';
import { AdminQuestionnairesModule } from './portal/questionnaires/questionnaires.module';
import { AdminDealStagesModule } from './portal/deal-stages/deal-stages.module';
import { MarketplaceModerationModule } from './marketplace-moderation/marketplace-moderation.module';
import { BitrixAppSecretsModule } from './bitrix-app-secrets/bitrix-app-secrets.module';
import { MaintenanceModule } from './maintenance';
import { OfferLettersAdminModule } from './konstructor/offer-letters/offer-letters-admin.module';
import { AdminInvoicesModule } from './konstructor/invoices/admin-invoices.module';
import { AdminOnecModule } from './konstructor/onec/admin-onec.module';
import { HooksAdminModule } from '@lib/portal-lib/hooks';
import { SupportMonitorAdminModule } from '@lib/support';
import { LogsAdminModule } from '@lib/logger/query';
import { CabinetAdminModule } from '@lib/cabinet';
import {
    SiteArticlesAdminModule,
    SiteMediaAdminModule,
    SiteMediaLibraryAdminModule,
} from '@lib/site-content';

@Module({
    imports: [
        AdminClientModule,
        // Удаление портала и клиента (26.12.2026): только пустых, с проверкой,
        // что к ним ничего не привязано.
        DeletionAdminModule,
        AdminAppModule,
        AdminPortalModule,
        PortalBitrixLoadModule,
        // Сверка карты портала Laravel со своей сборкой перед переводом портала
        // (настройка portal_source): только чтение.
        PortalSourceCheckModule,
        BtxDealModule,
        BtxLeadModule,
        BtxCompanyModule,
        BtxContactModule,
        BtxRpaModule,
        BitrixFieldModule,
        SmartModule,
        SkapImportAdminModule,
        DataImportAdminModule,
        DealAuditAdminModule,
        BxRqModule,
        TimezoneModule,
        PortalCategoryModule,
        PortalCategoryAdminModule,
        PortalLeadAdminModule,
        PortalContactAdminModule,
        PortalCompanyAdminModule,
        PortalDealAdminModule,
        PortalSmartAdminModule,
        PortalStoreAdminModule,
        ContractModule,
        MeasureModule,
        PortalMeasureModule,
        PortalContractModule,
        AdminGarantRegionModule,
        AdminGarantComplectModule,
        AdminGarantSupplyModule,
        AdminGarantInfogroupModule,
        AdminGarantInfoblockModule,
        // Звонки/AI: админ-CRUD транскрибаций и AI-записей (без инфраструктуры
        // транскрибации — только store-сервисы поверх Prisma).
        TranscriptionAdminModule,
        // Ссылка на страницу разбора звонка: получить и отозвать
        CallPageLinkAdminModule,
        AiAdminModule,
        // Методики продаж: список доступных порталу для выбора бейджем в
        // настройках AI (встроенные + таблица ai_methodologies), 01.11.2026.
        MethodologyAdminModule,
        // База знаний в разборе: сколько знаков каждого вида помещается в
        // промпт и что обрезается (одна таблица бюджетов с разбором).
        KnowledgeBudgetAdminModule,
        // Помощник брифа методики: документ → черновик конфига через шлюз
        // моделей (нужны llm-gateway и ai-rag, которых у call-lib нет).
        MethodologyAssistAdminModule,
        // Проверка черновика методики на одном звонке: задание воркеру
        // event-sales через очередь разборов, итог из Redis.
        MethodologyPreviewAdminModule,
        // Проверка разбора с цитатами (focus-v3.4) на одном звонке без
        // записи: задание воркеру event-sales, итог из Redis.
        AnalysisPreviewAdminModule,
        // Догон звонков портала за период (подсчёт и запуск) и повторное
        // распознавание: задание воркеру event-sales, итог из Redis.
        CallCatchUpAdminModule,
        // Отчёты «Звонков» с ошибкой за 3 дня (04.12.2026): журнал, «Повторить»
        // и «Дослать KPI»; воркеры — в event-sales, общее — @lib/event-report-flow.
        EventReportJournalAdminModule,
        // База знаний RAG: документы общие и по порталам (скрипты типов
        // звонков) — управление из админки, чтение агентами через event-sales.
        AiRagAdminModule,
        // AI-аналитика ОП: аудит данных по живой БД (Фаза 0) и ручки
        // эксплуатации Фазы 3 (пересчёт и догон конвейера через общую
        // очередь sales-kpi-report, состояние прогонов, ретенция, расход
        // модели, обратная связь, золотой набор); только SUPER_USER.
        // Расчёт остаётся в воркере kpi-report-sales — админка ставит
        // джобы (решение владельца В2 от 22.09.2026).
        SalesAiAnalyticsAdminModule,
        // Хранилище показателей KPI по дням (этап 1а): состояние дней,
        // загрузка истории и перечитка через свою очередь kpi-day-store;
        // только SUPER_USER, грузит воркер kpi-report-sales.
        KpiDayStoreAdminModule,
        // Запись KPI в Google-таблицу клиента: состояние дней, список
        // порталов, «Проверить доступ», «Записать сейчас» (своя очередь
        // kpi-google-sheet, пишет воркер kpi-report-sales); только
        // SUPER_USER. Выкладывать вместе с kpi-report-sales.
        KpiSheetAdminModule,
        // Хранилище задач группы обзвона: состояние загрузки, полная
        // перечитка и перечитка открытых через свою очередь kpi-task-store;
        // только SUPER_USER, перечитывает воркер kpi-report-sales.
        // Выкладывать вместе с kpi-report-sales.
        KpiTaskStoreAdminModule,
        // Гарант/портал: админ-контроллеры, вынесенные из сервисных модулей
        // (чтобы не протекали в Swagger konstructor).
        AdminGarantPackageModule,
        AdminGarantProfPriceModule,
        // Те же пути, что раньше отдавал GarantModule: /region, /portal-region/*,
        // /complect, /contracts, /supply, /infoblock, /infogroup.
        RegionAdminModule,
        ComplectAdminModule,
        ContractAdminModule,
        SupplyAdminModule,
        InfoblockAdminModule,
        InfogroupAdminModule,
        // Каталог «Гарант»: эталонные таблицы (скачать текущее состояние,
        // поправить, загрузить обратно) и сид справочников константной сеткой.
        CatalogTableAdminModule,
        CatalogSeedAdminModule,
        ProviderAdminModule,
        PortalKeysAdminModule,
        // Настройки AI-конвейера на портал (пороги, модели, расписание).
        // Незаданные значения падают в глобальные env приложения.
        PortalAiSettingsAdminModule,
        // Чек-лист готовности провайдеров AI портала (LLM, транскрибаторы,
        // прокси за рубеж) для формы «Поставщики AI» (29.10.2026).
        PortalAiProvidersAdminModule,
        // Ручка «любой промпт любой моделью»: разовые точечные задачи теми же
        // ключами и провайдерами, что и разборы (решение владельца 01.11.2026).
        LlmPromptAdminModule,
        PortalAppSettingsAdminModule,
        // Настройки уровня вендора (прокси за рубеж, ключи AI-сервисов
        // приложения): глобальный читатель для библиотек + админ-роуты
        // страницы «Настройки April» (29.10.2026).
        VendorSettingsModule,
        VendorSettingsAdminModule,
        // Почта: настройки из админки целиком и тестовое письмо
        // (`admin/mail-settings`).
        MailSettingsAdminModule,
        // Виджеты приложения April (25.12.2026): название, адрес фронта и
        // места встройки каждого виджета и справочник мест Битрикс24 —
        // страница «Подключение» → «Виджеты приложения»; хранение — те же
        // настройки вендора.
        WidgetsAdminModule,
        // Суперпользователи April на порталах клиентов: видимость all,
        // «Смотреть как…», служебные ссылки. Раньше задавались env
        // BX_SUPER_USER_IDS без возможности править из интерфейса.
        VendorSuperUserAdminModule,
        // Сотрудники портала для выбора в настройках (07.11.2026): вместо
        // ввода Bitrix-id цифрами — список с должностью и отделами.
        PortalEmployeesAdminModule,
        // Портальный каталог анкет: состав вопросов плана и отчёта
        // задаётся из полей, которые владелец завёл в Битриксе руками.
        // CRUD и реестр — в сторе портала, источник полей и сверка
        // привязок — в AdminQuestionnairesModule (ему нужен PBXService).
        PortalQuestionnairesAdminModule,
        AdminQuestionnairesModule,
        // Живые стадии воронки сделок для настроек со стадией
        // (pick: 'bitrix-deal-stages'): стадии, заведённые владельцем
        // портала руками, в канон portal-lib не входят и адресуются
        // только настройкой с готовым «C97:UC_…».
        AdminDealStagesModule,
        // Бейджики комментария и названия события: режим «общие/свои» и
        // редактор своего набора портала (27.10.2026). Хранение — JSON-ключ
        // в portal_app_settings, миграций нет.
        PortalBadgesAdminModule,
        // Маркетплейс «Менеджер Гарант»: модерация заявок на подключение
        // (approve/block, прогресс установки) — этап 3 онбординга.
        MarketplaceModerationModule,
        // OAuth-креды приложений (bitrix_app_secrets) — источник истины
        // для рефреша маркетплейс-токенов; секреты в ответах маскируются.
        BitrixAppSecretsModule,
        // Служебные операции над общей с Laravel БД: починка пустых
        // created_at/updated_at, из-за которых python-сервис не мог разобрать
        // модель портала.
        MaintenanceModule,
        // Письма КП: CRUD писем портала и личных писем менеджеров, письмо по
        // умолчанию на область (ноябрь 2026). Временный перенос из легаси —
        // в MaintenanceModule.
        OfferLettersAdminModule,
        AdminInvoicesModule,
        AdminOnecModule,
        // Каталог хуков и автоматики ОП: теория, параметры, готовность
        // портала (поля, стадии, настройки) и мониторинг операций.
        HooksAdminModule,
        // Предпросмотр монитора линии поддержки (крон — в apps/bot)
        SupportMonitorAdminModule,
        // Журналы всех приложений из ClickHouse: сводка с выводами и строки
        LogsAdminModule,
        // Персональные ссылки на КП на следующий год: выдача, список, отзыв
        RenewalOfferLinkAdminModule,
        // Кабинет клиента-портала (07.11.2026): связь портала с организацией,
        // участники и владелец, ссылки на пароль, Telegram.
        CabinetAdminModule,
        // Картинки и видео сайта по местам кадров (09.11.2026): файлы в
        // storage/public/site-media, сайт читает их через apps/bot.
        SiteMediaAdminModule,
        // Медиатека сайта (17.11.2026): картинки, ролики и внешние видео
        // для статей всех разделов — строки site_media, файлы в разделе
        // library того же хранилища; только суперпользователь.
        SiteMediaLibraryAdminModule,
        // Статьи сайта (17.11.2026): главы ai и process-sales поверх текста
        // из кода, открытый раздел статей; черновики, версии, публикация
        // (только суперпользователь), медиа в статье.
        SiteArticlesAdminModule,
    ],
})
export class AdminAddModule {}
