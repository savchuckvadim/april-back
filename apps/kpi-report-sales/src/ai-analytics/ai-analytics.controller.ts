import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PortalSessionProtected } from '@lib/auth';
import { AiAnalyticsCacheService } from './cache/ai-analytics-cache.service';
import {
    agendaTtlSeconds,
    buildAgendaKey,
    buildPulseKey,
    buildResetPattern,
    buildSettingsKey,
} from './cache/cache-key.util';
import {
    AI_ANALYTICS_ADMIN_ROLES,
    AI_ANALYTICS_PUSH_JOB_ID_PREFIX,
    AI_ANALYTICS_PULSE_TTL_SECONDS,
    AI_ANALYTICS_ROUTE_PREFIX,
    AI_ANALYTICS_SETTINGS_TTL_SECONDS,
    AI_ANALYTICS_SWAGGER_TAG,
} from './constants/ai-analytics.const';
import { RequesterAccessService } from './domain/access/requester-access.service';
import { applyAgendaPerimeter } from './domain/presenter/agenda.presenter';
import { applyPulsePerimeter } from './domain/presenter/pulse.presenter';
import { AgendaUseCase } from './domain/use-cases/agenda.use-case';
import { FeedbackUseCase } from './domain/use-cases/feedback.use-case';
import { PulseUseCase } from './domain/use-cases/pulse.use-case';
import { AiAnalyticsPushUseCase } from './domain/use-cases/push.use-case';
import { SettingsUseCase } from './domain/use-cases/settings.use-case';
import {
    AiAgendaDto,
    AiAgendaRequestDto,
    AiAgendaResponseDto,
} from './dto/ai-agenda.dto';
import {
    AiCacheResetRequestDto,
    AiCacheResetResponseDto,
} from './dto/ai-cache-reset.dto';
import {
    AiFeedbackListRequestDto,
    AiFeedbackListResponseDto,
} from './dto/ai-feedback-list.dto';
import {
    AiFeedbackRequestDto,
    AiFeedbackResponseDto,
} from './dto/ai-feedback.dto';
import {
    AiPulseDto,
    AiPulseRequestDto,
    AiPulseResponseDto,
} from './dto/ai-pulse.dto';
import { AiPushRequestDto, AiPushResponseDto } from './dto/ai-push.dto';
import {
    AiAnalyticsSettingsDto,
    AiSettingsGetRequestDto,
    AiSettingsResponseDto,
} from './dto/ai-settings.dto';

/**
 * AI-аналитика ОП, Фаза 1a (план 6.2–6.5): синхронные ручки с кэшем на домен
 * и проверкой прав по структуре отделов (requesterUserId): руководитель —
 * периметр, менеджер без headOf — 403 на чтении, пока не включена
 * ai_analytics_self_view_enabled; settings/get — всем; сброс кэша — cup|op;
 * ручной push — руководители. Все ручки под portal-session guard (Фаза 4).
 */
@ApiTags(AI_ANALYTICS_SWAGGER_TAG)
@Controller(AI_ANALYTICS_ROUTE_PREFIX)
export class AiAnalyticsController {
    constructor(
        private readonly access: RequesterAccessService,
        private readonly cache: AiAnalyticsCacheService,
        private readonly settingsUseCase: SettingsUseCase,
        private readonly pulseUseCase: PulseUseCase,
        private readonly agendaUseCase: AgendaUseCase,
        private readonly feedbackUseCase: FeedbackUseCase,
        private readonly pushUseCase: AiAnalyticsPushUseCase,
    ) {}

