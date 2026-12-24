import {
    BadRequestException,
    Body,
    Controller,
    Logger,
    Post,
    Query,
} from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { BxWebHookDto } from '@lib/bitrix/dto/bx-webhook.dto';
import { BackgroundCalls } from '@lib/core/call-context';
import {
    PozvonEntityQueryDto,
    PozvonLaunchResponseDto,
} from '../dto/pozvon.dto';
import { isPozvonTarget, PozvonTarget } from '../lib/pozvon-targets';
import { PozvonIntakeService } from '../services/pozvon-intake.service';
import { PozvonRunService } from '../services/pozvon-run.service';

/**
 * Прозвон из сущности — ручка для БП на компании или сделке (gsr, Бот
 * Манго). Что делать с клиентом, решает его стадия: не в прозвоне —
 * отправка, в прозвоне или «Дозвоне» — перезапуск робота, в стадии-
 * исключении — пропуск.
 */
@ApiTags('Event Sales Pozvon')
@BackgroundCalls()
@Controller('event-sales-hook')
export class PozvonEntityController {
    private readonly logger = new Logger(PozvonEntityController.name);

    constructor(
        private readonly intake: PozvonIntakeService,
        private readonly runService: PozvonRunService,
    ) {}

    @Post('pozvon')
    @ApiOperation({
        summary: 'Отправить клиента в прозвон или перезапустить робота',
        description:
            'Для БП на компании (`companyId`) или сделке (`dealId`), нужно ' +
            'что-то одно. Запуск ложится в окно тишины и очередь портала, ' +
            'как холодный обзвон: сотни запусков разом не отклоняются, а ждут ' +
            'своей очереди, повтор того же клиента в окне схлопывается. ' +
            'Ответ — факт приёма; итог — в журнале `[pozvon]` по номеру ' +
            'запуска. По клиенту остаётся одна основная: лишние открытые ' +
            'основные закрываются в «Дубль». Ни задачи, ни сделки ХО, ни ' +
            'строк KPI не создаётся — звонит робот. `mode=preview` — разбор ' +
            'клиента сразу, без записи. Перезапустить всех — ручка ' +
            '`pozvon-restart-all`.',
    })
    @ApiBody({
        type: BxWebHookDto,
        description:
            'Тело хука Bitrix. Используется только `auth.domain` — портал.',
    })
    @ApiOkResponse({ type: PozvonLaunchResponseDto })
    async launch(
        @Body() body: BxWebHookDto,
        @Query() dto: PozvonEntityQueryDto,
    ): Promise<PozvonLaunchResponseDto> {
        const domain = body.auth.domain;
        const mode = dto.mode ?? 'write';
        const target: PozvonTarget = {
            companyId: dto.companyId,
            dealId: dto.dealId,
        };
        this.logger.log(
            `[pozvon] POST pozvon domain=${domain} mode=${mode} ` +
                `companyId=${dto.companyId ?? '-'} dealId=${dto.dealId ?? '-'}`,
            { domain },
        );
        if (!isPozvonTarget(target)) {
            throw new BadRequestException(
                'Нужна компания или сделка: companyId или dealId. Перезапустить всех — ручка pozvon-restart-all.',
            );
        }
        if (mode === 'preview') {
            const plan = await this.runService.preview(domain, [target]);
            return {
                accepted: true,
                domain,
                mode,
                message: 'Разбор клиента без записи.',
                launchId: null,
                plan,
            };
        }
        const launch = await this.intake.accept(domain, target, 'hook');
        return {
            accepted: true,
            domain,
            mode,
            message: 'Запуск прозвона принят и поставлен в очередь портала.',
            launchId: launch.launchId,
            plan: null,
        };
    }
}
