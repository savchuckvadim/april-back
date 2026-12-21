import { Body, Controller, Logger, Post, Query } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { BxWebHookDto } from '@lib/bitrix/dto/bx-webhook.dto';
import { BackgroundCalls } from '@lib/core/call-context';
import { PozvonQueryDto, PozvonResponseDto } from '../dto/pozvon.dto';
import { PozvonRunLock } from '../services/pozvon/pozvon-run.lock';
import { PozvonRunService } from '../services/pozvon/pozvon-run.service';

/**
 * Прозвон роботом автодозвона (gsr, Бот Манго).
 *
 * Одна ручка на оба действия: состояние клиента читается из воронки, а не
 * из запроса. Клиент ещё не в стадии прозвона — отправляем (основная идёт
 * на сотрудника-бота в стадию прозвона, лишние основные в «Дубль»); уже в
 * ней — перезапускаем робота (стадия туда-обратно с паузой). Клиент в
 * стадии-исключении не трогается вовсе.
 *
 * Ни задачи, ни сделки ХО, ни строк KPI в этом режиме не создаётся: работу
 * ведёт робот (решение владельца 21.12.2026).
 */
@ApiTags('Event Sales Cold Hook')
@BackgroundCalls()
@Controller('event-sales-hook')
export class PozvonController {
    private readonly logger = new Logger(PozvonController.name);

    constructor(
        private readonly runService: PozvonRunService,
        private readonly lock: PozvonRunLock,
    ) {}

    @Post('pozvon-v2')
    @ApiOperation({
        summary: 'Отправить клиента в прозвон или перезапустить автодозвон',
        description:
            'Без `companyId` и `dealId` — прогон по ВСЕЙ стадии прозвона ' +
            'портала («перезапустить всех»). Что делать с каждым клиентом, ' +
            'решает его стадия: не в прозвоне — отправка, в прозвоне — ' +
            'перезапуск робота, в стадии-исключении — пропуск. Стадии ' +
            'задаются настройками портала группы «Запуск холодного ' +
            'обзвона»; стадия запуска не задана — прозвон выключен и ручка ' +
            'отвечает пояснением. Повторный запуск, пока идёт прогон по ' +
            'этому порталу, отклоняется: иначе сделки прошли бы круг смены ' +
            'стадий дважды.',
    })
    @ApiBody({
        type: BxWebHookDto,
        description:
            'Тело хука Bitrix. Используется только `auth.domain` — портал, ' +
            'на котором идёт прозвон.',
    })
    @ApiOkResponse({
        type: PozvonResponseDto,
        description:
            'Разбор пачки и итог прогона: сколько отправлено, сколько ' +
            'перезапущено, сколько пропущено. В режиме `preview` — только ' +
            'разбор, в Битрикс ничего не записывается.',
    })
    async pozvon(
        @Body() body: BxWebHookDto,
        @Query() dto: PozvonQueryDto,
    ): Promise<PozvonResponseDto> {
        const domain = body.auth.domain;
        const mode = dto.mode ?? 'write';
        this.logger.log(
            `[pozvon] POST pozvon-v2 domain=${domain} mode=${mode} ` +
                `companyId=${dto.companyId ?? '-'} dealId=${dto.dealId ?? '-'}`,
        );
        // Предпросмотр ничего не пишет — замок ему не нужен.
        if (mode === 'preview') {
            return this.runService.run(domain, dto, mode);
        }
        if (!(await this.lock.acquire(domain))) {
            return {
                domain,
                mode,
                total: 0,
                toSend: 0,
                toRestart: 0,
                skipped: 0,
                rows: [],
                warning:
                    'Прогон прозвона по этому порталу уже идёт — повторный ' +
                    'запуск отклонён, чтобы сделки не прошли смену стадий ' +
                    'дважды.',
            };
        }
        try {
            return await this.runService.run(domain, dto, mode);
        } finally {
            await this.lock.release(domain);
        }
    }
}
