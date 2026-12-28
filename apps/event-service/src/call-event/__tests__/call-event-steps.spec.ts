import { CallEventSteps } from '../lib/call-event-steps';
import { CallEventStep } from '../types/call-event.type';
import { callEvent } from './helpers/call-event.fixture';

const { report, clientFields } = CallEventStep;

describe('шаги обработки события', () => {
    it('начало шага сохраняется до записи, итог — после', async () => {
        const event = callEvent();
        await new CallEventSteps(event).run(report, () => {
            expect(event.saved).toEqual([{ started: [report], done: {} }]);
            return Promise.resolve(['записано']);
        });
        expect(event.saved.at(-1)).toEqual({
            started: [report],
            done: { report: ['записано'] },
        });
    });

    it('законченный шаг второй раз не выполняется', async () => {
        const event = callEvent(undefined, {
            started: [report],
            done: { report: ['записано'] },
        });
        const action = jest.fn();
        const steps = new CallEventSteps(event);
        await steps.run(report, action);
        expect(action).not.toHaveBeenCalled();
        expect(steps.lines).toEqual(['записано']);
    });

    it('после сбоя шаг знает, что его уже начинали', async () => {
        const event = callEvent();
        const steps = new CallEventSteps(event);
        await expect(
            steps.run(report, () => Promise.reject(new Error('сбой'))),
        ).rejects.toThrow('сбой');
        expect(event.progress).toEqual({ started: [report], done: {} });

        const action = jest.fn(() => Promise.resolve([]));
        await steps.run(report, action);
        expect(action).toHaveBeenCalledWith(true);
    });

    it('строки сводки — по порядку шагов, а не по времени записи', async () => {
        const event = callEvent();
        const steps = new CallEventSteps(event);
        await steps.run(clientFields, () => Promise.resolve(['поля']));
        await steps.run(report, () => Promise.resolve(['отчёт']));
        expect(steps.lines).toEqual(['отчёт', 'поля']);
    });
});
