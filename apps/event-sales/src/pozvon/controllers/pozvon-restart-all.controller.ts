import { Body, Controller, Logger, Post, Query } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { BxWebHookDto } from '@lib/bitrix/dto/bx-webhook.dto';
import { BackgroundCalls } from '@lib/core/call-context';
import {
    PozvonLaunchResponseDto,
    PozvonRestartAllQueryDto,
} from '../dto/pozvon.dto';
import { PozvonRestartAllService } from '../services/pozvon-restart-all.service';
import { PozvonRunService } from '../services/pozvon-run.service';

/**
 * «Перезапустить всех» — вся стадия прозвона и «Дозвон» портала. Отдельной
 * ручкой от запуска из сущности: у неё своя очередь и своя защита от
 * двойного нажатия, а запуск из БП без параметров не должен случайно
 * погнать по кругу всю стадию.
 */
@ApiTags('Event Sales Pozvon')
@BackgroundCalls()
@Controller('event-sales-hook')
export class PozvonRestartAllController {
    private readonly logger = new Logger(PozvonRestartAllController.name);

    constructor(
        private readonly restartAll: PozvonRestartAllService,
        private readonly runService: PozvonRunService,
    ) {}

    @Post('pozvon-restart-all')
    @ApiOperation({
        summary:
            'Перезапустить робота по всем клиентам в «Прозвоне» и «Дозвоне»',
        description:
            'Пачка уходит в свою очередь и режется на части по 50 компаний; ' +
            'каждая часть держит очередь портала только на свою запись, ' +
            'поэтому запуски из сущностей идут между частями. Клиента, ' +
            'ушедшего из стадий прозвона за время пачки, она не отправляет ' +
            'заново. Второй запуск, пока первый идёт, отклоняется ' +
            '(`accepted: false`). `mode=preview` — разбор всей пачки сразу, ' +
            'без записи; на тысячах сделок ответ может идти минуты.',
    })
    @ApiBody({
        type: BxWebHookDto,
        description:
            'Тело хука Bitrix. Используется только `auth.domain` — портал.',
    })
    @ApiOkResponse({ type: PozvonLaunchResponseDto })
    async restart(
        @Body() body: BxWebHookDto,
        @Query() dto: PozvonRestartAllQueryDto,
    ): Promise<PozvonLaunchResponseDto> {
        const domain = body.auth.domain;
        const mode = dto.mode ?? 'write';
        this.logger.log(
            `[pozvon] POST pozvon-restart-all domain=${domain} mode=${mode}`,
            {
                domain,
            },
        );
        if (mode === 'preview') {
            const plan = await this.runService.preview(domain, 'restart-all');
            return {
                accepted: true,
                domain,
                mode,
                message: 'Разбор пачки без записи.',
                launchId: null,
                plan,
            };
        }
        const result = await this.restartAll.accept(domain);
        return {
            accepted: result.accepted,
            domain,
            mode,
            message: result.message,
            launchId: result.runId,
            plan: null,
        };
    }
}
