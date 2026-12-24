import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
    DataImportFieldInstallDto,
    DataImportFieldMappingSaveDto,
} from '../dto/data-import-fields-request.dto';
import { toDataImportFieldRowDto } from '../data-import-field-row.mapper';
import { buildImportFieldReportRow } from '@lib/data-import';
import { DOMAIN } from './data-import-fields.fixtures';

const errorsOf = <T extends object>(
    cls: new () => T,
    body: Record<string, unknown>,
): string[] =>
    validateSync(plainToInstance(cls, body)).map(error => error.property);

describe('DTO полей импорта', () => {
    it('сопоставление: UF-имя или null; без поля — ошибка', () => {
        const base = { domain: DOMAIN, column: 'region' };
        expect(
            errorsOf(DataImportFieldMappingSaveDto, {
                ...base,
                fieldName: 'UF_CRM_1',
            }),
        ).toEqual([]);
        expect(
            errorsOf(DataImportFieldMappingSaveDto, {
                ...base,
                fieldName: null,
            }),
        ).toEqual([]);
        expect(errorsOf(DataImportFieldMappingSaveDto, base)).toEqual([
            'fieldName',
        ]);
        expect(
            errorsOf(DataImportFieldMappingSaveDto, {
                ...base,
                fieldName: 'TITLE',
            }),
        ).toEqual(['fieldName']);
    });

    it('колонка только из реестра, домен без протокола', () => {
        expect(
            errorsOf(DataImportFieldInstallDto, {
                domain: 'https://x.bitrix24.ru/',
                column: 'stage',
            }).sort(),
        ).toEqual(['column', 'domain']);
    });

    it('ответ называет цель колонкой', () => {
        const row = buildImportFieldReportRow('region', {
            override: {},
            live: { company: {}, contact: {} },
            modelFieldName: () => null,
        });
        const dto = toDataImportFieldRowDto(row);
        expect(dto.column).toBe('region');
        expect(dto.entity).toBe('company');
        expect(dto).not.toHaveProperty('target');
    });
});
