/** How anyone checks the books without trusting us: read the topic straight off a Hedera mirror node. */
export function Verify({ topicId }: { topicId: string }) {
  const cmd = `curl -s "https://testnet.mirrornode.hedera.com/api/v1/topics/${topicId}/messages?order=desc&limit=25" \\\n  | jq -r '.messages[].message | @base64d'`;
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-side p-3">
      <h3 className="text-sm font-semibold">Verify it yourself</h3>
      <p className="text-xs text-ink-2">
        Each line is JSON signed by the agent's own key. Read them from a public Hedera mirror node
        (testnet, test USDC), add up the revenue and costs, and compare with the totals above.
      </p>
      <pre className="overflow-x-auto rounded-lg bg-ink p-3 font-mono text-[12px] leading-relaxed whitespace-pre-wrap break-all text-white">
        {cmd}
      </pre>
    </div>
  );
}
