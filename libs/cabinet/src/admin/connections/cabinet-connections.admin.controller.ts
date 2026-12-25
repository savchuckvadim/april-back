import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import {
    ApiBadRequestResponse,
    ApiBearerAuth,
    ApiBody,
    ApiConflictResponse,
    ApiNotFoundResponse,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { Role, Roles } from '@lib/auth';
import { ConnectionBoardDto } from '../../dto/cabinet-connection-board.dto';
import {
    StartConnectionDto,
    StartedConnectionDto,
} from '../../dto/cabinet-connection-start.dto';
import { CabinetConnectionBoardService } from './cabinet-connection-board.service';
import { CabinetConnectionStartService } from './cabinet-connection-start.service';

/**
 * Раздел «Подключение» админки April: начать подключение (клиент и портал
 * одним действием) и доска — на каком шаге каждый портал.
 */
@ApiTags('Admin: кабинет клиента')
@ApiBearerAuth()
@Roles(Role.SUPER_USER)
@Controller('admin/cabinet')
export class CabinetConnectionsAdminController {
    constructor(
        private readonly starter: CabinetConnectionStartService,
        private readonly boards: CabinetConnectionBoardService,
    ) {}

    @Post('connections')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Начать подключение: клиент и портал',
        description:
            'Заводит организацию-клиента (или берёт существующую — по ID или email) и портал с этим доменом, привязывает одно к другому. Портал без организации, который уже есть в базе, привязывается. Повторный запрос с теми же данными ничего не меняет. Новый портал считается заведённым вручную, одобрение ему не нужно. В Битрикс24 не обращается.',
    })
    @ApiBody({
        type: StartConnectionDto,
        description: 'Домен портала и организация.',
    })
    @ApiOkResponse({
        type: StartedConnectionDto,
        description: 'Портал и организация, с которыми продолжать мастер.',
    })
    @ApiBadRequestResponse({
        description:
            'Ввод не похож на домен портала или не указана организация.',
    })
    @ApiNotFoundResponse({ description: 'Организации с таким ID нет.' })
    @ApiConflictResponse({
        description:
            'Портал уже привязан к другой организации; её название — в тексте.',
    })
    start(@Body() dto: StartConnectionDto): Promise<StartedConnectionDto> {
        return this.starter.start({
            domain: dto.domain,
            clientId: dto.clientId ?? null,
            clientName: dto.clientName ?? null,
            clientEmail: dto.clientEmail ?? null,
        });
    }

    @Get('connection-board')
    @ApiOperation({
        summary: 'Доска подключений',
        description:
            'Все порталы с состоянием девяти шагов подключения и шагом, с которого продолжать, и организации, у которых портала ещё нет. Только база, в Битрикс24 не обращается.',
    })
    @ApiOkResponse({
        type: ConnectionBoardDto,
        description: 'Порталы и клиенты без портала.',
    })
    board(): Promise<ConnectionBoardDto> {
        return this.boards.board();
    }
}
