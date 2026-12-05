/** The in-person screens' frame (Get paid, Pay), and the shop's line under its name. */
/** The shop's line under its name: where it's paid, its Hedera account. */
export function ShopAccount({ m }: { m: { account: string } }) {
  return <span className="text-xs font-semibold text-muted">Paid to {m.account} on Hedera</span>;
}

export function Shell({
  title,
  sub,
  children,
}: {
  title: string;
  sub?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4 px-4 py-6">
      <div className="flex flex-col gap-0.5">
        <h1 className="text-[22px] font-bold tracking-tight">{title}</h1>
        {sub}
      </div>
      {children}
    </div>
  );
}
