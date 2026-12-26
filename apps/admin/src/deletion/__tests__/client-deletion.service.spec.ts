import { ConflictException, NotFoundException } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { DeletionItem } from '../deletion.types';
import {
    ClientToDelete,
    DeletionTargetRepository,
} from '../repositories/deletion-target.repository';
import { ClientDeletionService } from '../services/client-deletion.service';
import { LinkedRowsService } from '../services/linked-rows.service';

const PORTALS: DeletionItem = {
    title: 'Порталы',
    count: 1,
    more: false,
    hint: null,
};

function setup(
    client: ClientToDelete | null = { id: 5n, name: 'test' },
    blockers: DeletionItem[] = [],
) {
    const targets = {
        findClient: jest.fn().mockResolvedValue(client),
        deleteClient: jest.fn().mockResolvedValue(undefined),
    };
    const service = new ClientDeletionService(
        targets as unknown as DeletionTargetRepository,
        {
            ofClient: jest.fn().mockResolvedValue({ blockers, removable: [] }),
        } as unknown as LinkedRowsService,
    );
    return { service, targets };
}

describe('ClientDeletionService', () => {
    it('пустая организация удаляется', async () => {
        const { service, targets } = setup();

        await expect(service.delete(5, 'test', 'admin')).resolves.toEqual({
            id: 5,
            title: 'test',
            removed: [],
        });
        expect(targets.deleteClient).toHaveBeenCalledWith(5n);
    });

    it('с порталом — отказ: вместе с клиентом исчез бы портал', async () => {
        const { service, targets } = setup(undefined, [PORTALS]);

        await expect(service.check(5)).resolves.toMatchObject({
            canDelete: false,
            blockers: [PORTALS],
        });
        await expect(service.delete(5, 'test', 'admin')).rejects.toBeInstanceOf(
            ConflictException,
        );
        expect(targets.deleteClient).not.toHaveBeenCalled();
    });

    it('название введено не целиком — отказ', async () => {
        const { service, targets } = setup();

        await expect(service.delete(5, 'tes', 'admin')).rejects.toBeInstanceOf(
            UserInputException,
        );
        expect(targets.deleteClient).not.toHaveBeenCalled();
    });

    it('клиента нет — 404', async () => {
        const { service } = setup(null);
        await expect(service.check(99)).rejects.toBeInstanceOf(
            NotFoundException,
        );
    });
});
