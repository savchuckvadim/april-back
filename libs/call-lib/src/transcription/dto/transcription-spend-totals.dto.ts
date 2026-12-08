import { ApiProperty } from '@nestjs/swagger';
import {
    TRANSCRIPTION_SPEND_PROVIDERS,
    type SpendByProvider,
    type SpendTotals,
    type TranscriptionSpendProvider,
} from '../lib/transcription-spend.util';

/** Расход по одному распознавателю. */
export class TranscriptionSpendProviderDto implements SpendByProvider {
    @ApiProperty({
        description:
            'Распознаватель: yandex — Yandex SpeechKit (платный), vibecode — VibeCode, ' +
            'whisper-groq — облачный Whisper в Groq (бесплатно), whisper-cloudru — облачный ' +
            'Whisper в Cloud.ru (платный), whisper — свой Whisper (свой сервер, Whisper портала, ' +
            'записи до 08.12.2026 и длинные звонки кусками), other — прочие записи.',
        type: String,
        enum: TRANSCRIPTION_SPEND_PROVIDERS,
        example: 'yandex',
    })
    provider: TranscriptionSpendProvider;

    @ApiProperty({
        description: 'Название распознавателя для показа.',
        type: String,
        example: 'Whisper · Cloud.ru',
    })
    label: string;

    @ApiProperty({
        description:
            'Платный ли распознаватель: деньги идут Яндексу и Cloud.ru.',
        type: Boolean,
        example: true,
    })
    paid: boolean;

    @ApiProperty({
        description: 'Сколько звонков распознано.',
        type: Number,
        example: 412,
    })
    calls: number;

    @ApiProperty({
        description:
            'Сумма длительностей звонков, минут (один знак после запятой).',
        type: Number,
        example: 5320.4,
    })
    minutes: number;

    @ApiProperty({
        description:
            'Оплачиваемые минуты. У Яндекса звонок короче 15 секунд — как 15 секунд; ' +
            'у Cloud.ru — фактические минуты, без минимума. У бесплатных распознавателей — 0.',
        type: Number,
        example: 5331.2,
    })
    billedMinutes: number;

    @ApiProperty({
        description:
            'Расход в рублях по цене минуты из «Настроек приложения» (своя у Яндекса и у Cloud.ru). ' +
            'У бесплатных распознавателей — 0.',
        type: Number,
        example: 3198.72,
    })
    rub: number;

    @ApiProperty({
        description:
            'Звонков без длительности: в минуты и рубли не попали, расход по ним занижен.',
        type: Number,
        example: 0,
    })
    unknownDurationCalls: number;
}

/** Итог среза: все распознаватели и отдельно Яндекс. */
export class TranscriptionSpendTotalsDto implements SpendTotals {
    @ApiProperty({
        description: 'Всего распознанных звонков.',
        type: Number,
        example: 1250,
    })
    calls: number;

    @ApiProperty({
        description: 'Всего минут записей, всеми распознавателями.',
        type: Number,
        example: 9800.5,
    })
    minutes: number;

    @ApiProperty({
        description:
            'Рубли Яндекса (Cloud.ru — отдельно в cloudruRub); по ним срабатывает месячный лимит Яндекса портала.',
        type: Number,
        example: 3198.72,
    })
    rub: number;

    @ApiProperty({
        description:
            'Рубли облачного Whisper Cloud.ru — по его цене минуты из «Настроек приложения», в лимит Яндекса не входят.',
        type: Number,
        example: 51.38,
    })
    cloudruRub: number;

    @ApiProperty({
        description: 'Звонков, распознанных Яндексом.',
        type: Number,
        example: 412,
    })
    yandexCalls: number;

    @ApiProperty({
        description: 'Минут записей, распознанных Яндексом.',
        type: Number,
        example: 5320.4,
    })
    yandexMinutes: number;

    @ApiProperty({
        description: 'Звонков без длительности во всём срезе.',
        type: Number,
        example: 0,
    })
    unknownDurationCalls: number;

    @ApiProperty({
        description:
            'Отправок записей в Яндекс по счётчику отправок, включая повторы одного звонка: ' +
            'Яндекс берёт деньги за каждую. Больше «звонков, распознанных Яндексом» — звонки ' +
            'уходили и оплачивались повторно. null — счётчика за этот срез нет: дни до его ' +
            'запуска (19.11.2026), дни старше 120 суток и разрез по сотрудникам.',
        type: Number,
        nullable: true,
        example: 415,
    })
    yandexSubmissions: number | null;

    @ApiProperty({
        description:
            'Минут записей во всех отправках в Яндекс по тому же счётчику (длительность по ' +
            'телефонии, один знак после запятой); null — счётчика за срез нет.',
        type: Number,
        nullable: true,
        example: 5410.7,
    })
    yandexSubmittedMinutes: number | null;
}
