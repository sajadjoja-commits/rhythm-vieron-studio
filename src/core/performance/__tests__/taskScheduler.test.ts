import { describe, it, expect } from "vitest";
import { TaskAbortedError, TaskScheduler } from "../taskScheduler";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

describe("TaskScheduler", () => {
  it("never exceeds the configured concurrency", async () => {
    const scheduler = new TaskScheduler({ concurrency: 2 });
    let active = 0;
    let peak = 0;

    const tasks = Array.from({ length: 6 }, (_, i) =>
      scheduler.schedule(async () => {
        active++;
        peak = Math.max(peak, active);
        await sleep(10);
        active--;
        return i;
      })
    );

    const results = await Promise.all(tasks);
    expect(results).toEqual([0, 1, 2, 3, 4, 5]);
    expect(peak).toBeLessThanOrEqual(2);
    const stats = scheduler.stats();
    expect(stats.completed).toBe(6);
    expect(stats.active).toBe(0);
    expect(stats.pending).toBe(0);
  });

  it("runs higher priority tasks first", async () => {
    const scheduler = new TaskScheduler({ concurrency: 1 });
    let releaseFirst: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const order: string[] = [];
    const first = scheduler.schedule(async () => {
      order.push("first");
      await gate;
    });
    const low = scheduler.schedule(async () => {
      order.push("low");
    }, { priority: 0 });
    const high = scheduler.schedule(async () => {
      order.push("high");
    }, { priority: 10 });

    await sleep(5);
    releaseFirst();
    await Promise.all([first, low, high]);
    expect(order).toEqual(["first", "high", "low"]);
  });

  it("retries a failing task up to the configured limit", async () => {
    const scheduler = new TaskScheduler({ concurrency: 1, retries: 2, retryDelayMs: 0 });
    let attempts = 0;
    const value = await scheduler.schedule(async () => {
      attempts++;
      if (attempts < 3) throw new Error(`fail ${attempts}`);
      return "ok";
    });
    expect(value).toBe("ok");
    expect(attempts).toBe(3);
    expect(scheduler.stats().retried).toBe(2);
    expect(scheduler.stats().failed).toBe(0);
  });

  it("rejects queued and active tasks on cancelAll", async () => {
    const scheduler = new TaskScheduler({ concurrency: 1 });
    const running = scheduler.schedule(() => new Promise(() => {}));
    const queued = scheduler.schedule(async () => "never");

    await sleep(5);
    scheduler.cancelAll("test cancel");

    const settled = await Promise.allSettled([running, queued]);
    expect(settled[0].status).toBe("rejected");
    expect(settled[1].status).toBe("rejected");
    for (const outcome of settled) {
      if (outcome.status === "rejected") {
        expect(outcome.reason).toBeInstanceOf(TaskAbortedError);
      }
    }
  });

  it("drain resolves when the queue is empty", async () => {
    const scheduler = new TaskScheduler({ concurrency: 2 });
    for (let i = 0; i < 4; i++) scheduler.schedule(() => sleep(5));
    await scheduler.drain();
    expect(scheduler.stats().pending).toBe(0);
    expect(scheduler.stats().active).toBe(0);
  });
});
