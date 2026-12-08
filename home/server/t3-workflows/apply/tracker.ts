import { request } from "node:http";

const socketPath = process.env.APPLY_TRACKER_SOCKET;
if (!socketPath) throw new Error("APPLY_TRACKER_SOCKET is not set for the T3 server");

export const tracker = (tool, input = {}) =>
  new Promise((resolve, reject) => {
    const body = JSON.stringify(input);
    const call = request(
      { socketPath, path: `/tools/${tool}`, method: "POST", timeout: 60000, headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) } },
      (response) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => (text += chunk));
        response.on("end", () => {
          let parsed;
          try {
            parsed = JSON.parse(text);
          } catch {
            return reject(new Error(`tracker ${tool} returned HTTP ${response.statusCode} with an unreadable body`));
          }
          if (response.statusCode !== 200) return reject(new Error(`tracker ${tool} failed: ${parsed.error}`));
          resolve(parsed.result);
        });
      },
    );
    call.on("timeout", () => call.destroy(new Error(`tracker ${tool} timed out`)));
    call.on("error", reject);
    call.end(body);
  });
