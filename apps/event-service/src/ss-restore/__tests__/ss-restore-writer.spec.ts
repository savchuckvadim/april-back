import { BitrixService } from '@/modules/bitrix';
import {
    orkHistoryList,
    orkProperty,
} from '../../ork-history/__tests__/ork-history.fixture';
import { SsRestoreWriter } from '../services/ss-restore-writer.service';
import { SsRestoreSessionCandidate } from '../types/ss-restore.types';

const candidate = (taskId: number): SsRestoreSessionCandidate => ({
    taskId,
    title: '(7000001) Сигнал (комплект)',
    closedDate: '2026-08-12T10:00:00+03:00',
    elementDate: '12.08.2026 10:00:00',
    responsibleId: 42,
    companyId: 100,
    dealId: 31,
    contactId: 72,
    ufCrmTask: ['CO_100', 'D_31'],
    comment: 'Дозвонились',
    createdRowId: null,
});

describe('запись восстановленных «Состоялся»', () => {
    it('раскладывает ответ: записано, уже было, ошибка', async () => {
        const add = jest.fn();
        const writer = new SsRestoreWriter(
            {
                batch: { listItem: { add } },
                api: {
                    callBatchWithConcurrency: () =>
                        Promise.resolve([
                            {
                                result: { restore_1: 900 },
                                result_error: {
                                    restore_2: {
                                        error: 'ERROR_ELEMENT_ALREADY_EXISTS',
                                        error_description: '',
                                    },
                                    restore_3: {
                                        error: 'ACCESS_DENIED',
                                        error_description: 'Нет прав',
                                    },
                                },
                            },
                        ]),
                },
            } as unknown as BitrixService,
            orkHistoryList(),
        );

        const outcome = await writer.write([1, 2, 3].map(candidate));
        expect(outcome).toEqual({
            applied: [{ taskId: 1, elementId: 900 }],
            skippedAlreadyExists: [2],
            failed: [{ taskId: 3, error: 'ACCESS_DENIED: Нет прав' }],
        });
        expect(add).toHaveBeenCalledTimes(3);
        expect(add).toHaveBeenCalledWith(
            'restore_1',
            expect.objectContaining({
                ELEMENT_CODE: 'service_ork_history_ss_restore_1',
                FIELDS: expect.objectContaining({
                    [orkProperty('author')]: 42,
                    [orkProperty('ork_crm_company')]: ['CO_100'],
                    [orkProperty('ork_evemt_tag')]: 'restored-ss-2026-08',
                }) as unknown,
            }),
        );
    });
});
