export type SpeechRequest =
  | { type: "load"; dir: string }
  | { type: "audio"; samples: Float32Array }
  /** Forget what has been heard; segments carry the epoch so late ones can be dropped. */
  | { type: "reset"; epoch: number }
  | { type: "transcribe"; id: number; samples: Float32Array };

export type SpeechResponse =
  | { type: "ready" }
  | { type: "segment"; text: string; epoch: number }
  | { type: "result"; id: number; text: string }
  | { type: "error"; id?: number; message: string };
