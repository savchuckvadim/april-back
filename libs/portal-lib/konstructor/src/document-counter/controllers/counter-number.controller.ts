import {
    Body,
    Controller,
    Get,
    Param,
    ParseEnumPipe,
    ParseIntPipe,
    Put,
} from '@nestjs/common';
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { PortalSessionProtected, SuperUserOnly } from '@lib/auth';
import { CounterNumberService } from '../services/counter-number.service';
import { CounterType } from '../lib/counter-type.enum';
import { DocumentNumberResponseDto } from '../dto/counter-response.dto';
import { SetCurrentCounterDto } from '../dto/set-current-counter.dto';

@ApiTags('DocumentCounterNumbers')
@Controller('document-counter')
export class CounterNumberController {
    constructor(private readonly numberService: CounterNumberService) {}

    /**
     * GET меняет счётчик, поэтому проверяется как запись. Номер берут
     * конструктор (шлёт сессию портала) и его старая версия (токена нет):
     * пока она жива, режим PORTAL_SESSION_GUARD_MODE остаётся report.
     */
    @PortalSessionProtected({ vendor: true, viewAs: false })
    @ApiOperation({
        summary: 'Increment counter and get next document number (thread-safe)',
    })
    @ApiResponse({
        status: 200,
        description: 'Next document number generated',
        type: DocumentNumberResponseDto,
    })
    @ApiParam({ name: 'type', enum: CounterType })
    @Get('next/:rqId/:type')
    async getNextNumber(
        @Param('rqId', ParseIntPipe) rqId: number,
        @Param('type', new ParseEnumPipe(CounterType)) type: CounterType,
    ) {
        const number = await this.numberService.getNextNumber(rqId, type);
        return { number };
    }

    @ApiOperation({
        summary: 'Peek current counter value without incrementing',
    })
    @ApiResponse({
        status: 200,
        description: 'Current document number',
        type: DocumentNumberResponseDto,
    })
    @ApiParam({ name: 'type', enum: CounterType })
    @Get('peek/:rqId/:type')
    async peekCurrentNumber(
        @Param('rqId', ParseIntPipe) rqId: number,
        @Param('type', new ParseEnumPipe(CounterType)) type: CounterType,
    ) {
        const number = await this.numberService.peekCurrentNumber(rqId, type);
        return { number };
    }

    @ApiOperation({
        summary: 'Следующий номер без выдачи',
        description:
            'Следующий номер без выдачи: число может уйти другому документу, ' +
            'если между просмотром и формированием номер возьмёт кто-то ещё. ' +
            'Счётчик остаётся прежним, в базу ничего не пишется. Формат и ' +
            'значение совпадают с ответом ближайшего next. Если для пары ' +
            'rqId + type нет связи со счётчиком, отдаётся запасной номер, ' +
            'как у next и peek.',
    })
    @ApiResponse({
        status: 200,
        description: 'Номер, который выдаст следующий next',
        type: DocumentNumberResponseDto,
    })
    @ApiParam({ name: 'rqId', type: Number })
    @ApiParam({ name: 'type', enum: CounterType })
    @Get('preview/:rqId/:type')
    async previewNextNumber(
        @Param('rqId', ParseIntPipe) rqId: number,
        @Param('type', new ParseEnumPipe(CounterType)) type: CounterType,
    ) {
        const number = await this.numberService.previewNextNumber(rqId, type);
        return { number };
    }

    /**
     * Ручка админки: задаёт текущее значение счётчика, от которого будет
     * вестись дальнейший отсчёт.
     */
    @SuperUserOnly()
    @ApiOperation({
        summary: 'Set current counter value (admin)',
        description:
            'Задаёт текущее значение счётчика для пары rqId + type. ' +
            'Следующий вызов next вернёт номер, рассчитанный от нового значения.',
    })
    @ApiResponse({
        status: 200,
        description: 'Counter current value updated',
        type: DocumentNumberResponseDto,
    })
    @ApiParam({ name: 'rqId', type: Number })
    @ApiParam({ name: 'type', enum: CounterType })
    @Put('current/:rqId/:type')
    async setCurrentNumber(
        @Param('rqId', ParseIntPipe) rqId: number,
        @Param('type', new ParseEnumPipe(CounterType)) type: CounterType,
        @Body() dto: SetCurrentCounterDto,
    ) {
        const number = await this.numberService.setCurrent(
            rqId,
            type,
            dto.value,
        );
        return { number };
    }
}
