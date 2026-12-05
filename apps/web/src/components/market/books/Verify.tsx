/** How anyone checks the books without trusting us: read the topic straight off a Hedera mirror node. */
export function Verify({ topicId }: { topicId: string }) {
  const cmd = `curl -s "https://testnet.mirrornode.hedera.com/api/v1/topics/${topicId}/messages?order=desc&limit=25" \\\n  | jq -r '.messages[].message | @base64d'`;
  return (
    <div className="flex flex-col gap-2 rounded-[22px] bg-white p-5">
      <h3 className="font-display text-lg font-bold">Verify it yourself</h3>
      <p className="text-sm text-ink-3">
        Each line is JSON signed by the agent's own key. Read them from a public Hedera mirror node
        (testnet, test USDC), add up the revenue and costs, and compare with the totals above.
      </p>
      <pre className="overflow-x-auto rounded-[14px] bg-lavender p-4 font-mono text-[12px] leading-relaxed whitespace-pre-wrap break-all text-lavender-ink">
        {cmd}
      </pre>
    </div>
  );
}
