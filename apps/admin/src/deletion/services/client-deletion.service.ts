import {
    ConflictException,
    Injectable,
    Logger,
    NotFoundException,
} from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { DeletionCheck, DeletionResult } from '../deletion.types';
import { deletionItemsText } from '../lib/deletion-items.util';
import {
    ClientToDelete,
    DeletionTargetRepository,
} from '../repositories/deletion-target.repository';
import { LinkedRowsService } from './linked-rows.service';

/**
 * Удаление организации-клиента. В базе вместе с ней исчезли бы её порталы и
 * учётки людей, поэтому порталы и учётки с доступом к порталам удаление
 * запрещают. Учётки без доступа исчезают вместе с ней. Проверка повторяется
 * в момент удаления, название вводят целиком.
 */
@Injectable()
export class ClientDeletionService {
    private readonly logger = new Logger(ClientDeletionService.name);

    constructor(
        private readonly targets: DeletionTargetRepository,
        private readonly linked: LinkedRowsService,
    ) {}

    /** @throws NotFoundException — клиента нет */
    async check(id: number): Promise<DeletionCheck> {
        return this.checkOf(await this.requireClient(id));
    }

    /**
     * @throws NotFoundException — клиента нет
     * @throws UserInputException — название введено не целиком
     * @throws ConflictException — у клиента есть порталы или учётки с доступом
     */
    async delete(
        id: number,
        name: string,
        deletedBy: string | null,
    ): Promise<DeletionResult> {
        const client = await this.requireClient(id);
        const title = titleOf(client);
        if (name.trim() !== title) {
            throw new UserInputException(
                `Для удаления введите название клиента целиком: ${title}`,
            );
        }
        const check = await this.checkOf(client);
        if (!check.canDelete) {
            throw new ConflictException(
                `Клиент «${title}» не пустой, удалять нельзя: ${deletionItemsText(check.blockers)}`,
            );
        }
        await this.targets.deleteClient(client.id);
        this.logger.warn(
            `Удалён клиент «${title}» (id ${id}), кто: ${deletedBy ?? 'неизвестно'}; ` +
                `вместе с ним: ${deletionItemsText(check.removable) || 'ничего'}`,
        );
        return { id, title, removed: check.removable };
    }

    private async requireClient(id: number): Promise<ClientToDelete> {
        const client = await this.targets.findClient(id);
        if (!client) throw new NotFoundException(`Клиента № ${id} нет`);
        return client;
    }

    private async checkOf(client: ClientToDelete): Promise<DeletionCheck> {
        const id = Number(client.id);
        const { blockers, removable } = await this.linked.ofClient(id);
        return {
            id,
            title: titleOf(client),
            canDelete: blockers.length === 0,
            blockers,
            removable,
        };
    }
}

const titleOf = (client: ClientToDelete): string =>
    client.name.trim() || `Клиент № ${client.id}`;
