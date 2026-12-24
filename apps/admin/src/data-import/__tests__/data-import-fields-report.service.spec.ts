import {
    IMPORT_FIELD_TARGET_ENTITY,
    IMPORT_FIELD_TARGETS,
} from '@lib/data-import';
import {
    DOMAIN,
    portalFields,
    reportHarness,
    stringField,
} from './data-import-fields.fixtures';

describe('DataImportFieldsReportService', () => {
    it('строки компании и контакта с верным entity и своими полями', async () => {
        const { reader, report } = reportHarness();
        reader.read.mockResolvedValue(
            portalFields(
                { UF_CRM_COMPANY: stringField('Поле компании') },
                {},
                { live: { UF_CRM_CONTACT: stringField('Поле контакта') } },
            ),
        );

        const { rows } = await report.report(DOMAIN);

        expect(rows.map(row => [row.target, row.entity])).toEqual(
            IMPORT_FIELD_TARGETS.map(target => [
                target,
                IMPORT_FIELD_TARGET_ENTITY[target],
            ]),
        );
        const candidatesOf = (target: string) =>
            rows
                .find(row => row.target === target)
                ?.candidates.map(candidate => candidate.fieldName);
        expect(candidatesOf('competitorRaw')).toEqual(['UF_CRM_COMPANY']);
        expect(candidatesOf('contactCompetitorRaw')).toEqual([
            'UF_CRM_CONTACT',
        ]);
    });
});
