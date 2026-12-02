import 'reflect-metadata';
import { DECORATORS } from '@nestjs/swagger/dist/constants';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { LlmPromptController } from '../controllers/llm-prompt.controller';
import { LlmPromptRunDto } from '../dto/llm-prompt.dto';
import {
    LlmPromptService,
    type LlmPromptInput,
} from '../services/llm-prompt.service';

const DOMAIN = 'garant.bitrix24.ru';
const BASE = { target: 'vibecode', userContent: 'Сделай резюме' };

/** Поля запроса с ошибками валидации. */
const errorFieldsOf = async (payload: Record<string, unknown>) =>
    (await validate(plainToInstance(LlmPromptRunDto, payload))).map(
        error => error.property,
    );

const input = (over: Partial<LlmPromptInput> = {}): LlmPromptInput => ({
    target: 'vibecode',
    domain: DOMAIN,
    systemPrompt: null,
    userContent: 'Сделай резюме',
    model: null,
    temperature: null,
    requestedBy: 'vadim',
    ...over,
});

/** Сервис над шлюзом, который отвечает с температурой или без неё. */
const makeService = (answeredTemperature?: number) => {
    const gateway = {
        complete: jest.fn().mockResolvedValue({
            result: { answer: 'ответ' },
            usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
            model: 'bitrix/bitrixgpt-5.5',
            provider: 'vibecode',
            ...(answeredTemperature === undefined
                ? {}
                : { temperature: answeredTemperature }),
        }),
        configurationIssueOf: jest.fn().mockResolvedValue(null),
    };
    const orchestrator = { complete: jest.fn().mockResolvedValue('текст') };
    const service = new LlmPromptService(
        gateway as never,
        orchestrator as never,
    );
    return { service, gateway, orchestrator };
};

describe('LlmPromptRunDto: температура', () => {
    it('без температуры, null, 0, 0.7 и 2 — запрос годен', async () => {
        expect(await errorFieldsOf(BASE)).toEqual([]);
        for (const temperature of [null, 0, 0.7, 2]) {
            expect(await errorFieldsOf({ ...BASE, temperature })).toEqual([]);
        }
    });

    it('Swagger: поле необязательное и nullable, границы 0–2', () => {
        const property = Reflect.getMetadata(
            DECORATORS.API_MODEL_PROPERTIES,
            LlmPromptRunDto.prototype,
            'temperature',
        ) as Record<string, unknown>;

        expect(property).toMatchObject({
            required: false,
            nullable: true,
            minimum: 0,
            maximum: 2,
        });
    });

    it('вне 0–2, строка, NaN и бесконечность — отказ по полю temperature', async () => {
        for (const temperature of [-0.1, 2.1, '0.5', NaN, Infinity]) {
            expect(await errorFieldsOf({ ...BASE, temperature })).toEqual([
                'temperature',
            ]);
        }
    });
});

describe('LlmPromptController: температура доходит до сервиса', () => {
    it('задана — числом, не задана или null — null', async () => {
        const service = {
            run: jest.fn().mockResolvedValue({ text: 'ответ' }),
        };
        const controller = new LlmPromptController(service as never);

        await controller.run(
            plainToInstance(LlmPromptRunDto, { ...BASE, temperature: 0 }),
            undefined,
        );
        await controller.run(plainToInstance(LlmPromptRunDto, BASE), undefined);
        await controller.run(
            plainToInstance(LlmPromptRunDto, { ...BASE, temperature: null }),
            undefined,
        );

        const sent = service.run.mock.calls as [LlmPromptInput][];
        expect(sent[0][0].temperature).toBe(0);
        expect(sent[1][0].temperature).toBeNull();
        expect(sent[2][0].temperature).toBeNull();
    });
});

describe('LlmPromptService: температура в запросе шлюза и признак в ответе', () => {
    it('задана — уходит в запрос шлюза; ответ с температурой — temperatureSent: true', async () => {
        const { service, gateway } = makeService(0.2);

        const result = await service.run(input({ temperature: 0.2 }));

        expect(gateway.complete).toHaveBeenCalledWith(
            expect.objectContaining({
                temperature: 0.2,
                providers: ['vibecode'],
            }),
        );
        expect(result.temperatureSent).toBe(true);
    });

    it('поставщик отказал и запрос повторён без неё — temperatureSent: false', async () => {
        const { service } = makeService();

        const result = await service.run(input({ temperature: 0.2 }));

        expect(result.temperatureSent).toBe(false);
    });

    it('не задана — в запросе шлюза поля нет (решает портал); ответил с температурой портала — true', async () => {
        const { service, gateway } = makeService(0.3);

        const result = await service.run(input());

        const [request] = gateway.complete.mock.calls[0] as [object];
        expect('temperature' in request).toBe(false);
        expect(result.temperatureSent).toBe(true);
    });

    it('модель контура резюме — температура не уходит, temperatureSent: false', async () => {
        const { service, gateway, orchestrator } = makeService(0.2);

        const result = await service.run(
            input({ target: 'gigachat', temperature: 0.2 }),
        );

        expect(gateway.complete).not.toHaveBeenCalled();
        expect(orchestrator.complete).toHaveBeenCalledTimes(1);
        expect(result.temperatureSent).toBe(false);
    });
});
