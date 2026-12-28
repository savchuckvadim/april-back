import { SignalImportance } from '../consts/signal-importance.const';
import { signalNumber, toServiceSignal } from '../lib/service-signal.mapper';
import { ServiceSignal } from '../types/service-signal.type';
import { FakeTask } from './helpers/fake-signals-portal';
import {
    signalDescription,
    signalLine,
    signalTask,
} from './helpers/signal-task.fixture';

const parse = (overrides: Partial<FakeTask> = {}): ServiceSignal => {
    const signal = toServiceSignal(signalTask(overrides));
    if (!signal) throw new Error('задача не распознана как сигнал');
    return signal;
};

const emailsOf = (...lines: string[]): string[] =>
    parse({ description: signalDescription(...lines) }).emails;

describe('разбор задачи «Сервисный сигнал»', () => {
    it('номер, вид сигнала, компания и сроки', () => {
        expect(parse()).toMatchObject({
            taskId: 501,
            number: '7000001',
            name: 'Понижение активности пользователя в системе',
            companyId: 100,
            responsibleId: 42,
            createdDate: '2026-12-28T09:30:00+03:00',
            deadline: '2026-12-30T19:00:00+03:00',
        });
    });

    it('задача без номера в начале названия — не сигнал', () => {
        for (const title of ['Позвонить клиенту', 'Сигнал (7000001)', '']) {
            expect(toServiceSignal(signalTask({ title }))).toBeNull();
        }
    });

    it('пустые поля задачи не ломают разбор', () => {
        expect(
            parse({
                description: null,
                deadline: null,
                priority: undefined,
                responsibleId: undefined,
                ufCrmTask: false,
            }),
        ).toMatchObject({
            companyId: null,
            links: [],
            emails: [],
            deadline: '',
            responsibleId: 0,
        });
    });

    it('мнемоники и лишние пробелы в названии убираются', () => {
        const { title } = parse({
            title: ' (7000001)  Предложение услуг &quot;ПК&quot;  (комплект) ',
        });
        expect(title).toBe('(7000001) Предложение услуг "ПК" (комплект)');
        expect(signalNumber('(7000001)&nbsp;Название')).toBe('7000001');
    });
});

describe('почта пользователя в описании', () => {
    it('берётся из логина, регистр подписи не важен', () => {
        expect(
            emailsOf(signalLine('ЛОГИН Пользователя', 'User@Example.com')),
        ).toEqual(['user@example.com']);
    });

    it('читается из всех известных подписей, логин — первым', () => {
        expect(
            emailsOf(
                signalLine('E-mail члена клуба ГАРАНТ', 'club@example.com'),
                signalLine('Email администратора', 'admin@example.com'),
                signalLine('Email пользователя', 'mail@example.com'),
                signalLine('Логин пользователя', 'login@example.com'),
            ),
        ).toEqual([
            'login@example.com',
            'mail@example.com',
            'admin@example.com',
            'club@example.com',
        ]);
    });

    it('пустые теги и ссылка вокруг адреса не мешают', () => {
        expect(
            emailsOf(
                signalLine(
                    'Email пользователя',
                    '[url=mailto:a@example.com]a@example.com[/url][B][/B] ',
                ),
            ),
        ).toEqual(['a@example.com']);
    });

    it('логин не почтой и пустое значение пропускаются', () => {
        expect(
            emailsOf(
                signalLine('Логин пользователя', 'ivanov-2'),
                signalLine('Email пользователя', ''),
            ),
        ).toEqual([]);
    });

    it('почта из текста сценария звонка — не почта клиента', () => {
        expect(emailsOf()).toEqual([]);
    });
});

describe('важность сигнала', () => {
    const importanceOf = (name: string, priority = '1') => {
        const signal = parse({ title: `(7000001) ${name}`, priority });
        return [signal.importance, signal.isNewName];
    };

    it('берётся из справочника, кавычки и регистр не важны', () => {
        expect(
            importanceOf('понижение активности пользователя в системе'),
        ).toEqual([SignalImportance.important, false]);
        expect(
            importanceOf('Пользователь отписался от рассылки "Открой ГАРАНТ"'),
        ).toEqual([SignalImportance.regular, false]);
        expect(importanceOf('Предложение услуг ПК/СЭ (комплект)')).toEqual([
            SignalImportance.notImportant,
            false,
        ]);
    });

    it('из похожих названий выбирается самое длинное', () => {
        // Короткое «… вошел в Интернет-версию» — «Обычная», это — «Важная».
        expect(
            importanceOf(
                'Пользователь недействующего комплекта отправил заявку на возобновление полноценного доступа к ИВ систему',
            ),
        ).toEqual([SignalImportance.important, false]);
    });

    it('нового вида нет в справочнике — решает приоритет задачи', () => {
        expect(importanceOf('Совсем новый сигнал', '2')).toEqual([
            SignalImportance.important,
            true,
        ]);
        expect(importanceOf('Совсем новый сигнал', '1')).toEqual([
            SignalImportance.regular,
            true,
        ]);
    });
});
