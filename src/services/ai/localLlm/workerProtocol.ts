import type {
  LocalLlmChatMessage,
  LocalLlmErrorCode,
  LocalLlmInferenceVerification,
  LocalLlmModelSpec,
  LocalLlmProgress,
} from "./types";

export type LocalLlmWorkerRequest =
  | { id: string; type: "load"; model: LocalLlmModelSpec }
  | {
      id: string;
      type: "generate";
      modelId: string;
      messages: LocalLlmChatMessage[];
      options: {
        maxNewTokens?: number;
        temperature?: number;
        topP?: number;
        doSample?: boolean;
        repetitionPenalty?: number;
      };
    }
  | { id: string; type: "verify"; model: LocalLlmModelSpec }
  | { id: string; type: "unload" };

export type LocalLlmWorkerResponse =
  | { id: string; type: "progress"; progress: LocalLlmProgress }
  | { id: string; type: "token"; token: string }
  | {
      id: string;
      type: "result";
      result:
        | { kind: "load"; loadMs: number }
        | { kind: "generate"; text: string; tokens?: number; durationMs: number; modelId: string }
        | { kind: "verify"; verification: LocalLlmInferenceVerification }
        | { kind: "unload" };
    }
  | { id: string; type: "error"; code: LocalLlmErrorCode; message: string };
