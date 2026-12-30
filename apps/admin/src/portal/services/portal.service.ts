import {
    Injectable,
    NotFoundException,
    BadRequestException,
} from '@nestjs/common';
import { Portal } from 'generated/prisma';
import {
    PortalRegistrationService,
    requirePortalDomain,
} from '@lib/portal-lib/store/registration';
import { AdminPortalRepository } from '../repositories/portal.repository';
import { CreatePortalDto } from '../dto/create-portal.dto';
import { UpdatePortalDto } from '../dto/update-portal.dto';
import { AdminPortalResponseDto } from '../dto/portal-response.dto';
import { AdminPortalRow } from '../type/admin-portal.type';

@Injectable()
export class AdminPortalService {
    constructor(
        private readonly repository: AdminPortalRepository,
        private readonly registration: PortalRegistrationService,
    ) {}

    /**
     * Новый портал. Домен приводится к виду «company.bitrix24.ru»; второй
     * портал с тем же доменом не заводится (409) — правила общие с кнопкой
     * «Начать подключение», см. {@link PortalRegistrationService}.
     */
    async create(dto: CreatePortalDto): Promise<AdminPortalResponseDto> {
        const portal = await this.registration.create({
            domain: dto.domain,
            key: dto.key,
            cRestClientId: dto.C_REST_CLIENT_ID,
            cRestClientSecret: dto.C_REST_CLIENT_SECRET,
            cRestWebHookUrl: dto.C_REST_WEB_HOOK_URL,
            number: dto.number,
            clientId: dto.client_id ? BigInt(dto.client_id) : null,
        });
        return this.mapToResponseDto(portal);
    }

    /** Карточка портала: только строка портала, без связанных таблиц. */
    async findById(id: number): Promise<AdminPortalResponseDto> {
        const portal = await this.repository.findById(id);
        if (!portal) {
            throw new NotFoundException(`Portal with id ${id} not found`);
        }
        return this.mapToResponseDto(portal);
    }

    async findMany(): Promise<AdminPortalResponseDto[]> {
        const portals = await this.repository.findMany();
        if (!portals) {
            return [];
        }
        return portals.map(p => this.mapToResponseDto(p));
    }

    async findByDomain(domain: string): Promise<AdminPortalResponseDto | null> {
        const portal = await this.repository.findByDomain(domain);
        if (!portal) {
            return null;
        }
        return this.mapToResponseDto(portal);
    }

    async findByClientId(clientId: number): Promise<AdminPortalResponseDto[]> {
        const portals = await this.repository.findByClientId(clientId);
        if (!portals) {
            return [];
        }
        return portals.map(p => this.mapToResponseDto(p));
    }

    /**
     * Адрес — ключ ко всем приложениям портала: ссылка приводится к виду
     * «company.bitrix24.ru», не адрес — ошибка ввода (400). Пустой адрес
     * сохранённый не затирает: форма шлёт его и сама, если домена ещё нет.
     */
    async update(
        id: number,
        dto: UpdatePortalDto,
    ): Promise<AdminPortalResponseDto> {
        await this.assertExists(id);

        const updateData: Partial<Portal> = {};
        if (dto.domain) updateData.domain = requirePortalDomain(dto.domain);
        if (dto.key !== undefined) updateData.key = dto.key;
        if (dto.C_REST_CLIENT_ID !== undefined)
            updateData.C_REST_CLIENT_ID = dto.C_REST_CLIENT_ID;
        if (dto.C_REST_CLIENT_SECRET !== undefined)
            updateData.C_REST_CLIENT_SECRET = dto.C_REST_CLIENT_SECRET;
        if (dto.C_REST_WEB_HOOK_URL !== undefined)
            updateData.C_REST_WEB_HOOK_URL = dto.C_REST_WEB_HOOK_URL;
        if (dto.number !== undefined) updateData.number = dto.number;
        if (dto.client_id !== undefined)
            updateData.client_id = dto.client_id ? BigInt(dto.client_id) : null;

        try {
            const updatedPortal = await this.repository.update(id, updateData);
            if (!updatedPortal) {
                throw new BadRequestException('Failed to update portal');
            }
            return this.mapToResponseDto(updatedPortal);
        } catch (error: unknown) {
            const e = error as { code?: string };
            if (e.code === 'P2002') {
                throw new BadRequestException(
                    'Portal with this domain already exists',
                );
            }
            throw error;
        }
    }

    /** Проверка «портал есть» одним id, без чтения строки и связей. */
    private async assertExists(id: number): Promise<void> {
        if (!(await this.repository.exists(id))) {
            throw new NotFoundException(`Portal with id ${id} not found`);
        }
    }

    private mapToResponseDto(portal: AdminPortalRow): AdminPortalResponseDto {
        return {
            id: Number(portal.id),
            domain: portal.domain,
            key: portal.key,
            client_id: portal.client_id ? Number(portal.client_id) : null,
            C_REST_CLIENT_ID: portal.C_REST_CLIENT_ID,
            C_REST_CLIENT_SECRET: portal.C_REST_CLIENT_SECRET,
            C_REST_WEB_HOOK_URL: portal.C_REST_WEB_HOOK_URL,
            number: portal.number,
            created_at: portal.created_at,
            updated_at: portal.updated_at,
            member_id: portal.member_id,
            approval_status: portal.approval_status,
        };
    }
}
