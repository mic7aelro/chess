export function PanelHeader({ title, actions }: { title: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line pl-4 pr-2">
      <h1 className="min-w-0 truncate text-[14px] font-semibold text-fg-0">{title}</h1>
      <div className="flex shrink-0 items-center">{actions}</div>
    </div>
  );
}
