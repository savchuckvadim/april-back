import { readSnapshotContractFields } from '../lib/snapshot-contract-fields.util';

const rowsWith = (documents: unknown): string =>
    JSON.stringify({ schemaVersion: 2, documents });

describe('readSnapshotContractFields', () => {
    it('отдаёт непустые строки по кодам полей', () => {
        expect(
            readSnapshotContractFields(
                rowsWith({
                    supplyReport: { sale_date: '2026-12-29' },
                    contractFields: {
                        contract_present_start: ' 2027-01-01 ',
                        contract_present_end: '',
                        first_pay_date: null,
                        broken: { value: 1 },
                    },
                }),
            ),
        ).toEqual({ contract_present_start: '2027-01-01' });
    });

    it.each([
        ['слепка нет', null],
        ['пустая колонка', ''],
        ['битый JSON', '{"documents":'],
        ['JSON без объекта', 'null'],
        ['легаси-слепок', JSON.stringify({ sets: { general: [] } })],
        ['документов нет', rowsWith(undefined)],
        ['поля списком', rowsWith({ contractFields: ['2027-01-01'] })],
    ])('%s: пусто', (_label, rows) => {
        expect(readSnapshotContractFields(rows)).toEqual({});
    });
});
