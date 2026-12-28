import {
    CallEvent,
    CallEventProgress,
    CallEventStep,
} from '../types/call-event.type';

/** Выполняет каждый шаг события один раз, сколько бы раз ни шло задание. */
export class CallEventSteps {
    constructor(private readonly event: CallEvent) {}

    /** Строки сводки обо всех законченных шагах, и на прошлых попытках тоже. */
    get lines(): string[] {
        const { done } = this.event.progress;
        return Object.values(CallEventStep).flatMap(step => done[step] ?? []);
    }

    /**
     * @param action пишет в Битрикс и возвращает строки сводки. `isRepeat` —
     * шаг уже начинался: сначала нужно проверить, дошли ли команды.
     */
    async run(
        step: CallEventStep,
        action: (isRepeat: boolean) => Promise<string[]>,
    ): Promise<void> {
        const { started, done } = this.event.progress;
        if (done[step]) return;
        const isRepeat = started.includes(step);
        if (!isRepeat) await this.save({ started: [...started, step], done });

        const lines = await action(isRepeat);
        await this.save({
            started: this.event.progress.started,
            done: { ...done, [step]: lines },
        });
    }

    private async save(progress: CallEventProgress): Promise<void> {
        this.event.progress = progress;
        await this.event.save(progress);
    }
}
