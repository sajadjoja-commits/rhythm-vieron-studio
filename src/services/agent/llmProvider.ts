/**
 * Local LLM provider abstraction for the on-device director.
 *
 * The only production provider is the dedicated local Web Worker running the
 * verified on-device model (see `localLlmModel.ts`). It never contacts a cloud
 * API; when the model is not installed/verified the planner falls back to the
 * deterministic parser instead of pretending an LLM replied.
 */

import { localLlmManager, type LocalLlmModelManager } from "@/services/ai/localLlmModel";
import { DEFAULT_LOCAL_LLM_MODEL } from "@/services/ai/localLlm/spec";
import type {
  LocalLlmChatMessage,
  LocalLlmGenerateResult,
} from "@/services/ai/localLlm/types";

export interface LocalLlmProviderGenerateOptions {
  maxNewTokens?: number;
  temperature?: number;
  topP?: number;
  doSample?: boolean;
  repetitionPenalty?: number;
  signal?: AbortSignal;
  onToken?: (token: string) => void;
}

export interface LocalLlmProvider {
  readonly id: string;
  readonly kind: "local-worker-llm";
  /** True only when the on-device model is verified and ready. */
  isAvailable(): Promise<boolean>;
  generate(
    messages: LocalLlmChatMessage[],
    options?: LocalLlmProviderGenerateOptions
  ): Promise<LocalLlmGenerateResult>;
  cancel(): void;
}

const MODEL_ID = DEFAULT_LOCAL_LLM_MODEL.id;

/** Default provider backed by the verified on-device worker model. */
export class WorkerLocalLlmProvider implements LocalLlmProvider {
  readonly id = MODEL_ID;
  readonly kind = "local-worker-llm" as const;

  constructor(private readonly manager: LocalLlmModelManager = localLlmManager) {}

  async isAvailable(): Promise<boolean> {
    try {
      const status = await this.manager.getStatus(this.id);
      return Boolean(status.ready);
    } catch {
      return false;
    }
  }

  async generate(
    messages: LocalLlmChatMessage[],
    options: LocalLlmProviderGenerateOptions = {}
  ): Promise<LocalLlmGenerateResult> {
    return await this.manager.generate(messages, {
      modelId: this.id,
      ...options,
    });
  }

  cancel(): void {
    this.manager.cancel();
  }
}

export const localLlmProvider = new WorkerLocalLlmProvider();
