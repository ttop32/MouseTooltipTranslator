import ky from "ky";
import localLlm from "/src/translator/localLlm.js";

jest.mock("ky", () => ({ get: jest.fn() }));

test("LLM Hub lists chat models available to the supplied key", async () => {
  const data = [
    { id: "qwen4-max", supported_endpoint_types: ["openai"] },
    { id: "both", supported_endpoint_types: ["openai-response", "openai"] },
    { id: "responses", supported_endpoint_types: ["openai-response"] },
    { id: "gemini-3-pro-image", supported_endpoint_types: ["openai"] },
    { id: "gemini-nano-banana-3", supported_endpoint_types: ["openai"] },
    { id: "unknown" },
  ];
  ky.get.mockReturnValue({ json: async () => ({ data }) });
  const base = "https://api.llmhub.com.cn/v1";
  expect(await localLlm.getModels(base, "test-key", "llmhub")).toEqual(["qwen4-max", "both"]);
  expect(ky.get).toHaveBeenCalledWith(
    "https://api.llmhub.com.cn/v1/models",
    expect.objectContaining({ headers: { Authorization: "Bearer test-key" } })
  );
  // A manually configured endpoint keeps the existing discovery behavior.
  expect(await localLlm.getModels(base, "test-key", "custom")).toEqual(data.map((m) => m.id));
});
