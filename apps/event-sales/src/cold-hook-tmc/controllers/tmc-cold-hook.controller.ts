import { Body, Controller, Post, Query } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { BxWebHookDto } from '@lib/bitrix/dto/bx-webhook.dto';
import { annotateCallContext, BackgroundCalls } from '@lib/core/call-context';
import { coldCallCallContext } from '../../cold-hook-v2/lib/cold-call-call-context';
import {
    TmcColdCallQueryDto,
    TmcColdCallResponseDto,
} from '../dto/tmc-cold-call.dto';
import { TmcColdIntakeService } from '../services/tmc-cold-intake.service';

@ApiTags('Event Sales Cold Hook TMC')
@BackgroundCalls()
@Controller('event-sales-hook')
export class TmcColdHookController {
    constructor(private readonly intake: TmcColdIntakeService) {}

    @Post('cold-call-tmc')
    @ApiOperation({
        summary: 'Поставить холодный обзвон ТМЦ',
        description:
            'Для бизнес-процесса на компании или сделке. Создаёт одну сделку в ' +
            'воронке ТМЦ на стадии «Создан», задачу на звонок и строку ' +
            'показателей; сделки отдела продаж не создаёт. Запуск ложится в ' +
            'окно тишины и очередь портала, поэтому сотни запусков разом не ' +
            'теряются. Ответ — факт приёма, итог пишется в ленту карточки.',
    })
    @ApiBody({
        type: BxWebHookDto,
        description:
            'Тело вебхука Битрикса. Используется только `auth.domain` — портал.',
    })
    @ApiOkResponse({ type: TmcColdCallResponseDto })
    async coldCall(
        @Body() body: BxWebHookDto,
        @Query() dto: TmcColdCallQueryDto,
    ): Promise<TmcColdCallResponseDto> {
        const domain = body.auth.domain;
        annotateCallContext(() =>
            coldCallCallContext(domain, dto, 'Хук: холодный обзвон ТМЦ'),
        );
        const launchId = await this.intake.accept(domain, dto);
        return { accepted: true, domain, launchId };
    }
}
