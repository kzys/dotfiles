// A day, in seconds: hc's own default is 3 minutes.
const TIMEOUT = "86400";
const TYPE = "wait-for-agent";

/** Returns the addresses that a session, given as its entries, was still
 * waiting for. */
const saved = (entries) =>
  entries.findLast((e) => e.type === "custom" && e.customType === TYPE)?.data.addresses ?? [];

/** Adds the wait_for_agent tool to pi, which has no background commands:
 * it returns at once, and a message starts a new turn when the wait ends.
 * Waits are saved in the session, and start again when it is reloaded or
 * resumed. While pi is busy, a message is held back, checking every
 * retryMs: one that pi queues is lost if the user interrupts the turn. */
export default function (pi, retryMs = 1000) {
  // The addresses being waited for, until their message is sent.
  const waits = new Set();
  let session = new AbortController();
  let ctx;

  const save = () => pi.appendEntry(TYPE, { addresses: [...waits] });

  async function wait(address) {
    const { signal } = session;
    const result = await pi.exec("hc", ["wait", address, "--timeout", TIMEOUT, "--json"], { signal });
    // Once its session is gone, pi and ctx can't be used anymore.
    while (!signal.aborted && !ctx.isIdle()) await new Promise((resolve) => setTimeout(resolve, retryMs));
    if (signal.aborted) return;
    waits.delete(address);
    save();
    const output = [result.stdout, result.stderr].map((s) => s.trim()).filter(Boolean).join("\n");
    pi.sendMessage({
      customType: TYPE,
      content: `The wait for ${address} ended with exit code ${result.code}:\n${output}`,
      display: true,
    }, { triggerTurn: true, deliverAs: "followUp" });
  }

  pi.registerTool({
    name: "wait_for_agent",
    label: "Wait for agent",
    description: "Wait in the background until the agent in a Herdr terminal stops working. " +
      "Returns at once; a message with the output of `hc wait --json` arrives when the wait ends.",
    promptSnippet: "Wait in the background until an agent in a Herdr terminal stops working",
    promptGuidelines: ["After calling wait_for_agent, end your turn instead of polling: its message starts a new one."],
    parameters: {
      type: "object",
      properties: { address: { type: "string", description: "The terminal's address, such as t7" } },
      required: ["address"],
    },
    async execute(_id, { address }) {
      // These exit at the end of the turn, before any wait could.
      if (["print", "json"].includes(ctx.mode)) throw new Error(`Can't wait in the background in ${ctx.mode} mode.`);
      const text = waits.has(address) ? `Already waiting for ${address}.` : `Waiting for ${address}.`;
      if (!waits.has(address)) {
        waits.add(address);
        save();
        void wait(address);
      }
      return { content: [{ type: "text", text }], details: {} };
    },
  });

  pi.on("session_start", (_event, context) => {
    ctx = context;
    session = new AbortController();
    for (const address of saved(ctx.sessionManager.getBranch())) {
      waits.add(address);
      void wait(address);
    }
  });

  pi.on("session_shutdown", () => {
    session.abort();
    waits.clear();
  });
}
