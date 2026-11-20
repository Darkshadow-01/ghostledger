import type { PauseContext, PauseResult, PauseForHuman } from '@ghostledger/runner';

export class MockPauseHandler {
  public readonly calls: PauseContext[] = [];
  private defaultAction: 'continue' | 'abort' = 'continue';

  constructor(defaultAction: 'continue' | 'abort' = 'continue') {
    this.defaultAction = defaultAction;
  }

  public setAction(action: 'continue' | 'abort'): void {
    this.defaultAction = action;
  }

  public getHandler(): PauseForHuman {
    return async (ctx: PauseContext): Promise<PauseResult> => {
      this.calls.push(ctx);
      return { action: this.defaultAction };
    };
  }

  public clear(): void {
    this.calls.length = 0;
  }
}
