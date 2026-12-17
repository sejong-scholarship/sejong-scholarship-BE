// 현재 시각 주입용. 테스트에서 고정 시계로 바꿔 끼운다.
export const CLOCK = Symbol('CLOCK');

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };
