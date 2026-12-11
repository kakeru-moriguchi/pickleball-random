import { generate, type Request } from "./generate";
self.onmessage = (event: MessageEvent<Request>) => {
  try {
    const result = generate(event.data, (attempt, total) => self.postMessage({ type: "progress", attempt, total }));
    self.postMessage({ type: "done", result });
  } catch (cause) { self.postMessage({ type: "error", message: cause instanceof Error ? cause.message : "生成できませんでした。設定をご確認ください。" }); }
};
