import {
    Body,
    Controller,
    Get,
    HttpCode,
    Param,
    ParseIntPipe,
    ParseUUIDPipe,
    Patch,
    Post,
    Put,
    Query,
} from '@nestjs/common';
import {
    ApiBadRequestResponse,
    ApiBearerAuth,
    ApiBody,
    ApiOkResponse,
    ApiOperation,
    ApiParam,
    ApiQuery,
    ApiTags,
} from '@nestjs/swagger';
import { AuthUser, CurrentUser, Role, Roles } from '@lib/auth';
import { CabinetAccessService } from '../../access/cabinet-access.service';
import type { CabinetContext } from '../../domain/cabinet-context';
import { requirePortal } from '../../members/cabinet-membership.service';
import { CabinetPeopleAddService } from './cabinet-people-add.service';
import { CabinetPeopleLinksService } from './cabinet-people-links.service';
import { CabinetPeopleListsService } from './cabinet-people-lists.service';
import { CabinetPeopleReadService } from './cabinet-people-read.service';
import { CabinetPeopleUpdateService } from './cabinet-people-update.service';
import {
    AddPeopleDto,
    AddPeopleResultDto,
    PersonLinkDto,
} from './dto/people-add.dto';
import {
    ChangePersonDto,
    ChangePersonListsDto,
    PersonListsDto,
    TelegramLinkDto,
    TelegramLinkRequestDto,
} from './dto/people-change.dto';
import { PeopleTableDto, PersonDto } from './dto/people.dto';
import {
    toAddPersonResultDto,
    toPersonLinkDto,
    toTelegramLinkDto,
} from './people-dto.mappers';

const PORTAL_PARAM = {
    name: 'portalId',
    description: 'ID портала.',
    type: Number,
    example: 12,
};
const MEMBER_PARAM = {
    name: 'membershipId',
    description: 'ID учётки на портале (portal_users.id).',
    type: String,
    example: '6f1c2b8e-3a1d-4c5e-9b7a-2d4e6f8a0b1c',
};
const REFUSED = {
    description: 'Отказ с объяснением по-русски в поле message.',
};

/**
 * Вкладка портала «Сотрудники» в админке April: кто есть кто на портале,
 * завести людей в кабинет, роль и связь с Битриксом, отделы и рассылки,
 * ссылки для Telegram и подтверждения почты.
 */
@ApiTags('Admin: сотрудники портала')
@ApiBearerAuth()
@Roles(Role.SUPER_USER)
@Controller('admin/cabinet/portals/:portalId/people')
export class CabinetPeopleAdminController {
    constructor(
        private readonly access: CabinetAccessService,
        private readonly reader: CabinetPeopleReadService,
        private readonly adder: CabinetPeopleAddService,
        private readonly updater: CabinetPeopleUpdateService,
        private readonly lists: CabinetPeopleListsService,
        private readonly links: CabinetPeopleLinksService,
    ) {}

    @Get()
    @ApiOperation({
        summary: 'Сотрудники портала: кто есть кто',
        description:
            'Одна строка на человека: сотрудник Битрикса, его учётка в кабинете, роль, отделы и рассылки, Telegram, состояние. Сотрудники Битрикса — из кэша на 10 минут; refresh=1 — перечитать. Битрикс не ответил — остальное всё равно отдаётся, причина — в employeesError.',
    })
    @ApiParam(PORTAL_PARAM)
    @ApiQuery({
        name: 'refresh',
        required: false,
        type: String,
        enum: ['0', '1'],
        description: '1 — перечитать сотрудников из Битрикса мимо кэша.',
        example: '0',
    })
    @ApiOkResponse({
        type: PeopleTableDto,
        description: 'Люди портала и описание списков.',
    })
    async table(
        @CurrentUser() user: AuthUser,
        @Param('portalId', ParseIntPipe) portalId: number,
        @Query('refresh') refresh?: string,
    ): Promise<PeopleTableDto> {
        const ctx = await this.ctx(user, portalId);
        return this.reader.read(
            requirePortal(ctx),
            refresh === '1' || refresh === 'true',
        );
    }

    @Post()
    @HttpCode(200)
    @ApiOperation({
        summary: 'Завести сотрудников в кабинет',
        description:
            'Одного или пачкой до 50. Итог — по каждому: отказ по одному не отменяет остальных. Первый человек портала становится владельцем сам. Снятому доступ возвращается с прежней ролью. Выпущенная ссылка есть в ответе, даже если письмо не ушло.',
    })
    @ApiParam(PORTAL_PARAM)
    @ApiBody({ type: AddPeopleDto, description: 'Люди и какое письмо слать.' })
    @ApiOkResponse({
        type: AddPeopleResultDto,
        description: 'Итог по каждому человеку.',
    })
    @ApiBadRequestResponse(REFUSED)
    async add(
        @CurrentUser() user: AuthUser,
        @Param('portalId', ParseIntPipe) portalId: number,
        @Body() dto: AddPeopleDto,
    ): Promise<AddPeopleResultDto> {
        const results = await this.adder.add(
            await this.ctx(user, portalId),
            dto.people,
            dto.letter,
        );
        return { results: results.map(toAddPersonResultDto) };
    }

