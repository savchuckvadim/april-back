import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { StorageService } from '@lib/core/storage/storage.service';
import type { OfferTemplateRepository } from '../../offer-template/repositories/offer-template.repository';
import type { OfferTemplatePortalRepository } from '../../portal/repositories/offer-template-portal.repository';
import type { UserSelectedTemplateRepository } from '../../user-selected/repositories/user-selected-template.repository';
import { WordTemplateService } from '../services/word-template.service';

/**
 * Архив Word-шаблонов: в той же таблице лежат PDF-шаблоны КП, ими управляет
 * только админка. Ручка Word по их номеру отказывает и ничего не меняет.
 */
const serviceFor = (type: string | null) => {
    const stored = { id: 7n, name: 'Шаблон', file_path: 'x', type };
    const findById = jest.fn().mockResolvedValue(type ? stored : null);
    const update = jest.fn().mockResolvedValue({});
    const getFilePath = jest.fn().mockReturnValue('p');
    const service = new WordTemplateService(
        { findById, update } as unknown as OfferTemplateRepository,
        {} as OfferTemplatePortalRepository,
        {} as UserSelectedTemplateRepository,
        { getFilePath } as unknown as StorageService,
    );
    return { service, update };
};

const METHODS = ['archive', 'unarchive'] as const;

describe('WordTemplateService: архив', () => {
    it.each(METHODS)('%s меняет шаблон Word', async method => {
        const { service, update } = serviceFor('word');
        const is_archived = method === 'archive';

        await expect(service[method](7n)).resolves.toBe(true);
        expect(update.mock.calls).toEqual([
            [7n, expect.objectContaining({ is_archived })],
        ]);
    });

    it.each(METHODS)('%s: PDF-шаблон остаётся как был', async method => {
        const { service, update } = serviceFor('single');

        const result = service[method](7n);
        await expect(result).rejects.toBeInstanceOf(BadRequestException);
        expect(update).not.toHaveBeenCalled();
    });

    it.each(METHODS)('%s: шаблона нет', async method => {
        const { service, update } = serviceFor(null);

        const result = service[method](7n);
        await expect(result).rejects.toBeInstanceOf(NotFoundException);
        expect(update).not.toHaveBeenCalled();
    });
});
