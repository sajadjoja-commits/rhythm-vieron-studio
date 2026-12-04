/**
 * Vireon Shared Core — Bounded task scheduler
 * ===========================================
 *
 * Keeps heavy work (frame decode, audio mix, encode finalise) off the UI
 * thread's critical path by running a bounded number of tasks at once, with
 * priority ordering, cooperative cancellation and bounded retries.
 *
 * This module is intentionally free of DOM / React / worker APIs so it can be
 * reused by the Web export pipeline and mirrored by native code.
 */

export interface SchedulerOptions {
  /** Maximum tasks running at the same time (>= 1). */
  concurrency?: number;
  /** Extra attempts after the first failure (0 = no retry). */
  retries?: number;
  /** Delay between retries in ms. */
  retryDelayMs?: number;
}

export interface ScheduleOptions {
  /** Higher runs first; equal priorities keep insertion order. */
  priority?: number;
  /** Optional human label for diagnostics. */
  label?: string;
}

export interface SchedulerStats {
  pending: number;
  active: number;
  completed: number;
  failed: number;
  retried: number;
  cancelled: number;
}

export class TaskAbortedError extends Error {
  constructor(message = "Task cancelled") {
    super(message);
    this.name = "AbortError";
  }
}

interface PendingTask<T> {
  id: number;
  sequence: number;
  priority: number;
  label?: string;
  run: (signal: AbortSignal) => Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
  attempts: number;
  controller: AbortController;
}

const ABORT_SENTINEL = Symbol("vireon-task-abort");

export class TaskScheduler {
  private readonly concurrency: number;
  private readonly retries: number;
  private readonly retryDelayMs: number;

  private pending: PendingTask<any>[] = [];
  private active = 0;
  private sequence = 0;
  private nextId = 1;

  private completed = 0;
  private failed = 0;
  private retried = 0;
  private cancelled = 0;

  private drainWaiters: Array<() => void> = [];

  constructor(options: SchedulerOptions = {}) {
    this.concurrency = Math.max(1, Math.floor(options.concurrency ?? 2));
    this.retries = Math.max(0, Math.floor(options.retries ?? 0));
    this.retryDelayMs = Math.max(0, Math.floor(options.retryDelayMs ?? 0));
  }

  /** Queues a task and resolves with its result. */
  schedule<T>(
    run: (signal: AbortSignal) => Promise<T>,
    options: ScheduleOptions = {}
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const task: PendingTask<T> = {
        id: this.nextId++,
        sequence: this.sequence++,
        priority: options.priority ?? 0,
        label: options.label,
        run,
        resolve,
        reject,
        attempts: 0,
        controller: new AbortController(),
      };
      this.pending.push(task);
      this.pump();
    });
  }

  /** Aborts active work and rejects every queued task. */
  cancelAll(reason = "Scheduler cancelled"): void {
    const queued = this.pending;
    this.pending = [];
    for (const task of queued) {
      task.reject(new TaskAbortedError(reason));
      this.cancelled++;
    }
    this.cancelled += this.active;
    // Active tasks observe their signal; the race in `runTask` also rejects.
    for (const task of this.activeTasks) {
      task.controller.abort();
    }
    this.checkDrain();
  }

  /** Resolves when nothing is pending or active. */
  drain(): Promise<void> {
    if (this.pending.length === 0 && this.active === 0) return Promise.resolve();
    return new Promise<void>((resolve) => this.drainWaiters.push(resolve));
  }

  stats(): SchedulerStats {
    return {
      pending: this.pending.length,
      active: this.active,
      completed: this.completed,
      failed: this.failed,
      retried: this.retried,
      cancelled: this.cancelled,
    };
  }

  private activeTasks: PendingTask<any>[] = [];

  private pump(): void {
    while (this.active < this.concurrency && this.pending.length > 0) {
      const task = this.takeHighestPriority();
      if (!task) break;
      this.active++;
      this.activeTasks.push(task);
      void this.runTask(task);
    }
    this.checkDrain();
  }

  private takeHighestPriority(): PendingTask<any> | undefined {
    if (this.pending.length === 0) return undefined;
    let bestIndex = 0;
    for (let i = 1; i < this.pending.length; i++) {
      const candidate = this.pending[i];
      const best = this.pending[bestIndex];
      if (
        candidate.priority > best.priority ||
        (candidate.priority === best.priority && candidate.sequence < best.sequence)
      ) {
        bestIndex = i;
      }
    }
    return this.pending.splice(bestIndex, 1)[0];
  }

  private async runTask(task: PendingTask<any>): Promise<void> {
    let settled = false;
    try {
      // Race so a cancelled task rejects even if the worker ignores the signal.
      const abortPromise = new Promise<typeof ABORT_SENTINEL>((resolve) => {
        if (task.controller.signal.aborted) {
          resolve(ABORT_SENTINEL);
          return;
        }
        task.controller.signal.addEventListener(
          "abort",
          () => resolve(ABORT_SENTINEL),
          { once: true }
        );
      });

      const result = await Promise.race([
        task.run(task.controller.signal),
        abortPromise,
      ]);

      if (result === ABORT_SENTINEL) throw new TaskAbortedError();

      settled = true;
      this.completed++;
      task.resolve(result);
    } catch (error) {
      if (error instanceof TaskAbortedError) {
        if (!settled) {
          settled = true;
          this.failed++;
          task.reject(error);
        }
      } else if (task.attempts < this.retries && !task.controller.signal.aborted) {
        task.attempts++;
        this.retried++;
        this.active--;
        this.activeTasks = this.activeTasks.filter((t) => t.id !== task.id);
        if (this.retryDelayMs > 0 && typeof setTimeout === "function") {
          setTimeout(() => {
            this.pending.push(task);
            this.pump();
          }, this.retryDelayMs);
        } else {
          this.pending.push(task);
          this.pump();
        }
        return;
      } else if (!settled) {
        settled = true;
        this.failed++;
        task.reject(error);
      }
    } finally {
      if (settled) {
        this.active--;
        this.activeTasks = this.activeTasks.filter((t) => t.id !== task.id);
        this.pump();
      }
    }
  }

  private checkDrain(): void {
    if (this.pending.length === 0 && this.active === 0 && this.drainWaiters.length > 0) {
      const waiters = this.drainWaiters;
      this.drainWaiters = [];
      for (const resolve of waiters) resolve();
    }
  }
}
