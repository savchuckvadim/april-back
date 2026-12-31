import type {
    AllocatedInvoiceNumber,
    InvoiceNumberDecision,
    InvoiceNumberRequest,
} from '../../services/invoice-number-guard.service';

/** Решение сторожа «номер оставлен как есть»: по умолчанию в тестах КП. */
export const keepNumberDecision = (
    request: Pick<InvoiceNumberRequest, 'baseNumber'>,
): InvoiceNumberDecision => ({
    number: request.baseNumber ?? '',
    renumbered: false,
    previousNumber: null,
    warning: null,
});

/**
 * Подмена сторожа номера счёта для тестов генерации КП. Без аргумента номер
 * остаётся как есть; с `decision` сторож возвращает заданное решение.
 */
export const makeNumberGuardMock = (decision?: InvoiceNumberDecision) => ({
    decide: jest.fn((request: InvoiceNumberRequest) =>
        Promise.resolve(decision ?? keepNumberDecision(request)),
    ),
    allocate: jest.fn(() =>
        Promise.resolve<AllocatedInvoiceNumber | null>(null),
    ),
    writeDealNumber: jest.fn(() =>
        Promise.resolve({ written: true, reason: 'записано' }),
    ),
    writeNextPeriodNumber: jest.fn(() =>
        Promise.resolve({ written: true, reason: 'записано' }),
    ),
});
