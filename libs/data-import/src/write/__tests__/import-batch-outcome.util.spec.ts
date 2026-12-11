import {
    collectBatchAnswers,
    companyOutcome,
} from '../import-batch-outcome.util';
import { ImportWriteCommand } from '../import-write.types';

const cmd = (
    cmd: string,
    role: ImportWriteCommand['role'],
    rowNumber?: number,
): ImportWriteCommand => ({
    cmd,
    method: 'x',
    params: {},
    role,
    ...(rowNumber ? { rowNumber } : {}),
});

describe('companyOutcome', () => {
    it('собирает ID созданного и ошибки команд по ролям', () => {
        const answers = collectBatchAnswers([
            {
                result: { c0: 10, r0: '20', k0_5: 30 },
                result_error: {
                    k0_6: {
                        error: 'ERR',
                        error_description: 'Не заполнено «Имя»',
                    },
                },
            },
        ]);
        const outcome = companyOutcome(
            [
                cmd('c0', 'company'),
                cmd('r0', 'requisite'),
                cmd('k0_5', 'contact', 5),
                cmd('k0_6', 'contact', 6),
            ],
            answers,
            { companyId: null, requisiteId: null, contactIds: {} },
        );
        expect(outcome.created).toEqual({
            companyId: 10,
            requisiteId: 20,
            contactIds: { 5: 30 },
        });
        expect(outcome.companyCreated).toBe(true);
        expect(outcome.errors).toEqual([
            'Контакт (строка 6): Не заполнено «Имя»',
        ]);
    });

    it('компания не создалась — созданные контакты висят без компании и идут на удаление', () => {
        const answers = collectBatchAnswers([
            {
                result: { k0_5: 30 },
                result_error: { c0: { error_description: 'Access denied' } },
            },
        ]);
        const outcome = companyOutcome(
            [cmd('c0', 'company'), cmd('k0_5', 'contact', 5)],
            answers,
            { companyId: null, requisiteId: null, contactIds: {} },
        );
        expect(outcome.created.companyId).toBeNull();
        expect(outcome.orphanContactIds).toEqual([30]);
        expect(outcome.created.contactIds).toEqual({});
        expect(outcome.errors[0]).toContain('Access denied');
    });
});