    @Put('lists')
    @ApiOperation({
        summary: 'Изменить отделы и рассылки человека',
        description:
            'Добавляет или убирает одного пользователя Битрикса в присланных списках; остальные списки и люди не меняются. Учётка в кабинете не нужна.',
    })
    @ApiParam(PORTAL_PARAM)
    @ApiBody({ type: ChangePersonListsDto, description: 'Кто и что меняем.' })
    @ApiOkResponse({
        type: PersonListsDto,
        description: 'Списки человека после изменения.',
    })
    @ApiBadRequestResponse(REFUSED)
    async changeLists(
        @CurrentUser() user: AuthUser,
        @Param('portalId', ParseIntPipe) portalId: number,
        @Body() dto: ChangePersonListsDto,
    ): Promise<PersonListsDto> {
        await this.ctx(user, portalId);
        return {
            bitrixUserId: dto.bitrixUserId,
            lists: await this.lists.update(
                portalId,
                dto.bitrixUserId,
                dto.lists,
            ),
        };
    }

    @Post('telegram-link')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Ссылка для Telegram',
        description:
            'Ссылка на бота, которую передают человеку: открыл — чат привязан. Действует 7 дней, срабатывает один раз; новая гасит прежнюю этого же человека.',
    })
    @ApiParam(PORTAL_PARAM)
    @ApiBody({
        type: TelegramLinkRequestDto,
        description: 'Кому: учётка или сотрудник Битрикса — что-то одно.',
    })
    @ApiOkResponse({ type: TelegramLinkDto, description: 'Ссылка и код.' })
    @ApiBadRequestResponse(REFUSED)
    async telegramLink(
        @CurrentUser() user: AuthUser,
        @Param('portalId', ParseIntPipe) portalId: number,
        @Body() dto: TelegramLinkRequestDto,
    ): Promise<TelegramLinkDto> {
        return toTelegramLinkDto(
            await this.links.telegramLink(await this.ctx(user, portalId), dto),
        );
    }

    @Patch(':membershipId')
    @ApiOperation({
        summary: 'Изменить роль или связь с Битриксом',
        description:
            'Роль owner — передача прав владельца. Владельцу другую роль не поставить, пока права не переданы; у заявки сначала принимается заявка; снятому доступу роль не меняется. С одним пользователем Битрикса связана одна учётка.',
    })
    @ApiParam(PORTAL_PARAM)
    @ApiParam(MEMBER_PARAM)
    @ApiBody({ type: ChangePersonDto, description: 'Что изменить.' })
    @ApiOkResponse({
        type: PersonDto,
        description: 'Строка человека после изменения.',
    })
    @ApiBadRequestResponse(REFUSED)
    async change(
        @CurrentUser() user: AuthUser,
        @Param('portalId', ParseIntPipe) portalId: number,
        @Param('membershipId', ParseUUIDPipe) membershipId: string,
        @Body() dto: ChangePersonDto,
    ): Promise<PersonDto> {
        return this.updater.update(
            await this.ctx(user, portalId),
            membershipId,
            dto,
        );
    }

    @Post(':membershipId/confirm-link')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Ссылка подтверждения почты',
        description:
            'Письмо со ссылкой, по которой человек подтверждает почту без пароля. Действует 7 дней, прежние ссылки гаснут. Ссылка — в ответе всегда, даже если письмо не ушло.',
    })
    @ApiParam(PORTAL_PARAM)
    @ApiParam(MEMBER_PARAM)
    @ApiOkResponse({ type: PersonLinkDto, description: 'Ссылка.' })
    @ApiBadRequestResponse(REFUSED)
    async confirmLink(
        @CurrentUser() user: AuthUser,
        @Param('portalId', ParseIntPipe) portalId: number,
        @Param('membershipId', ParseUUIDPipe) membershipId: string,
    ): Promise<PersonLinkDto> {
        return toPersonLinkDto(
            await this.links.emailConfirmLink(
                await this.ctx(user, portalId),
                membershipId,
            ),
        );
    }

    /** Контекст администратора April на портале (SUPER_USER → platform). */
    private ctx(user: AuthUser, portalId: number): Promise<CabinetContext> {
        return this.access.resolve(user, BigInt(portalId));
    }
}
