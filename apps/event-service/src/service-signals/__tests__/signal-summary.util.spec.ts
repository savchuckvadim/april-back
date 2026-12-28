import { SignalImportance } from '../consts/signal-importance.const';
import { toServiceSignal } from '../lib/service-signal.mapper';
import { formatSignalRun, SignalRun } from '../lib/signal-summary.util';
import { LinkedSignal } from '../types/service-signal.type';
import { signalTask } from './helpers/signal-task.fixture';

const DOMAIN = 'service-test.bitrix24.ru';

const linked = (
    taskId: number,
    overrides: Partial<LinkedSignal> = {},
): LinkedSignal => {
    const signal = toServiceSignal(signalTask({ id: taskId }));
    if (!signal) throw new Error('задача не распознана как сигнал');
    return { ...signal, contactId: 1, dealId: 2, ...overrides };
};

const run = (overrides: Partial<SignalRun>): SignalRun => ({
    domain: DOMAIN,
    dryRun: false,
    written: [],
    existing: [],
    withoutCompany: [],
    failed: [],
    ...overrides,
});

describe('сводка по сервисным сигналам', () => {
    it('ничего нового — сообщения нет', () => {
        expect(formatSignalRun(run({}))).toBeNull();
    });

    it('у задачи — важность, найденные связи и ссылка', () => {
        const text = formatSignalRun(
            run({ written: [linked(501, { contactId: null })] }),
        );
        expect(text).toContain('Важная, контакта нет, сделка найдена');
        expect(text).toContain(
            `https://${DOMAIN}/company/personal/user/0/tasks/task/view/501/`,
        );
        expect(text).not.toContain('Пробный режим');
    });

    it('новый вид сигнала называется один раз, с принятой важностью', () => {
        const signal = {
            name: 'Новый сигнал',
            isNewName: true,
            importance: SignalImportance.regular,
        };
        const text = formatSignalRun(
            run({ written: [linked(501, signal), linked(502, signal)] }),
        );
        expect(text).toContain('важность по приоритету задачи: 1');
        expect(text).toContain('• Новый сигнал — Обычная');
    });

    it('длинный список обрезается, сообщение помещается в Telegram', () => {
        const many = Array.from({ length: 200 }, (_, index) =>
            linked(index + 1, {
                title: 'я'.repeat(300),
                name: `${index} ${'ю'.repeat(300)}`,
                isNewName: true,
            }),
        );
        const text =
            formatSignalRun(
                run({
                    dryRun: true,
                    written: many,
                    existing: many,
                    withoutCompany: many,
                    failed: many.map(signal => ({
                        ...signal,
                        error: 'о'.repeat(500),
                    })),
                }),
            ) ?? '';
        expect(text).toContain('…и ещё 196');
        expect(text.length).toBeLessThan(4000);
    });
});