    @PortalSessionProtected()
    @Post('settings/get')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Настройки и готовность AI-аналитики',
        description:
            'Флаги портала (ai_analytics_*), есть ли разборы за 30 дней ' +
            '(pipelineEnabled), режим готовности по объёму истории, типы звонков ' +
            'из карты алфавитов, дата сопоставимости версий, РОПы, день начала ' +
            'AI-разбора на портале (analysisSince). Кэш 300 с.',
    })
    @ApiBody({ type: AiSettingsGetRequestDto })
    @ApiOkResponse({ type: AiSettingsResponseDto })
    async getSettings(
        @Body() dto: AiSettingsGetRequestDto,
    ): Promise<AiSettingsResponseDto> {
        await this.access.resolve(dto.domain, dto.requesterUserId);
        const requestKey = buildSettingsKey(dto.domain);
        const { value } = await this.cache.remember<AiAnalyticsSettingsDto>(
            requestKey,
            AI_ANALYTICS_SETTINGS_TTL_SECONDS,
            () => this.settingsUseCase.execute(dto.domain),
        );
        return { status: 'ready', requestKey, data: value };
    }

    @PortalSessionProtected()
    @Post('pulse')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Пульс дисциплины «следующий шаг с датой»',
        description:
            'Окно 5 рабочих дней до вчерашнего рабочего дня (TZ портала): доля ' +
            'разобранных звонков с назначенным шагом и датой, XmR по дневным долям ' +
            '25 рабочих дней, строки менеджеров с числом разборов не меньше ' +
            'порога портала (managerMinN, код реестра pulse_manager_min_n) и ' +
            'сигналы руководителю — ' +
            "в периметре requester'а. Менеджер без роли руководителя — 403, " +
            'если не включена ai_analytics_self_view_enabled. Кэш 1 ч.',
    })
    @ApiBody({ type: AiPulseRequestDto })
    @ApiOkResponse({ type: AiPulseResponseDto })
    async getPulse(
        @Body() dto: AiPulseRequestDto,
    ): Promise<AiPulseResponseDto> {
        const access = await this.access.resolveViewer(
            dto.domain,
            dto.requesterUserId,
        );
        const cacheDay = await this.pulseUseCase.resolveCacheDay(dto.domain);
        const requestKey = buildPulseKey(dto.domain, cacheDay);
        const { value } = await this.cache.remember<AiPulseDto>(
            requestKey,
            AI_ANALYTICS_PULSE_TTL_SECONDS,
            () => this.pulseUseCase.execute(dto.domain),
        );
        return {
            status: 'ready',
            requestKey,
            data: applyPulsePerimeter(value, access),
        };
    }

    @PortalSessionProtected()
    @Post('agenda')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Повестка РОПа на неделю',
        description:
            '3 звонка прошлой полной ISO-недели (пн–вс, TZ портала) по приоритету ' +
            'риск-флаг → спорное возражение → слабый раздел, с цитатой и ссылкой ' +
            'на карточку разбора; несогласия с понедельника прошлой недели по ' +
            "момент запроса. weekKey — текущая неделя планёрки. В периметре requester'а; " +
            'менеджер без роли руководителя — 403, если не включена ' +
            'ai_analytics_self_view_enabled. Кэш — не дольше 15 минут; новое ' +
            'несогласие (disagree или отзыв с сайта) сбрасывает его сразу.',
    })
    @ApiBody({ type: AiAgendaRequestDto })
    @ApiOkResponse({ type: AiAgendaResponseDto })
    async getAgenda(
        @Body() dto: AiAgendaRequestDto,
    ): Promise<AiAgendaResponseDto> {
        const access = await this.access.resolveViewer(
            dto.domain,
            dto.requesterUserId,
        );
        const now = new Date();
        const { weekKey, timeZone } = await this.agendaUseCase.resolveWeek(
            dto.domain,
            now,
        );
        const requestKey = buildAgendaKey(dto.domain, weekKey);
        const { value } = await this.cache.remember<AiAgendaDto>(
            requestKey,
            agendaTtlSeconds(now, timeZone),
            () => this.agendaUseCase.execute(dto.domain, { now }),
        );
        return {
            status: 'ready',
            requestKey,
            data: applyAgendaPerimeter(value, access),
        };
    }

    @PortalSessionProtected({ viewAs: false })
    @Post('feedback')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Обратная связь по витрине',
        description:
            'Пишет реакцию (view/useful/not_useful/disagree/alert_handled) в ais ' +
            'от имени requesterUserId. Менеджер без роли руководителя пишет только ' +
            'за себя; руководитель — за менеджера своего периметра; alert_handled ' +
            '— только руководителям. useful/not_useful — одна оценка на автора, ' +
            'объект и день портала (смена оценки замещает прежнюю).',
    })
    @ApiBody({ type: AiFeedbackRequestDto })
    @ApiOkResponse({ type: AiFeedbackResponseDto })
    async addFeedback(
        @Body() dto: AiFeedbackRequestDto,
    ): Promise<AiFeedbackResponseDto> {
        const access = await this.access.resolve(
            dto.domain,
            dto.requesterUserId,
        );
        const data = await this.feedbackUseCase.add(dto, access);
        return {
            status: 'ready',
            requestKey: `${dto.domain}:feedback:${dto.kind}:${dto.object}`,
            data,
        };
    }

    @PortalSessionProtected()
    @Post('feedback/list')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Список обратной связи за период',
        description:
            'Записи ais типа ai-analytics-feedback по домену и периоду (даты в TZ ' +
            'портала), опционально по менеджеру, плюс доля несогласий. Только ' +
            'пользовательские реакции: служебные alert_sent, digest_sent, ' +
            'agenda_sent и rop_mark не отдаются. Список по всем менеджерам — ' +
            'только руководителям и в их периметре (записи без менеджера — ' +
            'только cup); менеджер видит только свои строки и лишь при ' +
            'ai_analytics_self_view_enabled (иначе 403).',
    })
    @ApiBody({ type: AiFeedbackListRequestDto })
    @ApiOkResponse({ type: AiFeedbackListResponseDto })
    async listFeedback(
        @Body() dto: AiFeedbackListRequestDto,
    ): Promise<AiFeedbackListResponseDto> {
        const access = await this.access.resolveViewer(
            dto.domain,
            dto.requesterUserId,
        );
        if (dto.managerId === undefined) this.access.assertLeader(access);
        const data = await this.feedbackUseCase.list(dto, access);
        return {
            status: 'ready',
            requestKey: `${dto.domain}:feedback-list:${dto.from}_${dto.to}_${dto.managerId ?? 'all'}`,
            data,
        };
    }

    @PortalSessionProtected({ viewAs: false })
    @Post('cache/reset')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Сброс кэша AI-аналитики по домену',
        description:
            'Удаляет ключи кэша модуля: scope=pulse|agenda|settings|overview|' +
            'attention|kpi-month|plans — соответствующий раздел, all (по ' +
            'умолчанию) — всё, включая периметры доступа. Только руководители ' +
            'уровня cup|op.',
    })
    @ApiBody({ type: AiCacheResetRequestDto })
    @ApiOkResponse({ type: AiCacheResetResponseDto })
    async resetCache(
        @Body() dto: AiCacheResetRequestDto,
    ): Promise<AiCacheResetResponseDto> {
        const access = await this.access.resolve(
            dto.domain,
            dto.requesterUserId,
        );
        this.access.assertLeader(access, AI_ANALYTICS_ADMIN_ROLES);
        const pattern = buildResetPattern(dto.domain, dto.scope ?? 'all');
        const deletedCount = await this.cache.resetByPattern(pattern);
        return { deletedCount, pattern };
    }

    @PortalSessionProtected({ viewAs: false })
    @Post('push')
    @HttpCode(200)
    @ApiOperation({
        summary:
            'Ручной запуск push-рассылки (повестка / утренний разбор / сводный дайджест)',
        description:
            'Синхронно выполняет тот же код, что и крон (по часовому поясу ' +
            'портала из ai_analytics_calendar: пн 08:30 повестка РОПам, ' +
            'ежедневно 08:00 дайджест каждому менеджеру и сводный дайджест ' +
            'по всем менеджерам адресатам из ' +
            'ai_analytics_digest_all_user_ids): kind=agenda|digest|digest_all, ' +
            'date — день запуска в TZ портала (по умолчанию сегодня), recipients — ' +
            'кому отправить вместо получателей по настройкам (тест «отправить ' +
            'себе»; отметки доставки при этом не пишутся). Только руководители.',
    })
    @ApiBody({ type: AiPushRequestDto })
    @ApiOkResponse({ type: AiPushResponseDto })
    async push(@Body() dto: AiPushRequestDto): Promise<AiPushResponseDto> {
        const access = await this.access.resolve(
            dto.domain,
            dto.requesterUserId,
        );
        this.access.assertLeader(access);
        const data = await this.pushUseCase.execute({
            domain: dto.domain,
            kind: dto.kind,
            date: dto.date,
            recipients: dto.recipients,
        });
        return {
            status: 'ready',
            requestKey: `${AI_ANALYTICS_PUSH_JOB_ID_PREFIX}:${data.kind}:${dto.domain}:${data.date}`,
            data,
        };
    }
}
